package uk.south_fork.voicer;

import static uk.south_fork.voicer.Json.obj;

import android.util.Base64;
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
    private static final OkHttpClient HTTP = new OkHttpClient.Builder()
            .followRedirects(false).followSslRedirects(false).pingInterval(20, TimeUnit.SECONDS).build();

    private final MediaTools media;
    private final View view;
    private final boolean microphone;
    private final JSONObject setup;
    private final VoiceAudio audio;
    private final boolean backgroundThinking;
    private final PreviewTurn preview;
    private static final String PREVIEW_REQUEST =
            "Představ se krátce česky a řekni, jak mi můžeš pomáhat s filmy a hudbou.";
    private final ExecutorService tools = Executors.newSingleThreadExecutor();
    private final Set<String> cancelled = ConcurrentHashMap.newKeySet();
    private final StringBuilder inputText = new StringBuilder();
    private final StringBuilder outputText = new StringBuilder();

    private volatile boolean active = true;
    private volatile boolean ready;
    private volatile WebSocket socket;

    LiveSession(MediaTools media, View view, boolean microphone, boolean webSearch, String voice, String style,
                int boost, int thinking, int responseLength, boolean previewOnly, int model) {
        this.media = media;
        this.view = view;
        this.microphone = microphone;
        this.setup = previewOnly ? LiveProtocol.previewSetup(voice, style, thinking, responseLength, model)
                : LiveProtocol.setup(webSearch, voice, style, thinking, responseLength, model);
        this.backgroundThinking = thinking > 0;
        this.preview = previewOnly ? new PreviewTurn(backgroundThinking) : null;
        audio = new VoiceAudio(this::sendAudio, this::fail, boost);
    }

    static boolean validKey(String key) {
        return KEY.matcher(key).matches();
    }

    synchronized void start(String key) {
        if (!active) return;
        HttpUrl url = HttpUrl.get(ENDPOINT).newBuilder().addQueryParameter("key", key).build();
        socket = HTTP.newWebSocket(new Request.Builder().url(url).build(), new WebSocketListener() {
            @Override public void onOpen(WebSocket ws, Response response) {
                if (!active) { ws.cancel(); return; }
                ws.send(setup.toString());
            }

            @Override public void onMessage(WebSocket ws, String text) { receive(text); }

            @Override public void onMessage(WebSocket ws, ByteString bytes) {
                if (bytes.size() > MAX_FRAME) fail("Gemini odeslalo příliš velkou zprávu.");
                else receive(bytes.utf8());
            }

            @Override public void onClosing(WebSocket ws, int code, String reason) {
                finish(code == 1000 ? "Spojení s Gemini skončilo." : ApiStatus.error(code, reason), false);
            }

            @Override public void onFailure(WebSocket ws, Throwable t, Response response) {
                int code = response == null ? 0 : response.code();
                fail(ApiStatus.error(code, ""));
            }
        });
    }

    boolean sendText(String text) {
        if (!ready || !active || text.isBlank()) return false;
        send(LiveProtocol.text(text));
        return active;
    }

    private void sendAudio(byte[] samples, int length) {
        if (ready && active) send(LiveProtocol.audio(Base64.encodeToString(samples, 0, length, Base64.NO_WRAP)));
    }

    private void send(JSONObject message) {
        WebSocket ws = socket;
        if (active && ws != null && (ws.queueSize() > MAX_FRAME || !ws.send(message.toString()))) {
            fail("Spojení s Gemini nedokáže odeslat další data.");
        }
    }

    private void receive(String raw) {
        if (!active) return;
        if (raw.length() > MAX_FRAME) {
            fail("Gemini odeslalo příliš velkou zprávu.");
            return;
        }
        try {
            JSONObject m = new JSONObject(raw);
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
            fail("Gemini odeslalo neplatnou zprávu.");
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
        if (preview != null) {
            switch (preview.accept(content)) {
                case DRAIN -> {
                    if (!audio.finishAfterPlayback(() -> finish("Ukázka hlasu dokončena.", false)))
                        fail("Ukázku hlasu se nepodařilo přehrát.");
                }
                case NO_AUDIO -> fail("Gemini nevrátilo zvukovou ukázku. Zkus to znovu.");
                case WAIT -> {}
            }
        }
        if (backgroundThinking && preview == null) {
            switch (content.optString("interactionStatus")) {
                case "IN_PROGRESS" -> view.working("Gemini přemýšlí…");
                case "IDLE" -> showReady();
                default -> {}
            }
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
