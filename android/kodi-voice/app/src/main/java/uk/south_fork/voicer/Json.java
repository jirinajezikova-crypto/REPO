package uk.south_fork.voicer;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class Json {
    private Json() {}

    static JSONObject obj(Object... pairs) {
        JSONObject out = new JSONObject();
        try {
            for (int i = 0; i < pairs.length; i += 2) {
                out.put((String) pairs[i], pairs[i + 1]);
            }
            return out;
        } catch (JSONException e) {
            throw new IllegalArgumentException("Neplatná data JSON", e);
        }
    }

    static JSONArray arr(Object... values) {
        JSONArray out = new JSONArray();
        for (Object value : values) out.put(value);
        return out;
    }
}
