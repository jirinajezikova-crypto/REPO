package uk.south_fork.voicer;

import static uk.south_fork.voicer.Json.arr;
import static uk.south_fork.voicer.Json.obj;

import java.io.IOException;
import java.net.Proxy;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import okhttp3.Credentials;
import okhttp3.HttpUrl;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okio.BufferedSource;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class Kodi {
    private static final MediaType JSON = MediaType.get("application/json");
    private static final Set<String> SCOPES = Set.of("movie", "tvshow", "episode");
    private static final Map<String, String> PLURALS = Map.of(
            "movie", "movies", "tvshow", "tvshows", "episode", "episodes");
    private static final Map<String, String> METHODS = Map.of(
            "movie", "VideoLibrary.GetMovies", "tvshow", "VideoLibrary.GetTVShows",
            "episode", "VideoLibrary.GetEpisodes");
    private static final Map<String, String> LIBRARY_IDS = Map.of(
            "movie", "movieid", "tvshow", "tvshowid", "episode", "episodeid");
    private static final int BODY_LIMIT = 256 * 1024;
    private static final OkHttpClient HTTP = new OkHttpClient.Builder()
            .proxy(Proxy.NO_PROXY).followRedirects(false).followSslRedirects(false)
            .callTimeout(8, TimeUnit.SECONDS).build();

    private final HttpUrl endpoint;
    private final String authorization;
    private final Set<String> offered = new java.util.HashSet<>();

    Kodi(String address, String user, String password) {
        endpoint = endpoint(address);
        authorization = user.isEmpty() && password.isEmpty() ? null
                : Credentials.basic(user, password);
    }

    static HttpUrl endpoint(String address) {
        HttpUrl url = HttpUrl.parse(address.strip());
        if (url == null || !url.username().isEmpty() || !url.password().isEmpty()
                || url.query() != null || url.fragment() != null
                || !(url.encodedPath().equals("/") || url.encodedPath().equals("/jsonrpc"))) {
            throw new IllegalArgumentException("Zadej adresu Kodi ve tvaru http://192.168.1.20:8080.");
        }
        if (!url.isHttps() && !privateIpv4(url.host())) {
            throw new IllegalArgumentException("Pro HTTP použij soukromou IP adresu Kodi; jinak použij HTTPS.");
        }
        return url.newBuilder().encodedPath("/jsonrpc").build();
    }

    private static boolean privateIpv4(String host) {
        String[] octets = host.split("\\.", -1);
        if (octets.length != 4) return false;
        int[] ip = new int[4];
        for (int i = 0; i < 4; i++) {
            if (!octets[i].matches("0|[1-9][0-9]{0,2}")) return false;
            ip[i] = Integer.parseInt(octets[i]);
            if (ip[i] > 255) return false;
        }
        return ip[0] == 10 || ip[0] == 127 || (ip[0] == 192 && ip[1] == 168)
                || (ip[0] == 172 && ip[1] >= 16 && ip[1] <= 31);
    }

    private Object call(String method, JSONObject params) throws IOException, JSONException {
        Request.Builder request = new Request.Builder().url(endpoint)
                .post(RequestBody.create(obj("jsonrpc", "2.0", "method", method,
                        "id", 1, "params", params).toString(), JSON));
        if (authorization != null) request.header("Authorization", authorization);
        try (Response response = HTTP.newCall(request.build()).execute()) {
            if (response.code() == 401 || response.code() == 403)
                throw new IOException("Kodi odmítlo přihlášení.");
            if (!response.isSuccessful() || response.body() == null)
                throw new IOException("Kodi odpovědělo HTTP " + response.code() + ".");
            BufferedSource source = response.body().source();
            if (source.request(BODY_LIMIT + 1)) throw new IOException("Odpověď Kodi je příliš velká.");
            JSONObject json = new JSONObject(source.readUtf8());
            JSONObject error = json.optJSONObject("error");
            if (error != null) throw new IOException("Kodi odmítlo operaci (RPC " + error.optInt("code") + ").");
            return json.get("result");
        }
    }

    JSONObject execute(String name, JSONObject args) {
        try {
            return switch (name) {
                case "hledat_v_kodi" -> search(args);
                case "prehrat_z_knihovny" -> playLibrary(args);
                case "otevrit_odkaz" -> openLink(args);
                case "ovladat_kodi" -> control(args);
                default -> fail("Neznámá funkce.");
            };
        } catch (IOException | JSONException | ClassCastException e) {
            return fail(e instanceof java.net.ConnectException || e instanceof java.net.SocketTimeoutException
                    ? "Kodi neodpovídá. Zkontroluj síť a adresu."
                    : safeMessage(e));
        } catch (IllegalArgumentException e) {
            return fail(e.getMessage());
        }
    }

    private static String safeMessage(Exception e) {
        String message = e.getMessage();
        if (message != null && (message.startsWith("Kodi ") || message.equals("Odpověď Kodi je příliš velká.")))
            return message;
        return "Nepodařilo se načíst odpověď z Kodi.";
    }

    private JSONObject search(JSONObject args) throws IOException, JSONException {
        String query = args.optString("dotaz").strip();
        String scope = args.optString("typ");
        String field = args.optString("pole", "title");
        if (!SCOPES.contains(scope) || query.isEmpty() || query.length() > 100
                || !Set.of("title", "genre").contains(field) || (scope.equals("episode") && field.equals("genre")))
            return fail("Zadej název nebo žánr a typ obsahu. Epizody se hledají podle názvu.");
        List<String> properties = new ArrayList<>(List.of("title", "playcount"));
        if (scope.equals("episode")) properties.addAll(List.of("showtitle", "season", "episode"));
        else properties.add("year");
        JSONObject match = obj("field", field, "operator", "contains", "value", query);
        JSONObject filter = args.optBoolean("jen_nezhlednute")
                ? obj("and", arr(match, obj("field", "playcount", "operator", "is", "value", "0"))) : match;
        JSONObject result = (JSONObject) call(METHODS.get(scope), obj("properties", new JSONArray(properties),
                "limits", obj("start", 0, "end", 10), "filter", filter));
        JSONArray matches = result.optJSONArray(PLURALS.get(scope));
        JSONArray visible = new JSONArray();
        offered.clear();
        for (int i = 0; matches != null && i < Math.min(matches.length(), 10); i++) {
            JSONObject item = matches.optJSONObject(i);
            if (item == null) continue;
            int id = item.optInt(LIBRARY_IDS.get(scope), -1);
            if (id <= 0) continue;
            String choice = scope + ":" + id;
            offered.add(choice);
            JSONObject row = obj("vyber", choice, "nazev", safeTitle(item.optString("title", item.optString("label"))),
                    "zhlednuti_v_kodi", item.optInt("playcount"));
            for (String property : properties.subList(2, properties.size())) {
                Object value = item.opt(property);
                if (value instanceof String) value = safeTitle((String) value);
                if (value != null) row.put(property, value);
            }
            visible.put(row);
        }
        return obj("ok", true, "zdroj", "místní knihovna Kodi, nikoli Trakt", "vysledky", visible);
    }

    private JSONObject playLibrary(JSONObject args) throws IOException, JSONException {
        String choice = args.optString("vyber");
        if (!offered.contains(choice)) return fail("Nejdřív najdi položku v knihovně Kodi.");
        int colon = choice.indexOf(':');
        String type = choice.substring(0, colon);
        if (type.equals("tvshow")) return fail("Nejdřív vyber konkrétní epizodu.");
        call("Player.Open", obj("item", obj(LIBRARY_IDS.get(type), Integer.parseInt(choice.substring(colon + 1)))));
        return accepted();
    }

    private JSONObject openLink(JSONObject args) throws IOException, JSONException {
        String link = mediaLink(args.optString("url"));
        call("Addons.ExecuteAddon", obj("addonid", "script.yatse.kodi",
                "params", arr("action=share", "type=unresolvedurl", "data=" + link), "wait", false));
        return obj("ok", true, "stav", "odesláno do YATSE.ER; otevření výsledků ani přehrání zatím nepotvrzeno");
    }

    static String mediaLink(String candidate) {
        HttpUrl url = candidate.length() < 1500 ? HttpUrl.parse(candidate) : null;
        if (url == null || !url.isHttps() || url.port() != 443
                || !url.username().isEmpty() || !url.password().isEmpty()) {
            throw new IllegalArgumentException("Odkaz musí být HTTPS adresa podporovaného katalogu.");
        }
        String path = url.encodedPath();
        String host = url.host();
        if (Set.of("www.youtube.com", "youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be").contains(host)) {
            String id = host.equals("youtu.be") ? path.substring(1)
                    : path.equals("/watch") ? url.queryParameter("v") : null;
            if (id != null && id.matches("[A-Za-z0-9_-]{11}"))
                return "https://www.youtube.com/watch?v=" + id;
        } else if ((Set.of("www.themoviedb.org", "themoviedb.org").contains(host)
                    && path.matches("/(movie|tv)/[0-9]+(?:-[A-Za-z0-9_%.-]+)?(?:/season/[0-9]+(?:/episode/[0-9]+)?)?/?"))
                || (Set.of("trakt.tv", "www.trakt.tv").contains(host)
                    && path.matches("/(movies|shows)/[A-Za-z0-9_-]+/?"))
                || (Set.of("csfd.cz", "www.csfd.cz").contains(host)
                    && path.matches("/film/[0-9]+(?:-[A-Za-z0-9_%.-]+)?/?"))) {
            return url.newBuilder().query(null).fragment(null).build().toString();
        }
        throw new IllegalArgumentException("Tento typ odkazu nelze předat do Kodi.");
    }

    private JSONObject control(JSONObject args) throws IOException, JSONException {
        String action = args.optString("akce");
        if (action.equals("pripojeni")) {
            return obj("ok", "pong".equals(call("JSONRPC.Ping", obj())));
        }
        if (!Set.of("stav", "pauza", "pokracovat", "zastavit").contains(action))
            return fail("Tuto akci Kodi nepodporuje.");
        JSONArray active = (JSONArray) call("Player.GetActivePlayers", obj());
        JSONObject chosen = null;
        for (int i = 0; i < active.length(); i++) {
            JSONObject player = active.optJSONObject(i);
            if (player == null || player.optInt("playerid", -1) < 0) continue;
            if (chosen == null) chosen = player;
            if (player.optString("type").equals("video")) { chosen = player; break; }
        }
        if (chosen == null) return obj("ok", true, "stav", "nic se nepřehrává");
        int id = chosen.getInt("playerid");
        if (action.equals("zastavit")) {
            call("Player.Stop", obj("playerid", id));
            return accepted();
        }
        if (action.equals("pauza") || action.equals("pokracovat")) {
            call("Player.PlayPause", obj("playerid", id, "play", action.equals("pokracovat")));
            return accepted();
        }
        JSONObject item = ((JSONObject) call("Player.GetItem", obj("playerid", id))).getJSONObject("item");
        JSONObject properties = (JSONObject) call("Player.GetProperties",
                obj("playerid", id, "properties", arr("speed")));
        return obj("ok", true, "stav", properties.optInt("speed", 0) == 0 ? "pozastaveno" : "přehrává se",
                "nazev", safeTitle(item.optString("label")));
    }

    private static String safeTitle(String title) {
        return title.substring(0, Math.min(200, title.length()));
    }

    private static JSONObject accepted() {
        return obj("ok", true, "stav", "Kodi přijalo požadavek");
    }

    private static JSONObject fail(String error) {
        return obj("ok", false, "detail", error);
    }
}
