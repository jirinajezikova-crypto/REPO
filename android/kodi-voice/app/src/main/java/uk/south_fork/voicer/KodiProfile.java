package uk.south_fork.voicer;

import static uk.south_fork.voicer.Json.obj;

import org.json.JSONArray;
import org.json.JSONObject;

record KodiProfile(String name, String address, String user, String password, String center,
                   boolean enabled, boolean authentication) {
    static final int COUNT = 3;

    static String id(int index) { return index == 0 ? "kodi" : "kodi" + (index + 1); }

    static String label(int index) { return index == 0 ? "Hlavní Kodi" : "Kodi " + (index + 1); }

    static KodiProfile read(JSONObject settings, int index, KodiProfile defaults) {
        JSONArray profiles = settings.optJSONArray("kodiProfiles");
        JSONObject entry = profiles == null ? null : profiles.optJSONObject(index);
        if (entry != null) return new KodiProfile(entry.optString("name"), entry.optString("address"),
                entry.optString("user"), entry.optString("password"), entry.optString("center"),
                entry.optBoolean("enabled"), entry.optBoolean("authentication"));
        if (index != 0) return new KodiProfile("", "", "", "", "", false, false);
        String user = ConnectionDefaults.value(settings, "user", defaults.user());
        String password = ConnectionDefaults.value(settings, "password", defaults.password());
        return new KodiProfile("", ConnectionDefaults.value(settings, "address", defaults.address()),
                user, password, settings.optString("kodiCenter"), true, !user.isEmpty() || !password.isEmpty());
    }

    JSONObject save() {
        return obj("name", name, "address", address, "user", user, "password", password, "center", center,
                "enabled", enabled, "authentication", authentication);
    }

    Kodi client() {
        if (!enabled) throw new IllegalArgumentException("Přehrávač je vypnutý.");
        if (authentication && user.isBlank() && password.isEmpty())
            throw new IllegalArgumentException("Vyplň přihlášení, nebo ho vypni.");
        return new Kodi(address, authentication ? user : "", authentication ? password : "");
    }

    MediaTools.Player player(int index) {
        if (!enabled) throw new IllegalArgumentException("Přehrávač je vypnutý.");
        String label = name.strip().isEmpty() ? label(index) : name.strip();
        int yatseId = centerId(center);
        if (address.isBlank() && yatseId < 0)
            throw new IllegalArgumentException("Zadej adresu Kodi nebo číslo centra v Yatse.");
        return new MediaTools.Player(id(index), label, address.isBlank() ? null : client(), yatseId);
    }

    static int centerId(String center) {
        if (center.isBlank()) return -1;
        try {
            int id = Integer.parseInt(center.strip());
            if (id >= 0) return id;
        } catch (NumberFormatException ignored) {
            // Settings fields also accept values pasted from the clipboard.
        }
        throw new IllegalArgumentException("ID centra v Yatse musí být nezáporné celé číslo.");
    }
}
