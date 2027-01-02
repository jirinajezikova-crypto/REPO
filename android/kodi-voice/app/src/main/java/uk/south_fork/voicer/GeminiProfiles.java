package uk.south_fork.voicer;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Persist profile choices with the existing encrypted settings, without automatic switching. */
final class GeminiProfiles {
    static final int COUNT = 5;
    private GeminiProfiles() {}

    static int slot(int index) { return index >= 0 && index < COUNT ? index : 0; }

    static int selected(JSONObject config) { return slot(config.optInt("geminiProfile", 0)); }

    static String key(JSONObject config, int index, String defaultKey) {
        if (index == 0) return ConnectionDefaults.value(config, "apiKey", defaultKey);
        if (index < 0 || index >= COUNT) return "";
        JSONArray additional = config.optJSONArray("geminiAdditionalKeys");
        return additional == null ? "" : additional.optString(index - 1, "");
    }

    static void write(JSONObject config, String[] keys, int index) throws JSONException {
        // Keep the original key field so the default profile survives upgrades.
        config.put("apiKey", keys[0]);
        JSONArray additional = new JSONArray();
        for (int i = 1; i < COUNT; i++) additional.put(keys[i]);
        config.put("geminiAdditionalKeys", additional);
        config.put("geminiProfile", slot(index));
    }
}
