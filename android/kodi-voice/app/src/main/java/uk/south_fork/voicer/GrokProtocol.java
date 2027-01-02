package uk.south_fork.voicer;

import static uk.south_fork.voicer.Json.arr;
import static uk.south_fork.voicer.Json.obj;

import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** xAI Realtime envelopes and the existing Kodi function allowlist. */
final class GrokProtocol {
    static final String[] MODELS = {"grok-voice-latest", "grok-voice-3.0"};
    static final String[] VOICES = {"Eve", "Ara", "Leo", "Rex", "Sal"};
    static final String[] SPEED_LABELS = {"0,7×", "0,85×", "1,0×", "1,15×", "1,3×", "1,5×"};
    private static final double[] SPEEDS = {0.7, 0.85, 1.0, 1.15, 1.3, 1.5};
    private static final String ENDPOINT = "https://api.grok.com/v1/realtime";

    record Options(int model, int voice, int speed, boolean reasoning) {
        Options {
            model = bounded(model, MODELS.length, 0);
            voice = bounded(voice, VOICES.length, 0);
            speed = bounded(speed, SPEEDS.length, 2);
        }

        String modelName() { return MODELS[model]; }
        String endpoint() { return ENDPOINT + "?model=" + modelName(); }
        String voiceId() { return VOICES[voice].toLowerCase(Locale.ROOT); }
        double audioSpeed() { return SPEEDS[speed]; }

        private static int bounded(int value, int length, int fallback) {
            return value >= 0 && value < length ? value : fallback;
        }
    }

    private GrokProtocol() {}

    record Setup(JSONObject event, Set<String> functions) {}

    static Setup setup(boolean microphone, boolean preview, String style, Options options, int length) {
        try {
            return buildSetup(microphone, preview, style, options, length);
        } catch (JSONException e) {
            throw new IllegalArgumentException("Neplatná konfigurace Grok.", e);
        }
    }

    private static Setup buildSetup(boolean microphone, boolean preview, String style, Options options, int length)
            throws JSONException {
        JSONObject gemini = (preview ? LiveProtocol.previewSetup("Výchozí", style, 0, length)
                : LiveProtocol.setup(false, "Výchozí", style, 0, length)).getJSONObject("setup");
        JSONArray instructions = gemini.getJSONObject("systemInstruction").getJSONArray("parts");
        StringBuilder prompt = new StringBuilder();
        for (int i = 0; i < instructions.length(); i++)
            prompt.append(instructions.getJSONObject(i).getString("text")).append('\n');
        JSONArray tools = arr();
        Set<String> names = new HashSet<>();
        if (!preview) {
            JSONArray declarations = gemini.getJSONArray("tools").getJSONObject(0).getJSONArray("functionDeclarations");
            for (int i = 0; i < declarations.length(); i++) {
                JSONObject f = declarations.getJSONObject(i);
                String name = f.getString("name");
                names.add(name);
                tools.put(obj("type", "function", "name", name, "description", f.getString("description"),
                        "parameters", schema(f.getJSONObject("parameters"))));
            }
        }
        JSONObject input = obj("format", obj("type", "audio/pcm", "rate", 16000));
        if (microphone) input.put("transcription", obj("language_hint", "cs-CZ",
                "keyterms", arr("Kodi", "PLAY.ER", "TUBE.ER", "Yatse", "Trakt", "TMDb")));
        JSONObject session = obj("voice", options.voiceId(), "instructions", prompt.toString(), "tools", tools,
                "reasoning", obj("effort", options.reasoning() && !preview ? "high" : "none"),
                "turn_detection", microphone ? obj("type", "server_vad") : JSONObject.NULL,
                "audio", obj("input", input, "output", obj("format", obj("type", "audio/pcm", "rate", 24000),
                        "speed", options.audioSpeed())));
        return new Setup(obj("type", "session.update", "session", session), Set.copyOf(names));
    }

    private static JSONObject schema(JSONObject original) throws JSONException {
        JSONObject result = new JSONObject();
        for (Iterator<String> it = original.keys(); it.hasNext();) {
            String key = it.next();
            Object value = original.get(key);
            if ("properties".equals(key) && value instanceof JSONObject properties) {
                JSONObject mapped = new JSONObject();
                for (Iterator<String> names = properties.keys(); names.hasNext();) {
                    String name = names.next();
                    mapped.put(name, schema(properties.getJSONObject(name)));
                }
                value = mapped;
            } else if ("items".equals(key) && value instanceof JSONObject items) {
                value = schema(items);
            } else if ("type".equals(key) && value instanceof String type) {
                value = type.toLowerCase(Locale.ROOT);
            }
            result.put(key, value);
        }
        return result;
    }

    static JSONObject text(String text) {
        return obj("type", "conversation.item.create", "item", obj("type", "message", "role", "user",
                "content", arr(obj("type", "input_text", "text", text))));
    }

    static JSONObject audio(String base64) {
        return obj("type", "input_audio_buffer.append", "audio", base64);
    }

    static JSONObject continueResponse() { return obj("type", "response.create"); }

    static JSONObject toolResult(String id, JSONObject result) {
        return obj("type", "conversation.item.create", "item",
                obj("type", "function_call_output", "call_id", id, "output", result.toString()));
    }

    static JSONObject arguments(JSONObject call) {
        Object value = call.opt("arguments");
        if (!(value instanceof String raw) || raw.length() > 16384) return null;
        try {
            return new JSONObject(raw);
        } catch (JSONException e) {
            return null;
        }
    }

    /** One batch per completed model turn, never re-executing an acknowledged call. */
    static final class Turns {
        private final LinkedHashMap<String, JSONObject> pending = new LinkedHashMap<>();
        private final Set<String> seen = new HashSet<>();
        private String responseId;
        private volatile int generation;

        int generation() { return generation; }

        void interrupt() {
            generation++;
            responseId = null;
            pending.clear();
        }

        boolean start(JSONObject response) {
            if (response == null || response.optString("id").isBlank()) return false;
            interrupt();
            responseId = response.optString("id");
            return true;
        }

        boolean accepts(JSONObject event) {
            return responseId != null && responseId.equals(event.optString("response_id", responseId));
        }

        boolean queue(JSONObject event) {
            if (!accepts(event)) return true;
            String id = event.optString("call_id");
            if (id.isBlank() || id.length() > 256 || pending.containsKey(id) || seen.contains(id)) return true;
            if (pending.size() >= 10 || seen.size() + pending.size() >= 128) return false;
            pending.put(id, event);
            return true;
        }

        // A null result means the event ended another turn, or a turn already interrupted locally.
        List<JSONObject> complete(JSONObject response) {
            if (responseId == null || response == null || !responseId.equals(response.optString("id"))) return null;
            responseId = null;
            String status = response.optString("status");
            List<JSONObject> calls = "completed".equals(status) || status.isEmpty()
                    ? List.copyOf(pending.values()) : List.of();
            seen.addAll(pending.keySet());
            pending.clear();
            return calls;
        }
    }

    static String error(int status, String detail) {
        String reason = detail == null ? "" : detail.substring(0, Math.min(512, detail.length()))
                .toLowerCase(Locale.ROOT);
        if (status == 402 || reason.contains("billing") || reason.contains("credits")
                || reason.contains("payment_required"))
            return "Grok vyžaduje kredit nebo aktivní fakturaci. Můžeš použít Místní ovládání Kodi.";
        if (status == 401 || status == 403 || reason.contains("invalid_api_key")
                || reason.contains("unauthorized") || reason.contains("permission_denied"))
            return "Grok odmítl přístup. Zkontroluj klíč xAI a oprávnění projektu.";
        if (ApiStatus.quota(status, detail))
            return "Grok hlásí vyčerpaný limit. Zkontroluj projekt xAI nebo použij místní ovládání.";
        if (status == 400 || status == 404 || reason.contains("invalid_request") || reason.contains("invalid_model"))
            return "Grok nepřijal nastavení relace nebo model. Zkus grok-voice-latest.";
        if (status >= 400 && status <= 599)
            return "Grok odmítl spojení (HTTP " + status + "). Zkontroluj projekt xAI.";
        return "Grok se nepodařilo připojit. Zkontroluj internet a nastavení xAI API.";
    }
}
