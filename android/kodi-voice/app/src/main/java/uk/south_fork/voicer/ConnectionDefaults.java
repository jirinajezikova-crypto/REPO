package uk.south_fork.voicer;

import org.json.JSONObject;

final class ConnectionDefaults {
    private ConnectionDefaults() {}

    static String value(JSONObject stored, String name, String fallback) {
        return stored.has(name) && !stored.isNull(name) ? stored.optString(name, "") : fallback;
    }
}
