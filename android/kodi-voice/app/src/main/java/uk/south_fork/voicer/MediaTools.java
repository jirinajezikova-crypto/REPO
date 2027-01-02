package uk.south_fork.voicer;

import static uk.south_fork.voicer.Json.obj;

import java.io.IOException;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class MediaTools {
    interface Yatse {
        boolean selectCenter(int center);
        boolean selectRenderer(int type, boolean migrate);
        boolean playLocally(String uri);
        boolean selectRemoteRenderer(int center);
        boolean mediaPower(String command);
    }

    record Player(String id, String label, Kodi client, int center) {}

    private final List<Player> players;
    private Player active;
    private final Kodi samsung;
    private final Yatse yatse;
    private final int samsungCenter;
    private Kodi lastGuide;

    MediaTools(Kodi kodi, Kodi samsung, Yatse yatse, int kodiCenter, int samsungCenter) {
        this(List.of(new Player("kodi", "Hlavní Kodi", kodi, kodiCenter)), samsung, yatse, samsungCenter);
    }

    MediaTools(List<Player> players, Kodi samsung, Yatse yatse, int samsungCenter) {
        if (players.isEmpty()) throw new IllegalArgumentException("Zapni aspoň jeden přehrávač Kodi.");
        this.players = List.copyOf(players);
        this.active = this.players.stream().filter(p -> p.client() != null).findFirst().orElse(null);
        this.samsung = samsung;
        this.yatse = yatse;
        this.samsungCenter = samsungCenter;
    }

    JSONObject execute(String name, JSONObject args) {
        try {
            return switch (name) {
                case "prehravace_kodi" -> playerList();
                case "prepnout_kodi" -> selectKodi(args.optString("cil"));
                case "prepnout_yatse" -> select(args.optString("cil"));
                case "napajeni_kodi" -> power(args);
                case "hudba_do_telefonu" -> renderer("telefon", "prevest_frontu");
                case "prepnout_prehravac_yatse" -> renderer(args.optString("cil"), args.optString("rezim"));
                case "tv_program" -> guide(args);
                case "prepnout_tv" -> lastGuide == null ? fail("Nejdřív načti TV program.")
                        : lastGuide.execute(name, args);
                default -> onActivePlayer(name, args);
            };
        } catch (IOException | JSONException | ClassCastException e) {
            return fail("Nepodařilo se načíst či ověřit údaje pro tuto akci.");
        }
    }

    private Player player(String id) {
        return players.stream().filter(item -> item.id().equals(id)).findFirst().orElse(null);
    }

    private JSONObject playerList() {
        JSONArray list = new JSONArray();
        for (Player player : players)
            list.put(obj("id", player.id(), "nazev", player.label(), "aktivni", player == active,
                    "primy_pristup", player.client() != null, "yatse_nastaveno", player.center() >= 0));
        return obj("ok", true, "prehravace", list);
    }

    private JSONObject selectKodi(String id) {
        Player selected = player(id);
        if (selected == null) return fail("Tento Kodi přehrávač není zapnutý nebo nastavený.");
        if (selected.client() == null)
            return fail("Profil je pouze v Yatse. Pro přímé povely nastav jeho adresu, nebo přepni centrum v Yatse.");
        if (active != selected) lastGuide = null;
        active = selected;
        return obj("ok", true, "kodi_cil", active.id(), "prehravac", active.label(),
                "stav", "Následující povely míří na tento Kodi. Přehrávání se nezměnilo.");
    }

    private JSONObject onActivePlayer(String name, JSONObject args) throws IOException, JSONException {
        if (active == null) return fail("Pro tuto funkci nastav přímou adresu Kodi.");
        boolean scoped = players.size() > 1;
        String prefix = active.id() + "/";
        String selection = args.optString("vyber");
        if (scoped && !selection.isEmpty()) {
            if (!selection.startsWith(prefix)) return fail("Výběr patří jinému přehrávači. Zvol původní Kodi nebo hledej znovu.");
            args = new JSONObject(args.toString()).put("vyber", selection.substring(prefix.length()));
        }
        JSONObject result = switch (name) {
            case "hudba_v_telefonu" -> phoneMusic(args);
            case "najit_aktualni_porad" -> findBroadcast(args);
            default -> active.client().execute(name, args);
        };
        if (scoped) {
            JSONArray rows = result.optJSONArray("vysledky");
            for (int i = 0; rows != null && i < rows.length(); i++) {
                JSONObject row = rows.optJSONObject(i);
                if (row != null && row.has("vyber")) row.put("vyber", prefix + row.getString("vyber"));
            }
            result.put("kodi_cil", active.id()).put("prehravac", active.label());
        }
        return result;
    }

    private Kodi endpoint(String id) {
        if (id.isEmpty()) return active == null ? null : active.client();
        if (id.equals("samsung")) return samsung;
        Player selected = player(id);
        return selected == null ? null : selected.client();
    }

    private JSONObject findBroadcast(JSONObject args) throws JSONException {
        String from = args.optString("cil", active.id());
        Kodi source = endpoint(from);
        if (source == null) return fail("Zvol Kodi nebo nastav adresu mostu Samsung.");
        String kind = args.optString("typ", "filmy");
        if (!(kind.equals("filmy") || kind.equals("serialy"))) return fail("Vyber filmy nebo seriály.");
        JSONObject details = source.execute("najit_aktualni_porad", obj());
        if (!details.optBoolean("ok")) return details;
        String title = details.getJSONObject("vysilani").getJSONObject("ted").getString("porad");
        String query = title.substring(0, Math.min(100, title.length()));
        JSONObject found = active.client().execute("hledat_v_addonu", obj("addon", "PLAY_ER", "dotaz", query, "typ", kind));
        if (found.optBoolean("ok") && found.getJSONArray("vysledky").length() == 0)
            found = active.client().execute("hledat_v_addonu", obj("addon", "PLAY_ER", "dotaz", query,
                    "typ", kind.equals("filmy") ? "serialy" : "filmy"));
        return found.put("vysilani", details.getJSONObject("vysilani")).put("tv_cil", from)
                .put("upozorneni", "Výsledky jsou kandidáti z katalogu PLAY.ER. Titul ani dostupnost zdroje nejsou potvrzené.");
    }

    private JSONObject guide(JSONObject args) throws JSONException {
        String target = args.optString("cil", active == null ? "" : active.id());
        Kodi endpoint = endpoint(target);
        lastGuide = null;
        if (endpoint == null) return fail("Neznámý zdroj programu nebo adresa mostu Samsung není nastavená.");
        JSONObject result = endpoint.execute("tv_program", args);
        if (result.optBoolean("ok")) lastGuide = endpoint;
        return result.put("cil", target);
    }

    private JSONObject select(String target) {
        Player selected = player(target);
        int id = target.equals("samsung") ? samsungCenter : selected == null ? -1 : selected.center();
        if (id < 0) return fail("Zadej v nastavení VOICERu ID odpovídajícího mediálního centra z Yatse.");
        return yatse.selectCenter(id)
                ? obj("ok", true, "cil", target, "stav", "Požadavek na přepnutí centra v Yatse byl předán; změna není potvrzena.")
                : fail("Aplikace Yatse nebo její rozhraní není dostupné.");
    }

    private JSONObject renderer(String target, String mode) throws IOException, JSONException {
        Player remote = player(target);
        if (remote != null) {
            if (!mode.equals("jen_prepnout")) return fail("Přenos celé fronty mezi dvěma Kodi přes Yatse zatím není ověřený.");
            if (remote.center() < 0) return fail("Zadej ID tohoto mediálního centra z Yatse.");
            return yatse.selectRemoteRenderer(remote.center())
                    ? obj("ok", true, "cil", target, "rezim", mode,
                            "stav", "Yatse dostalo požadavek změnit výstup bez přenosu fronty. Změna není potvrzena.")
                    : fail("Aplikace Yatse nebo její rozhraní není dostupné.");
        }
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
        if (migrate && (active == null || !active.client().isPlayingConnectAudio()))
            return fail("V Kodi musí hrát skladba z HUDBA: YATSE CONNECT se zaregistrovaným síťovým zdrojem. "
                    + "Přenos ostatního obsahu není podporován.");
        if (!yatse.selectRenderer(type, migrate))
            return fail("Aplikace Yatse nebo její rozhraní není dostupné.");
        return obj("ok", true, "cil", target, "rezim", mode,
                "stav", "Požadavek odeslán do Yatse. Stav přehrávače a přenos fronty zatím nejsou potvrzené.");
    }

    private JSONObject power(JSONObject args) {
        String target = args.optString("cil");
        String action = args.optString("akce");
        if ("aktualni_yatse".equals(target)) {
            String command = switch (action) {
                case "probudit" -> "wol";
                case "ukoncit_aplikaci" -> "quit";
                case "restart_zarizeni" -> "reboot";
                case "vypnout_zarizeni" -> "shutdown";
                default -> "";
            };
            if (command.isEmpty()) return fail("Neznámá akce napájení.");
            return yatse.mediaPower(command)
                    ? obj("ok", true, "stav", "Povel odeslán právě vybranému centru v Yatse. Výsledek není potvrzený.")
                    : fail("Yatse povel nepřevzalo.");
        }
        Player selected = player(target);
        if (selected == null || selected.client() == null)
            return fail("Vyber zapnuté Kodi s přímým přístupem nebo právě vybrané centrum v Yatse.");
        if ("probudit".equals(action)) return fail("Pro probuzení vyber cílové centrum přímo v Yatse.");
        return selected.client().execute("napajeni_kodi", obj("akce", action));
    }

    private JSONObject phoneMusic(JSONObject args) throws IOException, JSONException {
        String choice = args.optString("vyber").strip();
        String query = args.optString("dotaz").strip();
        if (choice.isEmpty()) return active.client().browseConnect(query, null);
        if (!query.isEmpty()) return fail("Zadej buď dotaz, nebo výběr z poslední nabídky.");
        Kodi.ConnectItem item = active.client().musicChoice(choice);
        if (item == null) return fail("Nejdřív vyhledej skladbu nebo otevři nabídku YATSE CONNECT.");
        if (item.directory()) return active.client().browseConnect("", item);
        String uri = active.client().freshConnectUrl(item);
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
