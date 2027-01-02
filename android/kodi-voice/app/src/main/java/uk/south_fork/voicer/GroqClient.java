package uk.south_fork.voicer;

import static uk.south_fork.voicer.Json.arr;
import static uk.south_fork.voicer.Json.obj;

import java.io.IOException;
import java.util.concurrent.TimeUnit;
import java.util.function.IntConsumer;
import okhttp3.Call;
import okhttp3.HttpUrl;
import okhttp3.MediaType;
import okhttp3.MultipartBody;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Groq transcription and chat protocol. Only caller-supplied test clients may override the endpoint. */
final class GroqClient implements AutoCloseable {
    static final String[] CHAT_MODELS = {"openai/gpt-oss-120b", "openai/gpt-oss-20b"};
    static final String[] SPEECH_MODELS = {"whisper-large-v3", "whisper-large-v3-turbo"};
    private static final MediaType JSON = MediaType.get("application/json; charset=utf-8");
    private final HttpUrl base;
    private final String key;
    private final Options options;
    private final OkHttpClient http;
    private volatile boolean closed;
    private volatile Call current;
    private IntConsumer retryListener = seconds -> {};

    record Options(int chat, int speech) {
        Options { chat = bound(chat, CHAT_MODELS.length); speech = bound(speech, SPEECH_MODELS.length); }
        String chatModel() { return CHAT_MODELS[chat]; }
        String speechModel() { return SPEECH_MODELS[speech]; }
        private static int bound(int index, int length) { return index >= 0 && index < length ? index : 0; }
    }

    GroqClient(String key, Options options) {
        this(HttpUrl.get("https://api.groq.com/openai/v1/"), key, options,
                new OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
                        .callTimeout(35, TimeUnit.SECONDS).build());
    }

    GroqClient(HttpUrl base, String key, Options options, OkHttpClient http) {
        this.base = base; this.key = key; this.options = options; this.http = http;
    }

    void onRetry(IntConsumer listener) { retryListener = listener; }

    static GrokProtocol.Setup setup(String style, int length) {
        return GrokProtocol.setup(false, false, style, new GrokProtocol.Options(0, 0, 2, false), length);
    }

    static JSONArray tools(GrokProtocol.Setup setup) throws JSONException {
        JSONArray original = setup.event().getJSONObject("session").getJSONArray("tools");
        JSONArray tools = arr();
        for (int i = 0; i < original.length(); i++) {
            JSONObject f = new JSONObject(original.getJSONObject(i).toString());
            f.remove("type");
            tools.put(obj("type", "function", "function", f));
        }
        return tools;
    }

    String transcribe(byte[] pcm) throws IOException, JSONException {
        MultipartBody body = new MultipartBody.Builder().setType(MultipartBody.FORM)
                .addFormDataPart("model", options.speechModel()).addFormDataPart("language", "cs")
                .addFormDataPart("response_format", "json")
                .addFormDataPart("file", "povel.wav", RequestBody.create(wav(pcm), MediaType.get("audio/wav")))
                .build();
        return request("audio/transcriptions", body).optString("text").strip();
    }

    JSONObject chat(JSONArray messages, GrokProtocol.Setup setup) throws IOException, JSONException {
        return chat(messages, setup, 0);
    }

    JSONObject chat(JSONArray messages, GrokProtocol.Setup setup, int responseLength) throws IOException, JSONException {
        int outputLimit = responseLength == 1 ? 512 : responseLength == 2 ? 1024 : 768;
        JSONObject body = obj("model", options.chatModel(), "messages", messages,
                "tools", tools(setup), "tool_choice", "auto", "reasoning_effort", "low",
                "max_completion_tokens", outputLimit);
        return request("chat/completions", RequestBody.create(body.toString(), JSON));
    }

    private JSONObject request(String path, RequestBody body) throws IOException, JSONException {
        Request request = new Request.Builder().url(base.resolve(path)).header("Authorization", "Bearer " + key)
                .post(body).build();
        for (int attempt = 0; ; attempt++) {
            int waitSeconds = -1;
            try {
                return execute(request, path);
            } catch (Failure failure) {
                if (failure.code != 429 || attempt != 0 || failure.retryAfter < 0 || failure.retryAfter > 30)
                    throw failure;
                waitSeconds = failure.retryAfter;
            }
            retryListener.accept(waitSeconds);
            synchronized (this) {
                if (closed) throw new IOException("closed");
                try {
                    long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(waitSeconds);
                    long remaining;
                    while (!closed && (remaining = deadline - System.nanoTime()) > 0)
                        TimeUnit.NANOSECONDS.timedWait(this, remaining);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new IOException("interrupted", e);
                }
                if (closed) throw new IOException("closed");
            }
        }
    }

    private JSONObject execute(Request request, String path) throws IOException, JSONException {
        Call call = http.newCall(request);
        synchronized (this) {
            if (closed) throw new IOException("closed");
            current = call;
        }
        try (Response response = call.execute()) {
            if (!response.isSuccessful()) {
                boolean speech = path.equals("audio/transcriptions");
                String code = "";
                try {
                    JSONObject error = new JSONObject(response.peekBody(4096).string()).optJSONObject("error");
                    if (error != null) code = error.optString("code");
                } catch (IOException | JSONException ignored) { /* Use the HTTP status when the body is unavailable. */ }
                throw new Failure(response.code(), code, speech, speech ? options.speechModel() : options.chatModel(),
                        retryAfter(response.header("Retry-After")));
            }
            if (response.body() == null) throw new IOException("empty response");
            var source = response.body().source();
            if (source.request(512 * 1024 + 1)) throw new IOException("response too large");
            return new JSONObject(source.readUtf8());
        } finally {
            synchronized (this) { if (current == call) current = null; }
        }
    }

    static int retryAfter(String value) {
        if (value == null || !value.matches("[0-9]{1,6}")) return -1;
        int seconds = Integer.parseInt(value);
        return seconds <= 86400 ? seconds : -1;
    }

    static byte[] wav(byte[] pcm) {
        int size = pcm.length;
        byte[] out = new byte[44 + size];
        byte[] head = {'R','I','F','F',0,0,0,0,'W','A','V','E','f','m','t',' ',16,0,0,0,1,0,1,0,
                (byte)0x80,0x3e,0,0,0,0x7d,0,0,2,0,16,0,'d','a','t','a',0,0,0,0};
        System.arraycopy(head, 0, out, 0, 44);
        put32(out, 4, 36 + size); put32(out, 40, size);
        System.arraycopy(pcm, 0, out, 44, size);
        return out;
    }
    private static void put32(byte[] out, int offset, int value) {
        for (int i = 0; i < 4; i++) out[offset + i] = (byte) (value >>> (i * 8));
    }
    static String error(int code) {
        if (code == 401 || code == 403) return "Groq odmítl klíč nebo přístup k modelu. Zkontroluj klíč Groq.";
        if (code == 402) return "Groq vyžaduje kredit nebo aktivní fakturaci.";
        if (code == 429) return "Groq hlásí vyčerpaný limit. Zkontroluj kvótu svého projektu.";
        return "Groq neodpověděl. Zkontroluj připojení a stav projektu.";
    }
    static final class Failure extends IOException {
        final int code;
        final int retryAfter;
        Failure(int code, String apiCode, boolean speech, String model, int retryAfter) {
            super("Groq · " + (speech ? "přepis" : "rozhovor") + " (" + model + ", HTTP " + code + "): "
                    + switch (apiCode) {
                case "model_not_found", "model_decommissioned" -> "Model v projektu není dostupný.";
                case "tool_use_failed" -> "Model nevytvořil platný povel Kodi. Zkus dotaz přeformulovat.";
                case "context_length_exceeded" -> "Rozhovor je příliš dlouhý. Začni nový.";
                default -> code == 429 && retryAfter > 0
                        ? "Limit. Zkus to znovu za " + retryAfter + " sekund."
                        : code == 400 ? "Služba odmítla požadavek."
                        : code == 404 ? "Služba nenašla model nebo rozhraní." : error(code);
            });
            this.code = code;
            this.retryAfter = retryAfter;
        }
    }
    @Override public synchronized void close() { closed = true; if (current != null) current.cancel(); notifyAll(); }
}
