package uk.south_fork.voicer;

import static uk.south_fork.voicer.Json.obj;

import org.json.JSONObject;

/** Local controls are an explicit, fixed set; no model or arbitrary RPC is involved. */
final class DirectControl {
    enum Action { STATUS, PAUSE, RESUME, STOP, VOLUME_UP, VOLUME_DOWN, MUTE, BACK, HOME }

    record Request(String tool, JSONObject args) {}

    private DirectControl() {}

    static Action fromSpeech(String phrase) {
        if (phrase == null) return null;
        String normalized = java.text.Normalizer.normalize(phrase, java.text.Normalizer.Form.NFD)
                .replaceAll("\\p{M}", "").toLowerCase(java.util.Locale.ROOT)
                .strip().replaceAll("[.!?]+$", "").strip().replaceAll("\\s+", " ");
        return switch (normalized) {
            case "co se prehrava", "co hraje" -> Action.STATUS;
            case "pauza", "pozastav", "pozastav prehravani" -> Action.PAUSE;
            case "pokracuj", "pokracuj v prehravani" -> Action.RESUME;
            case "zastav", "zastav prehravani", "stop" -> Action.STOP;
            case "zesil", "pridej hlasitost", "zvys hlasitost" -> Action.VOLUME_UP;
            case "ztis", "uber hlasitost", "sniz hlasitost" -> Action.VOLUME_DOWN;
            case "ztlum", "ztlum zvuk", "vypni zvuk" -> Action.MUTE;
            case "zpet", "jdi zpet" -> Action.BACK;
            case "domu", "jdi domu" -> Action.HOME;
            default -> null;
        };
    }

    static Request request(Action action) {
        return switch (action) {
            case STATUS -> new Request("ovladat_kodi", obj("akce", "stav"));
            case PAUSE -> new Request("ovladat_kodi", obj("akce", "pauza"));
            case RESUME -> new Request("ovladat_kodi", obj("akce", "pokracovat"));
            case STOP -> new Request("ovladat_kodi", obj("akce", "zastavit"));
            case VOLUME_UP -> new Request("hlasitost_kodi", obj("akce", "zvysit", "procent", 5));
            case VOLUME_DOWN -> new Request("hlasitost_kodi", obj("akce", "snizit", "procent", 5));
            case MUTE -> new Request("hlasitost_kodi", obj("akce", "ztlumit"));
            case BACK -> new Request("navigace_kodi", obj("cil", "zpet"));
            case HOME -> new Request("navigace_kodi", obj("cil", "domu"));
        };
    }

    static String describe(JSONObject result) {
        if (!result.optBoolean("ok")) return result.optString("detail", "Kodi neodpovědělo.");
        String state = result.optString("stav", "Kodi přijalo požadavek.");
        String title = result.optString("nazev");
        if (!title.isBlank()) state += ": " + title;
        if (result.has("hlasitost")) state += " Hlasitost " + result.optInt("hlasitost") + " %.";
        return state;
    }
}
