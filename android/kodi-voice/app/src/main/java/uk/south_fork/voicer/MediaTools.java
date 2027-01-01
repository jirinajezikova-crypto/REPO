package uk.south_fork.voicer;

import static uk.south_fork.voicer.Json.obj;

import java.io.IOException;
import org.json.JSONException;
import org.json.JSONObject;

final class MediaTools {
    interface Yatse {
        boolean selectCenter(int center);
        boolean selectRenderer(int type, boolean migrate);
        boolean playLocally(String uri);
    }

    private final Kodi kodi;
    private final Kodi samsung;
    private final Yatse yatse;
    private final int kodiCenter;
    private final int samsungCenter;
    private Kodi lastGuide;

    MediaTools(Kodi kodi, Kodi samsung, Yatse yatse, int kodiCenter, int samsungCenter) {
        this.kodi = kodi;
        this.samsung = samsung;
        this.yatse = yatse;
        this.kodiCenter = kodiCenter;
        this.samsungCenter = samsungCenter;
    }

    JSONObject execute(String name, JSONObject args) {
        try {
            return switch (name) {
                case "prepnout_yatse" -> select(args.optString("cil"));
                case "hudba_do_telefonu" -> renderer("telefon", "prevest_frontu");
                case "prepnout_prehravac_yatse" -> renderer(args.optString("cil"), args.optString("rezim"));
                case "hudba_v_telefonu" -> phoneMusic(args);
                case "tv_program" -> guide(args);
                case "najit_aktualni_porad" -> findBroadcast(args);
                case "prepnout_tv" -> lastGuide == null ? fail("Nejdřív načti TV program.")
                        : lastGuide.execute(name, args);
                default -> kodi.execute(name, args);
            };
        } catch (IOException | JSONException | ClassCastException e) {
            return fail("Nepodařilo se načíst nebo ověřit zdroj YATSE CONNECT v Kodi.");
        }
    }

    private JSONObject findBroadcast(JSONObject args) throws JSONException {
        String from = args.optString("cil", "kodi");
        Kodi source = switch (from) {
            case "kodi" -> kodi;
            case "samsung" -> samsung;
            default -> null;
        };
        if (source == null) return fail("Zvol Kodi nebo nastav adresu mostu Samsung.");
        String kind = args.optString("typ", "filmy");
        if (!(kind.equals("filmy") || kind.equals("serialy"))) return fail("Vyber filmy nebo seriály.");
        JSONObject details = source.execute("najit_aktualni_porad", obj());
        if (!details.optBoolean("ok")) return details;
        String title = details.getJSONObject("vysilani").getJSONObject("ted").getString("porad");
        String query = title.substring(0, Math.min(100, title.length()));
        JSONObject found = kodi.execute("hledat_v_addonu", obj("addon", "PLAY_ER", "dotaz", query, "typ", kind));
        if (found.optBoolean("ok") && found.getJSONArray("vysledky").length() == 0)
            found = kodi.execute("hledat_v_addonu", obj("addon", "PLAY_ER", "dotaz", query,
                    "typ", kind.equals("filmy") ? "serialy" : "filmy"));
        return found.put("vysilani", details.getJSONObject("vysilani")).put("tv_cil", from)
                .put("upozorneni", "Výsledky jsou kandidáti z katalogu PLAY.ER. Titul ani dostupnost zdroje nejsou potvrzené.");
    }

    private JSONObject guide(JSONObject args) throws JSONException {
        var target = args.optString("cil", "kodi");
        var endpoint = switch (target) {
            case "kodi" -> kodi;
            case "samsung" -> samsung;
            default -> null;
        };
        lastGuide = null;
        if (endpoint == null) return fail("Neznámý zdroj programu nebo adresa mostu Samsung není nastavená.");
        JSONObject result = endpoint.execute("tv_program", args);
        if (result.optBoolean("ok")) lastGuide = endpoint;
        return result.put("cil", target);
    }

    private JSONObject select(String target) {
        int id = switch (target) {
            case "kodi" -> kodiCenter;
            case "samsung" -> samsungCenter;
            default -> -1;
        };
        if (id < 0) return fail("Zadej v nastavení VOICERu ID odpovídajícího mediálního centra z Yatse.");
        return yatse.selectCenter(id)
                ? obj("ok", true, "cil", target, "stav", "Požadavek na přepnutí centra v Yatse byl předán; změna není potvrzena.")
                : fail("Aplikace Yatse nebo její rozhraní není dostupné.");
    }

    private JSONObject renderer(String target, String mode) throws IOException, JSONException {
        int type = switch (target) {
            case "telefon" -> 2;
            case "vychozi" -> 1;
            default -> -1;
        };
        if (type < 0 || !(mode.equals("jen_prepnout") || mode.equals("prevest_frontu")))
            return fail("Vyber telefon nebo výchozí přehrávač a upřesni, zda chceš přenést frontu.");
        boolean migrate = mode.equals("prevest_frontu");
        if (migrate && type != 2)
            return fail("Přenos fronty zpět na výchozí přehrávač zatím není ověřený.");
        if (migrate && !kodi.isPlayingConnectAudio())
            return fail("V Kodi musí hrát skladba z HUDBA: YATSE CONNECT se zaregistrovaným síťovým zdrojem. "
                    + "Přenos ostatního obsahu není podporován.");
        if (!yatse.selectRenderer(type, migrate))
            return fail("Aplikace Yatse nebo její rozhraní není dostupné.");
        return obj("ok", true, "cil", target, "rezim", mode,
                "stav", "Požadavek odeslán do Yatse. Stav přehrávače a přenos fronty zatím nejsou potvrzené.");
    }

    private JSONObject phoneMusic(JSONObject args) throws IOException, JSONException {
        String choice = args.optString("vyber").strip();
        String query = args.optString("dotaz").strip();
        if (choice.isEmpty()) return kodi.browseConnect(query, null);
        if (!query.isEmpty()) return fail("Zadej buď dotaz, nebo výběr z poslední nabídky.");
        Kodi.ConnectItem item = kodi.musicChoice(choice);
        if (item == null) return fail("Nejdřív vyhledej skladbu nebo otevři nabídku YATSE CONNECT.");
        if (item.directory()) return kodi.browseConnect("", item);
        String uri = kodi.freshConnectUrl(item);
        return uri.isEmpty() ? fail("Odkaz skladby už není dostupný. Vyhledej ji znovu.") : sendToPhone(uri);
    }

    private JSONObject sendToPhone(String uri) {
        return yatse.playLocally(uri)
                ? obj("ok", true, "cil", "telefon",
                        "stav", "Požadavek na přehrání od začátku byl předán Yatse. Přehrávání v telefonu není potvrzené. Kodi se nepřepíná.")
                : fail("Aplikace Yatse nebo její rozhraní není dostupné.");
    }

    private static JSONObject fail(String detail) {
        return obj("ok", false, "detail", detail);
    }
}
