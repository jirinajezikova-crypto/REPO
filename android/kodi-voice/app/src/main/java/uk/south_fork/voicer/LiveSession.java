package uk.south_fork.voicer;

import static uk.south_fork.voicer.Json.obj;

import android.util.Base64;
import java.io.IOException;
import java.util.List;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.MediaType;
import okhttp3.RequestBody;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okio.ByteString;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class LiveSession implements AutoCloseable {
    interface View {
        void ready(boolean microphone);
        void transcript(String role, String text);
        void working(String message);
        void usage(String report);
        void activity();
        void ended(String message);
    }

    private static final String ENDPOINT = "https://generativelanguage.googleapis.com/ws/"
            + "google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
    private static final int MAX_FRAME = 512 * 1024;
    private static final Pattern KEY = Pattern.compile("[A-Za-z0-9_-]{16,160}");
    private static final Pattern REALTIME_TOKEN = Pattern.compile("[A-Za-z0-9_.~+/=-]{16,2048}");
    private static final OkHttpClient HTTP = new OkHttpClient.Builder()
            .followRedirects(false).followSslRedirects(false).pingInterval(20, TimeUnit.SECONDS).build();

    private final MediaTools media;
    private final View view;
    private final boolean microphone;
    private final JSONObject setup;
    private final VoiceProvider provider;
    private final Set<String> grokFunctions;
    private final GrokProtocol.Turns grokTurns = new GrokProtocol.Turns();
    private Call clientSecretCall;
    private final VoiceAudio audio;
    private final boolean backgroundThinking;
    private final PreviewTurn preview;
    private static final String PREVIEW_REQUEST =
            "Řekni pouze: Ahoj, tady VOICER.";
    private final ExecutorService tools = Executors.newSingleThreadExecutor();
    private final Set<String> cancelled = ConcurrentHashMap.newKeySet();
    private final StringBuilder inputText = new StringBuilder();
    private final StringBuilder outputText = new StringBuilder();

    private volatile boolean active = true;
    private volatile boolean ready;
    private volatile WebSocket socket;

    LiveSession(MediaTools media, View view, boolean microphone, boolean webSearch, String voice, String style,
                int boost, int thinking, int responseLength, boolean previewOnly, int model, VoiceProvider provider) {
        this.media = media;
        this.view = view;
        this.microphone = microphone;
        this.provider = provider;
        if (provider == VoiceProvider.GROK) {
            GrokProtocol.Setup configuration = GrokProtocol.setup(microphone, previewOnly, style, thinking, responseLength);
            setup = configuration.event();
            grokFunctions = configuration.functions();
        } else {
            setup = previewOnly ? LiveProtocol.previewSetup(voice, style, thinking, responseLength, model)
                    : LiveProtocol.setup(webSearch, voice, style, thinking, responseLength, model);
            grokFunctions = Set.of();
        }
        this.backgroundThinking = provider == VoiceProvider.GEMINI && thinking > 0;
        this.preview = previewOnly ? new PreviewTurn(backgroundThinking) : null;
        audio = new VoiceAudio(this::sendAudio, this::fail, boost);
    }

    static boolean validKey(String key) {
        return KEY.matcher(key).matches();
    }

    synchronized void start(String key) {
        if (!active) return;
        if (provider == VoiceProvider.GEMINI) {
            HttpUrl url = HttpUrl.get(ENDPOINT).newBuilder().addQueryParameter("key", key).build();
            open(new Request.Builder().url(url).build());
            return;
        }
        Request request = new Request.Builder().url(GrokProtocol.CLIENT_SECRETS)
                .header("Authorization", "Bearer " + key)
                .post(RequestBody.create(obj("expires_after", obj("seconds", 300)).toString(),
                        MediaType.get("application/json"))).build();
        clientSecretCall = HTTP.newCall(request);
        clientSecretCall.enqueue(new Callback() {
            @Override public void onFailure(Call call, IOException error) {
                fail(GrokProtocol.error(0, ""));
            }

            @Override public void onResponse(Call call, Response response) {
                try (response) {
                    if (!active) return;
                    if (!response.isSuccessful()) {
                        fail(GrokProtocol.error(response.code(), ""));
                        return;
                    }
                    String token = new JSONObject(response.peekBody(4096).string()).optString("value");
                    if (!REALTIME_TOKEN.matcher(token).matches()) {
                        fail("Grok neposkytl platný přístup k hlasové relaci.");
                        return;
                    }
                    open(new Request.Builder().url(GrokProtocol.ENDPOINT)
                            .header("Authorization", "Bearer " + token).build());
                } catch (IOException | JSONException | IllegalArgumentException e) {
                    fail("Grok neposkytl platný přístup k hlasové relaci.");
                }
            }
        });
    }

    private synchronized void open(Request request) {
        if (!active) return;
        socket = HTTP.newWebSocket(request, new WebSocketListener() {
            @Override public void onOpen(WebSocket ws, Response response) {
                if (!active) { ws.cancel(); return; }
                if (!ws.send(setup.toString())) fail("Nastavení rozhovoru se nepodařilo odeslat.");
            }

            @Override public void onMessage(WebSocket ws, String text) { receive(text); }

            @Override public void onMessage(WebSocket ws, ByteString bytes) {
                if (bytes.size() > MAX_FRAME) fail(provider.title + " odeslal příliš velkou zprávu.");
                else receive(bytes.utf8());
            }

            @Override public void onClosing(WebSocket ws, int code, String reason) {
                finish(code == 1000 ? "Rozhovor s " + provider.title + " skončil." : connectionError(code, reason), false);
            }

            @Override public void onFailure(WebSocket ws, Throwable t, Response response) {
                int code = response == null ? 0 : response.code();
                fail(connectionError(code, ""));
            }
        });
    }

    boolean sendText(String text) {
        if (!ready || !active || text.isBlank()) return false;
        if (provider == VoiceProvider.GROK) {
            if (send(GrokProtocol.text(text))) send(GrokProtocol.continueResponse());
        } else send(LiveProtocol.text(text));
        return active;
    }

    private void sendAudio(byte[] samples, int length) {
        if (ready && active) {
            String encoded = Base64.encodeToString(samples, 0, length, Base64.NO_WRAP);
            send(provider == VoiceProvider.GROK ? GrokProtocol.audio(encoded) : LiveProtocol.audio(encoded));
        }
    }

    private boolean send(JSONObject message) {
        WebSocket ws = socket;
        if (!active || ws == null) return false;
        if (ws.queueSize() <= MAX_FRAME && ws.send(message.toString())) return true;
        fail("Spojení nedokáže odeslat další data.");
        return false;
    }

    private String connectionError(int code, String detail) {
        return provider == VoiceProvider.GROK ? GrokProtocol.error(code, detail) : ApiStatus.error(code, detail);
    }

    private void receive(String raw) {
        if (!active) return;
        if (raw.length() > MAX_FRAME) {
            fail(provider.title + " odeslal příliš velkou zprávu.");
            return;
        }
        try {
            JSONObject m = new JSONObject(raw);
            if (provider == VoiceProvider.GROK) {
                receiveGrok(m);
                return;
            }
            JSONObject error = m.optJSONObject("error");
            if (error != null) {
                fail(ApiStatus.error(error.optInt("code", 0), error.optString("status") + " " + error.optString("message")));
                return;
            }
            JSONObject usage = m.optJSONObject("usageMetadata");
            if (usage != null) {
                String report = ApiStatus.usage(usage);
                if (!report.isEmpty()) view.usage(report);
            }
            if (m.has("setupComplete")) started();
            if (m.has("goAway")) {
                finish("Gemini ukončuje tuto relaci. Začni nový rozhovor.", false);
                return;
            }
            JSONObject cancellation = m.optJSONObject("toolCallCancellation");
            JSONArray ids = cancellation == null ? null : cancellation.optJSONArray("ids");
            for (int i = 0; ids != null && i < ids.length(); i++) {
                if (cancelled.size() >= 128) cancelled.clear();
                cancelled.add(ids.optString(i));
            }
            JSONObject content = m.optJSONObject("serverContent");
            if (content != null) handleContent(content);
            JSONObject calls = m.optJSONObject("toolCall");
            JSONArray list = calls == null ? null : calls.optJSONArray("functionCalls");
            if (list != null && preview != null) {
                fail("Ukázku hlasu se nepodařilo přehrát.");
            } else if (list != null) {
                view.activity();
                if (list.length() > 10) fail("Gemini požádalo o příliš mnoho akcí najednou.");
                else synchronized (this) {
                    if (active) tools.execute(() -> handleTools(list));
                }
            }
        } catch (JSONException | IllegalArgumentException e) {
            fail(provider.title + " odeslal neplatnou zprávu.");
        }
    }

    private void receiveGrok(JSONObject event) {
        switch (event.optString("type")) {
            case "session.updated" -> started();
            case "input_audio_buffer.speech_started" -> {
                view.activity();
                grokTurns.interrupt();
                outputText.setLength(0);
                audio.clear();
            }
            case "conversation.item.input_audio_transcription.completed" -> {
                String transcript = event.optString("transcript");
                if (!transcript.isBlank()) {
                    view.activity();
                    view.transcript("Ty", transcript.substring(0, Math.min(2000, transcript.length())));
                }
            }
            case "response.created" -> {
                if (!grokTurns.start(event.optJSONObject("response"))) return;
                outputText.setLength(0);
                view.activity();
            }
            case "response.output_audio.delta", "response.audio.delta" -> {
                if (!ready || !grokTurns.accepts(event)) return;
                byte[] pcm = Base64.decode(event.optString("delta"), Base64.DEFAULT);
                if (pcm.length > 0 && pcm.length % 2 == 0) {
                    view.activity();
                    if (preview != null) preview.audioReceived();
                    audio.enqueue(pcm);
                }
            }
            case "response.output_audio_transcript.delta", "response.audio_transcript.delta",
                    "response.output_text.delta", "response.text.delta" -> {
                if (ready && grokTurns.accepts(event)) append(outputText, event.optString("delta"));
            }
            case "response.function_call_arguments.done" -> {
                if (!ready || preview != null || !grokTurns.accepts(event)) return;
                if (!grokTurns.queue(event)) {
                    fail("Grok požádal o příliš mnoho akcí. Začni nový rozhovor.");
                    return;
                }
                view.activity();
            }
            case "response.done" -> finishGrokResponse(event.optJSONObject("response"));
            case "error" -> {
                JSONObject error = event.optJSONObject("error");
                String detail = error == null ? "" : error.optString("code") + " " + error.optString("message");
                fail(GrokProtocol.error(0, detail));
            }
            default -> { }
        }
    }

    private void finishGrokResponse(JSONObject response) {
        List<JSONObject> calls = grokTurns.complete(response);
        if (calls == null) return;
        String status = response.optString("status");
        if ("failed".equals(status)) {
            JSONObject details = response.optJSONObject("status_details");
            JSONObject error = details == null ? null : details.optJSONObject("error");
            if (error != null) fail(GrokProtocol.error(0, error.optString("code") + " " + error.optString("message")));
            else fail("Grok nedokončil odpověď. Zkontroluj projekt xAI.");
            return;
        }
        if ("cancelled".equals(status) || "incomplete".equals(status)) {
            outputText.setLength(0);
            return;
        }
        emit(outputText, "Grok");
        if (preview != null) {
            finishPreview(obj("turnComplete", true));
        } else if (!calls.isEmpty()) {
            int turn = grokTurns.generation();
            synchronized (this) {
                if (active) tools.execute(() -> handleGrokTools(turn, calls));
            }
        }
    }

    private void handleGrokTools(int turn, List<JSONObject> calls) {
        for (JSONObject call : calls) {
            if (!active || turn != grokTurns.generation()) return;
            String name = call.optString("name");
            JSONObject arguments = GrokProtocol.arguments(call);
            JSONObject result = obj("ok", false, "detail", "Neznámá funkce nebo neplatné parametry.");
            if (media != null && grokFunctions.contains(name) && arguments != null) {
                view.working("Komunikuji s Kodi…");
                result = media.execute(name, arguments);
            }
            if (turn != grokTurns.generation() || !send(GrokProtocol.toolResult(call.optString("call_id"), result))) return;
        }
        if (active && turn == grokTurns.generation()) {
            // Continue once all outputs are sent and the previous audio has played.
            if (!audio.finishAfterPlayback(() -> {
                if (active && turn == grokTurns.generation()) {
                    send(GrokProtocol.continueResponse());
                    showReady();
                }
            })) fail("Nepodařilo se navázat na odpověď Groku.");
        }
    }

    private void handleContent(JSONObject content) {
        if (content.optBoolean("interrupted")) {
            audio.clear();
            emit(outputText, "Gemini");
        }
        JSONObject input = content.optJSONObject("inputTranscription");
        if (input != null) {
            if (!input.optString("text").isBlank()) view.activity();
            append(inputText, input.optString("text"));
        }
        JSONObject output = content.optJSONObject("outputTranscription");
        if (output != null) {
            if (!output.optString("text").isBlank()) view.activity();
            emit(inputText, "Ty");
            append(outputText, output.optString("text"));
        }
        JSONObject turn = content.optJSONObject("modelTurn");
        JSONArray parts = turn == null ? null : turn.optJSONArray("parts");
        for (int i = 0; parts != null && i < parts.length(); i++) {
            JSONObject part = parts.optJSONObject(i);
            JSONObject data = part == null ? null : part.optJSONObject("inlineData");
            if (data != null && data.optString("mimeType").startsWith("audio/pcm")) {
                byte[] pcm = Base64.decode(data.optString("data"), Base64.DEFAULT);
                if (pcm.length > 0 && pcm.length % 2 == 0) {
                    view.activity();
                    if (preview != null) preview.audioReceived();
                    audio.enqueue(pcm);
                }
            }
        }
        if (content.optBoolean("turnComplete")) {
            emit(inputText, "Ty");
            emit(outputText, "Gemini");
        }
        if (preview != null) finishPreview(content);
        if (backgroundThinking && preview == null) {
            switch (content.optString("interactionStatus")) {
                case "IN_PROGRESS" -> view.working("Gemini přemýšlí…");
                case "IDLE" -> showReady();
                default -> {}
            }
        }
    }

    private void finishPreview(JSONObject content) {
        switch (preview.accept(content)) {
            case DRAIN -> {
                if (!audio.finishAfterPlayback(() -> finish("Ukázka hlasu dokončena.", false)))
                    fail("Ukázku hlasu se nepodařilo přehrát.");
            }
            case NO_AUDIO -> fail("Poskytovatel nevrátil zvukovou ukázku. Zkus to znovu.");
            case WAIT -> { }
        }
    }

    private static void append(StringBuilder buffer, String text) {
        int room = 2000 - buffer.length();
        if (room > 0) buffer.append(text, 0, Math.min(room, text.length()));
    }

    private void emit(StringBuilder buffer, String speaker) {
        if (buffer.length() > 0) {
            view.transcript(speaker, buffer.toString().trim());
            buffer.setLength(0);
        }
    }

    private synchronized void started() {
        if (active && !ready) {
            ready = true;
            audio.start(microphone, () -> {
                if (!active) return;
                view.ready(microphone);
                if (preview != null && !sendText(PREVIEW_REQUEST))
                    fail("Ukázku hlasu se nepodařilo odeslat.");
            });

        }
    }

    private void handleTools(JSONArray calls) {
        JSONArray answers = new JSONArray();
        for (int i = 0; active && i < calls.length(); i++) {
            JSONObject call = calls.optJSONObject(i);
            String id = call == null ? "" : call.optString("id");
            String name = call == null ? "" : call.optString("name");
            if (id.isEmpty() || name.isEmpty() || cancelled.remove(id)) continue;
            view.working("Komunikuji s Kodi…");
            JSONObject args = call.optJSONObject("args");
            JSONObject result = media.execute(name, args == null ? obj() : args);
            if (!cancelled.remove(id)) answers.put(obj("id", id, "name", name, "response", result));
        }
        if (active && answers.length() > 0) send(LiveProtocol.response(answers));
        if (!backgroundThinking) showReady();
    }

    private void showReady() {
        if (active) view.working(microphone ? "Poslouchám…" : "Připraveno pro text.");
    }

    private void fail(String message) {
        finish(message, true);
    }

    private synchronized void finish(String message, boolean abort) {
        if (!active) return;
        active = false;
        audio.close();
        tools.shutdownNow();
        if (clientSecretCall != null) clientSecretCall.cancel();
        WebSocket ws = socket;
        socket = null;
        if (ws != null) {
            if (abort) ws.cancel();
            else ws.close(1000, null);
        }
        view.ended(message);
    }

    boolean awaitMicrophoneRelease(long timeoutMillis) {
        return audio.awaitMicrophoneRelease(timeoutMillis);
    }

    @Override public void close() {
        finish("Rozhovor ukončen.", false);
    }
}
