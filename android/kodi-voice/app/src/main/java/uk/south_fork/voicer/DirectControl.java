package uk.south_fork.voicer;

import static uk.south_fork.voicer.Json.obj;

import java.text.Normalizer;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;
import org.json.JSONObject;

/** Local controls are an explicit, fixed set; no model or arbitrary RPC is involved. */
final class DirectControl {
    enum Action { STATUS, PAUSE, RESUME, STOP, VOLUME_UP, VOLUME_DOWN, MUTE, UNMUTE, BACK, HOME, UP, DOWN, LEFT, RIGHT, SELECT, ADDONS }

    record Request(String tool, JSONObject args) {}

    private DirectControl() {}

    private static final String NUMBER = "([0-9]{1,5}|jednu|jedna|dve|dva|tri|ctyri|pet|deset|dvacet|tricet|pul)";
    private static final Pattern VOLUME = Pattern.compile(
            "(?:nastav hlasitost na|hlasitost) " + NUMBER + "(?: ?%| procent(?:a|o)?)?");
    private static final Pattern SEEK = Pattern.compile(
            "(?:posun(?: prehravani| to)?|preskoc) o " + NUMBER
                    + " (sekund(?:u|y|a)?|minut(?:u|y|a)?)(?: (dopredu|zpet))?");
    private static final Map<String, Integer> SPOKEN_NUMBERS = Map.of(
            "jednu", 1, "jedna", 1, "dve", 2, "dva", 2, "tri", 3, "ctyri", 4,
            "pet", 5, "deset", 10, "dvacet", 20, "tricet", 30);

    static Request fromPhrase(String phrase) {
        if (phrase == null || phrase.length() > 100) return null;
        String normalized = Normalizer.normalize(phrase, Normalizer.Form.NFD)
                .replaceAll("\\p{M}", "").toLowerCase(Locale.ROOT)
                .strip().replaceAll("[.!?]+$", "").strip().replaceAll("\\s+", " ");

        Action action = switch (normalized) {
            case "co se prehrava", "co hraje" -> Action.STATUS;
            case "pauza", "pozastav", "pozastav prehravani", "pozastav to" -> Action.PAUSE;
            case "pokracuj", "pokracuj v prehravani" -> Action.RESUME;
            case "zastav", "zastav prehravani", "zastav to", "stop" -> Action.STOP;
            case "zesil", "pridej hlasitost", "zvys hlasitost" -> Action.VOLUME_UP;
            case "ztis", "uber hlasitost", "sniz hlasitost" -> Action.VOLUME_DOWN;
            case "ztlum", "ztlum zvuk", "vypni zvuk" -> Action.MUTE;
            case "odtlum", "odtlum zvuk", "zapni zvuk" -> Action.UNMUTE;
            case "zpet", "jdi zpet" -> Action.BACK;
            case "domu", "jdi domu" -> Action.HOME;
            case "nahoru", "jdi nahoru" -> Action.UP;
            case "dolu", "jdi dolu" -> Action.DOWN;
            case "vlevo", "jdi vlevo" -> Action.LEFT;
            case "vpravo", "jdi vpravo" -> Action.RIGHT;
            case "vyber", "potvrd volbu", "stiskni ok" -> Action.SELECT;
            case "otevri doplnky", "ukaz doplnky" -> Action.ADDONS;
            default -> null;
        };
        if (action != null) return request(action);
        var volume = VOLUME.matcher(normalized);
        if (volume.matches()) {
            int percent = number(volume.group(1));
            if (percent >= 0 && percent <= 100)
                return new Request("hlasitost_kodi", obj("akce", "nastavit", "procent", percent));
            return null;
        }
        var seek = SEEK.matcher(normalized);
        if (seek.matches()) {
            String amount = seek.group(1);
            boolean minutes = seek.group(2).startsWith("minut");
            int seconds = "pul".equals(amount) && minutes ? 30 : number(amount) * (minutes ? 60 : 1);
            if (seconds >= 1 && seconds <= 86400)
                return new Request("posunout_prehravani", obj("sekundy", seconds,
                        "smer", "zpet".equals(seek.group(3)) ? "zpet" : "dopredu"));
        }
        return null;
    }

    private static int number(String value) {
        return value.charAt(0) >= '0' && value.charAt(0) <= '9'
                ? Integer.parseInt(value) : SPOKEN_NUMBERS.getOrDefault(value, -1);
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
            case UNMUTE -> new Request("hlasitost_kodi", obj("akce", "odtlumit"));
            case BACK -> navigation("zpet");
            case HOME -> navigation("domu");
            case UP -> navigation("nahoru");
            case DOWN -> navigation("dolu");
            case LEFT -> navigation("vlevo");
            case RIGHT -> navigation("vpravo");
            case SELECT -> navigation("vybrat");
            case ADDONS -> navigation("doplnky");
        };
    }

    private static Request navigation(String target) {
        return new Request("navigace_kodi", obj("cil", target));
    }

    static String describe(JSONObject result) {
        if (!result.optBoolean("ok")) return result.optString("detail", "Kodi neodpovědělo.");
        String state = result.optString("stav", "Kodi přijalo požadavek.");
        String title = result.optString("nazev");
        if (!title.isBlank()) state += ": " + title;
        if (result.has("hlasitost")) state += " Hlasitost " + result.optInt("hlasitost") + " %.";
        if (result.has("ztlumeno")) state += result.optBoolean("ztlumeno") ? " Zvuk ztlumen." : " Zvuk zapnut.";
        return state;
    }
}
