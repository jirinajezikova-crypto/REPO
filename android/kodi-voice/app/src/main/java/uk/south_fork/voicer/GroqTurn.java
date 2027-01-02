package uk.south_fork.voicer;

import static uk.south_fork.voicer.Json.obj;

import java.io.IOException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Runs one bounded model turn, with a validated batch before any Kodi actions. */
final class GroqTurn {
    interface Chat { JSONObject request(JSONArray messages) throws IOException, JSONException; }
    interface Execute { JSONObject run(String name, JSONObject args); }
    record Pending(String id, String name, JSONObject args) {}
    record Result(String answer, JSONArray history) {}
    static final class AfterActionFailure extends IOException {
        AfterActionFailure(GroqClient.Failure cause) { super(cause.getMessage(), cause); }
    }
    static final class OutputLimit extends IOException {
        final boolean afterAction;
        OutputLimit(boolean afterAction) { this.afterAction = afterAction; }
    }
    private GroqTurn() {}

    static Result run(String text, List<JSONArray> history, GrokProtocol.Setup setup, Chat chat,
                      Execute execute, BooleanSupplier active, Consumer<JSONObject> usage,
                      Runnable working) throws IOException, JSONException {
        JSONArray messages = new JSONArray();
        messages.put(obj("role", "system", "content", setup.event().getJSONObject("session").getString("instructions")));
        for (JSONArray turn : history) for (int i = 0; i < turn.length(); i++) messages.put(turn.get(i));
        JSONArray turn = new JSONArray().put(obj("role", "user", "content", text));
        messages.put(turn.get(0));
        Set<String> seen = new HashSet<>();
        boolean executed = false;
        for (int round = 0; round < 5 && active.getAsBoolean(); round++) {
            JSONObject response;
            try { response = chat.request(messages); }
            catch (GroqClient.Failure failure) {
                if (executed) throw new AfterActionFailure(failure);
                throw failure;
            }
            if (!active.getAsBoolean()) return null;
            JSONObject usageData = response.optJSONObject("usage");
            if (usageData != null) usage.accept(usageData);
            JSONArray choices = response.optJSONArray("choices");
            JSONObject choice = choices == null || choices.length() == 0 ? null : choices.optJSONObject(0);
            if (choice != null && "length".equals(choice.optString("finish_reason")))
                throw new OutputLimit(executed);
            JSONObject message = choice == null ? null : choice.optJSONObject("message");
            if (message == null) throw new JSONException("missing message");
            JSONArray calls = message.optJSONArray("tool_calls");
            if (calls == null || calls.length() == 0) {
                String answer = message.optString("content").strip();
                if (answer.isEmpty() || answer.length() > 8000) throw new JSONException("missing answer");
                turn.put(obj("role", "assistant", "content", answer));
                return new Result(answer, turn);
            }
            if (round == 4 || calls.length() > 8 || seen.size() + calls.length() > 12)
                throw new JSONException("too many calls");
            List<Pending> pending = new ArrayList<>();
            for (int i = 0; i < calls.length(); i++) {
                JSONObject call = calls.getJSONObject(i), fn = call.getJSONObject("function");
                String id = call.optString("id"), name = fn.optString("name"), args = fn.optString("arguments");
                if (!"function".equals(call.optString("type")) || !id.matches("[A-Za-z0-9_-]{1,128}")
                        || !seen.add(id) || !setup.functions().contains(name) || args.length() > 16384)
                    throw new JSONException("invalid function call");
                pending.add(new Pending(id, name, new JSONObject(args)));
            }
            messages.put(message); turn.put(message);
            for (Pending call : pending) {
                if (!active.getAsBoolean()) return null;
                working.run();
                executed = true;
                JSONObject result = execute.run(call.name(), call.args());
                if (!active.getAsBoolean()) return null;
                JSONObject item = obj("role", "tool", "tool_call_id", call.id(), "content", result.toString());
                messages.put(item); turn.put(item);
            }
        }
        return null;
    }
}
