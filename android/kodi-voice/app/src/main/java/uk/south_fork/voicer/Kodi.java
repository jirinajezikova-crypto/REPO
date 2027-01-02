package uk.south_fork.voicer;

import static uk.south_fork.voicer.Json.arr;
import static uk.south_fork.voicer.Json.obj;

import java.io.IOException;
import java.net.Proxy;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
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

    private static final OkHttpClient DIRECTORY_HTTP = HTTP.newBuilder()
            .callTimeout(35, TimeUnit.SECONDS).build();
    private static final Map<String, String> ADDONS = Map.of(
            "PLAY_ER", "plugin.video.play_er", "IPTV_ER", "plugin.video.iptv_er",
            "TUBE_ER", "plugin.video.tube_er");
    private final Map<String, AddonItem> addonItems = new java.util.HashMap<>();
    private int addonGeneration;
    private record Genre(String kodiLabel, int filmId, int seriesId) {}
    // TMDB has separate genre identifiers for movie and TV discovery.
    private static final Map<String, Genre> GENRES = Map.ofEntries(
            Map.entry("scifi", new Genre("Science Fiction", 878, 10765)),
            Map.entry("akce", new Genre("Action", 28, 10759)),
            Map.entry("dobrodruzny", new Genre("Adventure", 12, 10759)),
            Map.entry("animovany", new Genre("Animation", 16, 16)),
            Map.entry("komedie", new Genre("Comedy", 35, 35)),
            Map.entry("krimi", new Genre("Crime", 80, 80)),
            Map.entry("dokument", new Genre("Documentary", 99, 99)),
            Map.entry("drama", new Genre("Drama", 18, 18)),
            Map.entry("rodinny", new Genre("Family", 10751, 10751)),
            Map.entry("mysteriozni", new Genre("Mystery", 9648, 9648)),
            Map.entry("western", new Genre("Western", 37, 37)));
    // General discovery keeps choices from the last five successful queries in this conversation.
    private final Map<Long, List<DiscoveryChoice>> discoveries = new LinkedHashMap<>();
    private long discoveryGeneration;
    private record DiscoveryChoice(String libraryId, AddonItem addon) {}
    private final Set<String> availableVideoAddons = new java.util.HashSet<>();
    private record AddonItem(String path, String addon, boolean directory, String title, int year, JSONObject details) {}

    private final HttpUrl endpoint;
    private final String authorization;
    private final Set<String> offered = new java.util.HashSet<>();
    private final Map<String, Integer> offeredChannels = new java.util.HashMap<>();
    private static final int MUSIC_PLAYLIST = 0;
    private final Map<String, LibraryMusicChoice> offeredLibraryMusic = new java.util.HashMap<>();
    private record LibraryMusicChoice(String idField, int id) {}

    private final Map<String, ConnectItem> offeredMusic = new java.util.HashMap<>();
    private static final String CONNECT_DIRECTORY = "plugin://plugin.video.tube_er/?action=connect_music";
    record ConnectItem(String path, boolean directory) {}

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
        try (Response response = (method.equals("Files.GetDirectory") ? DIRECTORY_HTTP : HTTP)
                .newCall(request.build()).execute()) {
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
                case "hledat_v_addonu" -> searchAddon(args);
                case "zobrazit_trakt" -> traktList(args);
                case "seznam_tmdb_play_er" -> tmdbAccountList(args);
                case "seznam_tube_er" -> tubeErList(args);
                case "otevrit_vyber_addonu" -> openAddonChoice(args);
                case "prehrat_z_knihovny" -> playLibrary(args);
                case "otevrit_odkaz" -> openLink(args);
                case "ovladat_kodi" -> control(args);
                case "napajeni_kodi" -> power(args);
                case "hlasitost_kodi" -> volume(args);
                case "navigace_kodi" -> navigate(args);
                case "video_addony" -> listVideoAddons();
                case "otevrit_video_addon" -> openVideoAddon(args);
                case "seznam_play_er" -> playErList(args);
                case "pridat_watch_later" -> addWatchLater(args);
                case "pridat_do_tmdb" -> addToTmdb(args);
                case "navazat_na_titul_play_er" -> followPlayErTitle(args);
                case "pridat_na_pozdeji_tube_er" -> addTubeErWatchLater(args);
                case "prehrat_playlist_tube_er" -> playTubeErPlaylist(args);
                case "najit_obsah" -> findContent(args);
                case "najit_hudbu_v_kodi" -> searchLibraryMusic(args);
                case "prehrat_hudbu_v_kodi" -> playLibraryMusic(args);
                case "otevrit_nalezeny_obsah" -> openDiscovery(args);
                case "posunout_prehravani" -> seek(args);
                case "tv_program" -> tvGuide(args);
                case "prepnout_tv" -> tuneChannel(args);
                case "najit_aktualni_porad" -> findCurrentBroadcast();
                case "udaje_o_titulu" -> titleDetails(args);
                case "najit_herce" -> findActor(args);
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

    boolean isPlayingConnectAudio() throws IOException, JSONException {
        JSONArray players = (JSONArray) call("Player.GetActivePlayers", obj());
        JSONObject player = players.optJSONObject(0);
        if (players.length() != 1 || player == null || !player.optString("type").equals("audio")
                || player.optInt("playerid", -1) != 0) return false;
        JSONObject item = ((JSONObject) call("Player.GetItem", obj("playerid", 0,
                "properties", arr("file")))).optJSONObject("item");
        if (item == null) return false;
        String current = item.optString("file");
        HttpUrl audio = HttpUrl.parse(current);
        long now = Instant.now().getEpochSecond();
        if (!YatseCommands.isConnectAudio(audio, now)) return false;
        JSONArray sources = connectSources();
        if (!registeredConnectUrl(audio, sources)) return false;
        JSONObject properties = (JSONObject) call("Player.GetProperties", obj("playerid", 0,
                "properties", arr("playlistid", "position")));
        int playlistId = properties.optInt("playlistid", -2);
        if (playlistId == -1) return true;
        if (playlistId != 0) return false;
        int position = properties.optInt("position", -1);
        JSONObject queue = (JSONObject) call("Playlist.GetItems", obj("playlistid", 0, "properties", arr("file"),
                "limits", obj("start", 0, "end", 500)));
        JSONArray items = queue.optJSONArray("items");
        JSONObject limits = queue.optJSONObject("limits");
        if (items == null || limits == null || limits.optInt("start", -1) != 0
                || limits.optInt("total", -1) != items.length() || items.length() > 500
                || position < 0 || position >= items.length()) return false;
        JSONObject active = items.optJSONObject(position);
        if (active == null || !current.equals(active.optString("file"))) return false;
        for (int i = 0; i < items.length(); i++) {
            JSONObject row = items.optJSONObject(i);
            HttpUrl url = row == null ? null : HttpUrl.parse(row.optString("file"));
            if (!YatseCommands.isConnectAudio(url, now) || !registeredConnectUrl(url, sources)) return false;
        }
        return true;
    }

    private JSONArray connectSources() throws IOException, JSONException {
        return ((JSONObject) call("Files.GetSources", obj("media", "music"))).optJSONArray("sources");
    }

    private static boolean registeredConnectUrl(HttpUrl audio, JSONArray sources) {
        for (int i = 0; sources != null && i < sources.length(); i++) {
            JSONObject source = sources.optJSONObject(i);
            if (source != null && YatseCommands.isConnectSource(audio, source.optString("file")))
                return true;
        }
        return false;
    }

    private JSONObject searchLibraryMusic(JSONObject args) throws IOException, JSONException {
        offeredLibraryMusic.clear();
        String query = args.optString("dotaz").strip();
        String artist = args.optString("interpret").strip();
        String kind = args.optString("typ");
        if (query.length() > 100 || artist.length() > 100 || query.chars().anyMatch(Character::isISOControl)
                || artist.chars().anyMatch(Character::isISOControl))
            return fail("Zadej kratší název hudby nebo interpreta.");
        String method;
        String property;
        String idField;
        String searchField;
        JSONArray fields;
        switch (kind) {
            case "skladby" -> {
                method = "AudioLibrary.GetSongs"; property = "songs"; idField = "songid"; searchField = "title";
                fields = arr("title", "artist", "album", "duration");
            }
            case "alba" -> {
                method = "AudioLibrary.GetAlbums"; property = "albums"; idField = "albumid"; searchField = "album";
                fields = arr("title", "artist", "year");
            }
            case "interpreti" -> {
                if (!artist.isEmpty()) return fail("Při hledání interpreta zadej jméno do dotazu.");
                method = "AudioLibrary.GetArtists"; property = "artists"; idField = "artistid"; searchField = "artist";
                fields = arr();
            }
            default -> { return fail("Vyber skladby, alba nebo interprety."); }
        }
        JSONObject params = obj("properties", fields, "limits", obj("start", 0, "end", 12),
                "sort", obj("method", "label", "order", "ascending"));
        if (kind.equals("interpreti")) params.put("albumartistsonly", false);
        if (!query.isEmpty() || !artist.isEmpty()) {
            JSONObject byName = musicFilter(searchField, query);
            JSONObject byArtist = musicFilter("artist", artist);
            params.put("filter", query.isEmpty() ? byArtist : artist.isEmpty() ? byName : obj("and", arr(byName, byArtist)));
        }
        JSONObject response = (JSONObject) call(method, params);
        JSONArray rows = response.optJSONArray(property);
        JSONArray visible = arr();
        String generation = java.util.UUID.randomUUID().toString();
        for (int n = 0; rows != null && n < Math.min(rows.length(), 12); n++) {
            JSONObject row = rows.optJSONObject(n);
            if (row == null || row.optInt(idField, -1) <= 0) continue;
            String title = cleanLabel(row.optString(kind.equals("interpreti") ? "artist" : "title"));
            if (title.isEmpty()) title = cleanLabel(row.optString("label"));
            if (title.isEmpty()) continue;
            String choice = "hudba:" + generation + ":" + visible.length();
            JSONObject item = obj("vyber", choice, "nazev", title, "typ", kind);
            addMusicDetails(item, row);
            int year = row.optInt("year", -1);
            int duration = row.optInt("duration", -1);
            if (year > 1800 && year < 2200) item.put("rok", year);
            if (duration > 0) item.put("delka_sekundy", duration);
            offeredLibraryMusic.put(choice, new LibraryMusicChoice(idField, row.getInt(idField)));
            visible.put(item);
        }
        return obj("ok", true, "zdroj", "hudební knihovna vybraného Kodi", "vysledky", visible,
                "poznamka", "Hledání zahrnuje hudbu přidanou do knihovny tohoto Kodi. Dostupnost souborů při přehrávání zatím není ověřená.");
    }

    private static JSONObject musicFilter(String field, String value) {
        return obj("field", field, "operator", "contains", "value", value);
    }

    private static void addMusicDetails(JSONObject visible, JSONObject row) throws JSONException {
        JSONArray artists = row.optJSONArray("artist");
        JSONArray names = arr();
        for (int n = 0; artists != null && n < Math.min(artists.length(), 6); n++) {
            String name = cleanLabel(artists.optString(n), 100);
            if (!name.isEmpty()) names.put(name);
        }
        if (names.length() > 0) visible.put("interpreti", names);
        String album = cleanLabel(row.optString("album"));
        if (!album.isEmpty()) visible.put("album", album);
    }

    private JSONObject playLibraryMusic(JSONObject args) throws IOException, JSONException {
        LibraryMusicChoice choice = offeredLibraryMusic.get(args.optString("vyber"));
        if (choice == null) return fail("Nejdřív vyhledej hudbu v knihovně tohoto Kodi.");
        JSONObject item = obj(choice.idField(), choice.id());
        String action = args.optString("akce", "prehrat");
        return switch (action) {
            case "prehrat" -> {
                if (!"OK".equals(call("Player.Open", obj("item", item))))
                    yield fail("Kodi nepotvrdilo přijetí požadavku na přehrání.");
                yield accepted();
            }
            case "pridat_do_fronty" -> {
                if (!"OK".equals(call("Playlist.Add", obj("playlistid", MUSIC_PLAYLIST, "item", item))))
                    yield fail("Kodi nepotvrdilo přijetí požadavku na přidání do fronty.");
                yield obj("ok", true, "stav", "Kodi přijalo požadavek na přidání do hudební fronty.");
            }
            default -> fail("Vyber přehrání nebo přidání do fronty.");
        };
    }

    ConnectItem musicChoice(String id) { return offeredMusic.get(id); }

    String freshConnectUrl(ConnectItem item) throws IOException, JSONException {
        HttpUrl url = HttpUrl.parse(item.path());
        return !item.directory() && YatseCommands.isConnectAudio(url, Instant.now().getEpochSecond())
                && registeredConnectUrl(url, connectSources()) ? url.toString() : "";
    }

    JSONObject browseConnect(String query, ConnectItem folder) throws IOException, JSONException {
        if (query.length() > 160 || query.chars().anyMatch(Character::isISOControl))
            return fail("Zadej kratší název skladby, alba nebo interpreta.");
        String directory = folder != null ? folder.path() : CONNECT_DIRECTORY
                + (query.isEmpty() ? "" : "&kind=search&q=" + URLEncoder.encode(query, StandardCharsets.UTF_8));
        offeredMusic.clear();
        JSONObject data = (JSONObject) call("Files.GetDirectory", obj("directory", directory,
                "media", "music", "properties", arr("title"), "limits", obj("start", 0, "end", 40)));
        JSONArray files = data.optJSONArray("files");
        if (files == null || files.length() == 0)
            return fail("YATSE CONNECT nevrátil výsledky. Ověř připojení TUBE.ER nebo upřesni dotaz.");
        long now = Instant.now().getEpochSecond();
        JSONArray sources = null;
        boolean sourcesLoaded = false;
        String generation = java.util.UUID.randomUUID().toString();
        JSONArray visible = arr();
        for (int i = 0; i < Math.min(files.length(), 40) && visible.length() < 16; i++) {
            JSONObject row = files.optJSONObject(i);
            if (row == null) continue;
            String path = row.optString("file");
            boolean isFolder = row.optString("filetype").equals("directory");
            if (isFolder) {
                if (!connectFolder(path)) continue;
            } else {
                if (!row.optString("filetype").equals("file")) continue;
                HttpUrl url = HttpUrl.parse(path);
                if (!YatseCommands.isConnectAudio(url, now)) continue;
                if (!sourcesLoaded) {
                    sources = connectSources();
                    sourcesLoaded = true;
                }
                if (!registeredConnectUrl(url, sources)) continue;
            }
            String title = cleanLabel(row.optString("title"));
            if (title.isEmpty()) title = cleanLabel(row.optString("label"));
            if (title.isEmpty()) continue;
            String id = "connect:" + generation + ":" + visible.length();
            offeredMusic.put(id, new ConnectItem(path, isFolder));
            visible.put(obj("vyber", id, "nazev", title, "typ", isFolder ? "složka" : "skladba"));
        }
        return obj("ok", true, "cil", "telefon", "vysledky", visible,
                "poznamka", "Nabídka YATSE CONNECT. Zobrazuje jen dostupné síťové skladby a jejich složky.");
    }

    private static boolean connectFolder(String path) {
        if (path.length() > 4096) return false;
        try {
            URI uri = new URI(path);
            String query = uri.getRawQuery();
            if (query == null) return false;
            Set<String> keys = new java.util.HashSet<>();
            for (String field : query.split("&", -1)) {
                String key = field.split("=", 2)[0];
                if (!Set.of("action", "route", "kind", "id", "shelf", "index", "q").contains(key)
                        || !keys.add(key)) return false;
            }
            return "plugin".equals(uri.getScheme()) && "plugin.video.tube_er".equals(uri.getRawAuthority())
                    && (uri.getRawPath().isEmpty() || uri.getRawPath().equals("/"))
                    && uri.getRawFragment() == null
                    && routeField(path, "action").equals("connect_music")
                    && !routeField(path, "route").equals("kodi");
        } catch (URISyntaxException e) {
            return false;
        }
    }

    private JSONObject tvGuide(JSONObject args) throws IOException, JSONException {
        offeredChannels.clear();
        String guideGeneration = java.util.UUID.randomUUID().toString();
        String filter = guideKey(args.optString("stanice").strip());
        int page = args.optInt("strana", 1);
        if (filter.length() > 80 || page < 1 || page > 10) return fail("Neplatná stanice nebo stránka programu.");
        int offset = (page - 1) * 40;
        JSONObject data = (JSONObject) call("PVR.GetChannels", obj("channelgroupid", "alltv",
                "properties", arr("channel", "hidden", "locked", "broadcastnow", "broadcastnext"),
                "limits", obj("start", offset, "end", offset + 40)));
        JSONArray channels = data.optJSONArray("channels");
        if (channels == null || channels.length() == 0) return fail("Zdroj nevrátil žádné TV stanice. Ověř nastavení PVR.");
        JSONArray visible = arr();
        for (int i = 0; i < Math.min(channels.length(), 40); i++) {
            JSONObject channel = channels.optJSONObject(i);
            if (channel == null || channel.optBoolean("hidden") || channel.optBoolean("locked")) continue;
            int channelId = channel.optInt("channelid", -1);
            String name = cleanLabel(channel.optString("channel", channel.optString("label")));
            if (channelId < 0 || name.isEmpty() || !guideKey(name).contains(filter)) continue;
            String choice = "tv:" + guideGeneration + ":" + visible.length();
            JSONObject row = obj("vyber", choice, "stanice", name);
            addBroadcast(row, "ted", channel.optJSONObject("broadcastnow"));
            addBroadcast(row, "nasleduje", channel.optJSONObject("broadcastnext"));
            offeredChannels.put(choice, channelId);
            visible.put(row);
        }
        JSONObject limits = data.optJSONObject("limits");
        boolean more = page < 10 && limits != null && limits.optInt("total") > offset + 40;
        return obj("ok", true, "strana", page, "dalsi_strana", more, "program", visible,
                "poznamka", "Chybějící pořad či popis znamená, že ho zdroj nedodal.");
    }

    private static String guideKey(String value) {
        return Normalizer.normalize(value, Normalizer.Form.NFD).replaceAll("\\p{M}", "")
                .toLowerCase(Locale.ROOT);
    }

    private static void addBroadcast(JSONObject row, String field, JSONObject broadcast) throws JSONException {
        if (broadcast == null) return;
        String title = cleanLabel(broadcast.optString("title", broadcast.optString("label")));
        if (title.isEmpty()) return;
        JSONObject entry = obj("porad", title);
        for (String key : List.of("starttime", "endtime", "genre")) {
            String value = cleanLabel(broadcast.optString(key));
            if (!value.isEmpty()) entry.put(key, value);
        }
        String plot = broadcast.optString("plot").strip();
        if (plot.isEmpty()) plot = broadcast.optString("plotoutline").strip();
        if (!plot.isEmpty()) entry.put("popis", cleanLabel(plot.substring(0, Math.min(plot.length(), 500))));
        row.put(field, entry);
    }

    private JSONObject tuneChannel(JSONObject args) throws IOException, JSONException {
        Integer id = offeredChannels.get(args.optString("vyber"));
        if (id == null) return fail("Nejdřív vyhledej stanici v TV programu a vyber jednu z aktuálních možností.");
        call("Player.Open", obj("item", obj("channelid", id)));
        return accepted();
    }

    JSONObject findCurrentBroadcast() throws IOException, JSONException {
        JSONObject current = currentItem(arr("title", "channel"));
        if (current == null || !current.optString("type").equals("channel") || current.optInt("id", -1) <= 0)
            return fail("Zdroj přehrávače nepotvrdil právě běžící PVR stanici.");
        int channelId = current.getInt("id");
        JSONObject channel;
        try {
            channel = ((JSONObject) call("PVR.GetChannelDetails", obj("channelid", channelId,
                    "properties", arr("channel", "broadcastnow")))).optJSONObject("channeldetails");
        } catch (IOException e) {
            if (!"Kodi odmítlo operaci (RPC -32601).".equals(e.getMessage())) throw e;
            channel = channelFromGuide(channelId);
        }
        if (channel == null) return fail("TV program pro právě běžící stanici není dostupný.");
        JSONObject broadcast = obj("stanice", cleanLabel(channel.optString("channel", channel.optString("label"))));
        addBroadcast(broadcast, "ted", channel.optJSONObject("broadcastnow"));
        JSONObject now = broadcast.optJSONObject("ted");
        if (now == null) return fail("TV program nedodal právě běžící pořad.");
        return obj("ok", true, "vysilani", broadcast,
                "poznamka", "Název pochází z TV programu. Použij ho pro hledání v PLAY.ER; původní vysílání se nezměnilo.");
    }

    private JSONObject channelFromGuide(int channelId) throws IOException, JSONException {
        for (int start = 0; start < 200; start += 40) {
            JSONObject result = (JSONObject) call("PVR.GetChannels", obj("channelgroupid", "alltv",
                    "properties", arr("channel", "broadcastnow"), "limits", obj("start", start, "end", start + 40)));
            JSONArray channels = result.optJSONArray("channels");
            if (channels == null || channels.length() == 0) break;
            for (int i = 0; i < Math.min(40, channels.length()); i++) {
                JSONObject channel = channels.optJSONObject(i);
                if (channel != null && channel.optInt("channelid", -1) == channelId) return channel;
            }
            JSONObject limits = result.optJSONObject("limits");
            if (limits == null || limits.optInt("total", 0) <= start + 40) break;
        }
        return null;
    }

    private JSONObject findActor(JSONObject args) throws IOException, JSONException {
        String name = args.optString("jmeno").strip();
        if (name.isEmpty() || name.length() > 100 || name.chars().anyMatch(Character::isISOControl))
            return fail("Zadej jméno herce.");
        return addonDirectory("plugin://plugin.video.play_er/?action=search_actor&name="
                + URLEncoder.encode(name, StandardCharsets.UTF_8),
                "PLAY_ER", "Herci v katalogu PLAY.ER. Otevři vybranou osobu pro filmografii.");
    }

    private JSONObject currentItem(JSONArray fields) throws IOException, JSONException {
        JSONObject active = selectPlayer((JSONArray) call("Player.GetActivePlayers", obj()));
        if (active == null) return null;
        return ((JSONObject) call("Player.GetItem", obj("playerid", active.getInt("playerid"),
                "properties", fields))).optJSONObject("item");
    }

    private JSONObject titleDetails(JSONObject args) throws IOException, JSONException {
        String choice = args.optString("vyber");
        JSONObject item;
        DiscoveryChoice discovery = discoveryChoice(choice);
        AddonItem addon = discovery == null ? addonItems.get(choice) : discovery.addon();
        if (choice.isEmpty()) {
            item = currentItem(arr("title", "plot", "genre", "cast", "year", "showtitle", "season", "episode"));
        } else if (addon != null) {
            return obj("ok", true, "titul", addon.details(), "zdroj", addon.addon());
        } else if (discovery != null || offered.contains(choice)) {
            String[] parts = (discovery == null ? choice : discovery.libraryId()).split(":", 2);
            String kind = parts[0];
            String capital = kind.substring(0, 1).toUpperCase(Locale.ROOT) + kind.substring(1);
            JSONArray fields = kind.equals("episode")
                    ? arr("title", "plot", "genre", "cast", "showtitle", "season", "episode")
                    : arr("title", "plot", "genre", "cast", "year");
            item = ((JSONObject) call("VideoLibrary.Get" + (kind.equals("tvshow") ? "TVShow" : capital)
                    + "Details", obj(LIBRARY_IDS.get(kind), Integer.parseInt(parts[1]), "properties", fields)))
                    .optJSONObject(kind + "details");
        } else {
            return fail("Nejdříve vyhledej titul a vyber položku z aktuálních výsledků.");
        }
        if (item == null) return fail("Podrobnosti o titulu nejsou v Kodi dostupné.");
        JSONObject details = obj("nazev", cleanLabel(item.optString("title", item.optString("label"))));
        addMetadata(details, item);
        int year = item.optInt("year");
        if (year > 1800 && year < 2200) details.put("rok", year);
        return obj("ok", true, "titul", details, "zdroj", "Kodi");
    }

    private static void addMetadata(JSONObject target, JSONObject row) throws JSONException {
        String plot = row.optString("plot").strip();
        if (!plot.isEmpty()) target.put("popis", cleanLabel(plot.substring(0, Math.min(650, plot.length())), 650));
        String show = cleanLabel(row.optString("showtitle"));
        if (!show.isEmpty()) target.put("serial", show);
        for (String name : List.of("season", "episode")) {
            if (row.opt(name) instanceof Number n && n.intValue() >= 0) target.put(name, n.intValue());
        }
        JSONArray cast = row.optJSONArray("cast");
        JSONArray names = arr();
        for (int i = 0; cast != null && i < Math.min(cast.length(), 12); i++) {
            JSONObject person = cast.optJSONObject(i);
            if (person == null) continue;
            String name = cleanLabel(person.optString("name"));
            if (name.isEmpty()) continue;
            names.put(obj("jmeno", name, "role", cleanLabel(person.optString("role"))));
        }
        if (names.length() > 0) target.put("obsazeni", names);
        JSONArray genres = row.optJSONArray("genre");
        if (genres != null) {
            JSONArray safe = arr();
            for (int i = 0; i < Math.min(genres.length(), 8); i++) {
                String genre = cleanLabel(genres.optString(i));
                if (!genre.isEmpty()) safe.put(genre);
            }
            if (safe.length() > 0) target.put("zanry", safe);
        }
        JSONObject resume = row.optJSONObject("resume");
        if (resume != null) {
            double total = resume.optDouble("total", 0);
            double position = resume.optDouble("position", 0);
            if (Double.isFinite(total) && total > 0 && position > 0 && position <= total)
                target.put("prubeh_procent", Math.round(position * 100 / total));
        }
    }

    private static String safeMessage(Exception e) {
        String message = e.getMessage();
        if (message != null && (message.startsWith("Kodi ") || message.equals("Odpověď Kodi je příliš velká.")))
            return message;
        return "Nepodařilo se načíst odpověď z Kodi.";
    }

    private JSONObject search(JSONObject args) throws IOException, JSONException {
        return search(args, offered);
    }

    private JSONObject search(JSONObject args, Set<String> selections) throws IOException, JSONException {
        String query = args.optString("dotaz").strip();
        String scope = args.optString("typ");
        String field = args.optString("pole", "title");
        if (!SCOPES.contains(scope) || query.isEmpty() || query.length() > 100
                || !Set.of("title", "genre", "actor").contains(field) || (scope.equals("episode") && !field.equals("title")))
            return fail("Zadej název, žánr nebo herce. Epizody se hledají podle názvu.");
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
        selections.clear();
        for (int i = 0; matches != null && i < Math.min(matches.length(), 10); i++) {
            JSONObject item = matches.optJSONObject(i);
            if (item == null) continue;
            int id = item.optInt(LIBRARY_IDS.get(scope), -1);
            if (id <= 0) continue;
            String choice = scope + ":" + id;
            selections.add(choice);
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
        return playLibraryId(choice);
    }

    private JSONObject playLibraryId(String choice) throws IOException, JSONException {
        int colon = choice.indexOf(':');
        String type = choice.substring(0, colon);
        if (type.equals("tvshow")) return fail("Nejdřív vyber konkrétní epizodu.");
        call("Player.Open", obj("item", obj(LIBRARY_IDS.get(type), Integer.parseInt(choice.substring(colon + 1)))));
        return accepted();
    }

    private JSONObject searchAddon(JSONObject args) throws IOException, JSONException {
        return searchAddon(args, null);
    }

    private JSONObject searchAddon(JSONObject args, Map<String, AddonItem> selections)
            throws IOException, JSONException {
        String source = args.optString("addon");
        String query = args.optString("dotaz").strip();
        String kind = args.optString("typ", "filmy");
        if (!ADDONS.containsKey(source) || query.isEmpty() || query.length() > 100
                || query.chars().anyMatch(Character::isISOControl))
            return fail("Zadej název a dostupný addon.");
        String action;
        String parameter;
        if (source.equals("IPTV_ER")) {
            action = "search"; parameter = "q";
        } else if (source.equals("TUBE_ER")) {
            if (query.length() < 3) return fail("Pro TUBE.ER zadej alespoň tři znaky.");
            action = "af3_search"; parameter = "q";
        } else if (kind.equals("zdroje")) {
            action = "listing_search"; parameter = "name";
        } else if (kind.equals("filmy") || kind.equals("serialy")) {
            action = "search_tmdb"; parameter = "name";
        } else {
            return fail("Vyber filmy, seriály nebo zdroje.");
        }
        String directory = "plugin://" + ADDONS.get(source) + "/?action=" + action + "&"
                + parameter + "=" + URLEncoder.encode(query, StandardCharsets.UTF_8);
        if (source.equals("PLAY_ER") && !kind.equals("zdroje"))
            directory += "&type=" + (kind.equals("serialy") ? "tv" : "movie");
        String context = "Výsledky hledání v " + source + ".";
        if (selections == null) return addonDirectory(directory, source, context);
        return readAddonDirectory(directory, source, context, false, selections, "");
    }

    private JSONObject findContent(JSONObject args) throws IOException, JSONException {
        String query = args.optString("dotaz").strip();
        String genreKey = args.optString("zanr");
        Genre genre = GENRES.get(genreKey);
        String type = args.optString("typ");
        boolean series = type.equals("serial");
        if (!genreKey.isEmpty() && (genre == null || !query.isEmpty() || !(type.equals("film") || series)))
            return fail("Pro film nebo seriál zadej buď známý žánr, nebo název.");
        if (genre == null && (query.isEmpty() || query.length() > 100 || query.chars().anyMatch(Character::isISOControl)))
            return fail("Zadej název o 1 až 100 znacích.");
        String source = switch (type) {
            case "film", "serial" -> "PLAY_ER";
            case "stanice" -> "IPTV_ER";
            case "video" -> "TUBE_ER";
            default -> null;
        };
        if (source == null) return fail("Vyber film, seriál, stanici nebo video.");
        if (type.equals("video") && query.length() < 3) return fail("Pro video zadej alespoň tři znaky.");

        CompletableFuture<JSONObject> library = source.equals("PLAY_ER")
                ? CompletableFuture.supplyAsync(() -> {
                    try {
                        return search(obj("dotaz", genre == null ? query : genre.kodiLabel(),
                                "typ", series ? "tvshow" : "movie", "pole", genre == null ? "title" : "genre",
                                "jen_nezhlednute", args.optBoolean("jen_nezhlednute")), new java.util.HashSet<>());
                    } catch (IOException | JSONException | ClassCastException e) {
                        return fail("Místní knihovna je nedostupná.");
                    }
                }) : null;
        Map<String, AddonItem> addonSelections = new LinkedHashMap<>();
        JSONObject catalog;
        try {
            if (genre != null) {
                String directory = "plugin://plugin.video.play_er/?action=listing_genre&type="
                        + (series ? "tv" : "movie") + "&id=" + (series ? genre.seriesId() : genre.filmId()) + "&page=1";
                catalog = readAddonDirectory(directory, source, "Žánr v katalogu PLAY.ER.", false, addonSelections, "");
            } else {
                catalog = searchAddon(obj("addon", source, "dotaz", query,
                        "typ", series ? "serialy" : "filmy"), addonSelections);
            }
        } catch (IOException | JSONException | ClassCastException e) {
            catalog = fail("Katalog je nedostupný.");
        }
        JSONObject local = library == null ? null : library.join();
        JSONArray unavailable = arr();
        if (local != null && !local.optBoolean("ok")) unavailable.put("Kodi");
        if (!catalog.optBoolean("ok")) unavailable.put(source);
        if (unavailable.length() == (local == null ? 1 : 2))
            return obj("ok", false, "detail", "Vyhledávání je dočasně nedostupné.",
                    "neoverene_zdroje", unavailable);

        JSONArray visible = arr();
        List<DiscoveryChoice> choices = new ArrayList<>();
        long generation = ++discoveryGeneration;
        // Prefer locally playable films; for series prefer the catalog, since a library show is metadata only.
        if (type.equals("film")) appendDiscovery(visible, choices, local, "Kodi", null, generation);
        appendDiscovery(visible, choices, catalog, source, addonSelections, generation);
        if (type.equals("serial")) appendDiscovery(visible, choices, local, "Kodi", null, generation);
        if (!choices.isEmpty()) {
            discoveries.put(generation, choices);
            if (discoveries.size() > 5) discoveries.remove(discoveries.keySet().iterator().next());
        }
        return obj("ok", true, "vysledky", visible, "neoverene_zdroje", unavailable,
                "poznamka", "Výsledek z katalogu sám o sobě nepotvrzuje dostupné přehrávání, českou stopu ani zhlédnutí.");
    }

    private static void appendDiscovery(JSONArray visible, List<DiscoveryChoice> choices, JSONObject result,
                                        String source, Map<String, AddonItem> addonSelections, long generation)
            throws JSONException {
        JSONArray rows = result.optJSONArray("vysledky");
        for (int i = 0; rows != null && i < Math.min(rows.length(), 6); i++) {
            JSONObject row = rows.getJSONObject(i);
            String id = row.getString("vyber");
            AddonItem addon = addonSelections == null ? null : addonSelections.get(id);
            if (addonSelections != null && addon == null) continue;
            row.put("vyber", "obsah:" + generation + ":" + choices.size());
            row.put("zdroj", source);
            row.put("akce", addon == null ? (id.startsWith("tvshow:") ? "jen_informace" : "prehrat")
                    : addon.directory() ? "otevrit_nabidku" : "prehrat");
            if (row.has("year")) row.put("rok", row.remove("year"));
            choices.add(new DiscoveryChoice(addon == null ? id : null, addon));
            visible.put(row);
        }
    }

    private DiscoveryChoice discoveryChoice(String id) {
        if (!id.matches("obsah:[1-9][0-9]{0,17}:[0-9]{1,2}")) return null;
        String[] parts = id.split(":");
        List<DiscoveryChoice> choices = discoveries.get(Long.parseLong(parts[1]));
        int index = Integer.parseInt(parts[2]);
        return choices == null || index >= choices.size() ? null : choices.get(index);
    }

    private JSONObject openDiscovery(JSONObject args) throws IOException, JSONException {
        DiscoveryChoice choice = discoveryChoice(args.optString("vyber"));
        if (choice == null) return fail("Výběr už není dostupný. Vyhledej položku znovu.");
        return choice.addon() == null ? playLibraryId(choice.libraryId()) : openAddonItem(choice.addon());
    }

    private JSONObject volume(JSONObject args) throws IOException, JSONException {
        String action = args.optString("akce");
        if (action.equals("stav")) {
            JSONObject state = (JSONObject) call("Application.GetProperties", obj("properties", arr("volume", "muted")));
            return obj("ok", true, "hlasitost", state.getInt("volume"), "ztlumeno", state.getBoolean("muted"));
        }
        if (action.equals("ztlumit") || action.equals("odtlumit"))
            return obj("ok", true, "ztlumeno", call("Application.SetMute", obj("mute", action.equals("ztlumit"))));
        if (!Set.of("nastavit", "zvysit", "snizit").contains(action))
            return fail("Neznámá akce hlasitosti.");
        Object input = args.opt("procent");
        if (!(input instanceof Number n) || !Double.isFinite(n.doubleValue())
                || n.doubleValue() != n.intValue() || n.intValue() < 0 || n.intValue() > 100)
            return fail("Hlasitost zadej celým číslem od 0 do 100.");
        int value = n.intValue();
        if (!action.equals("nastavit")) {
            JSONObject properties = (JSONObject) call("Application.GetProperties", obj("properties", arr("volume")));
            int current = properties.getInt("volume");
            if (current < 0 || current > 100) return fail("Kodi nevrátilo platnou hlasitost.");
            value = Math.max(0, Math.min(100, current + (action.equals("zvysit") ? value : -value)));
        }
        return obj("ok", true, "hlasitost", call("Application.SetVolume", obj("volume", value)));
    }

    private JSONObject navigate(JSONObject args) throws IOException, JSONException {
        String destination = args.optString("cil");
        String method = switch (destination) {
            case "zpet" -> "Input.Back";
            case "domu" -> "Input.Home";
            case "nahoru" -> "Input.Up";
            case "dolu" -> "Input.Down";
            case "vlevo" -> "Input.Left";
            case "vpravo" -> "Input.Right";
            case "vybrat" -> "Input.Select";
            case "kontext" -> "Input.ContextMenu";
            case "informace" -> "Input.Info";
            default -> null;
        };
        if (method != null) {
            call(method, obj());
            return accepted();
        }
        String playErDialog = switch (destination) {
            case "starter" -> "show_starter";
            case "editor_klipu" -> "show_clip_editor";
            case "knihovna_klipu" -> "clips_menu";
            case "telegram_klip" -> "telegram_clip_picker";
            default -> null;
        };
        if (playErDialog != null) {
            call("Addons.ExecuteAddon", obj("addonid", ADDONS.get("PLAY_ER"),
                    "params", "?action=" + playErDialog, "wait", false));
            return accepted();
        }
        if (destination.equals("doplnky")) {
            call("GUI.ActivateWindow", obj("window", "addonbrowser"));
            return accepted();
        }
        if (destination.equals("broadcast")) {
            call("GUI.ActivateWindow", obj("window", "videos", "parameters",
                    arr("plugin://plugin.video.play_er/?action=sharing_history", "return")));
            return accepted();
        }
        if (destination.equals("yatse_connect")) {
            call("GUI.ActivateWindow", obj("window", "music", "parameters",
                    arr("plugin://plugin.video.tube_er/?action=connect_music", "return")));
            return accepted();
        }
        String addon = ADDONS.get(destination);
        if (addon != null) {
            call("GUI.ActivateWindow", obj("window", "videos", "parameters", arr("plugin://" + addon + "/", "return")));
            return accepted();
        }
        return fail("Tuto obrazovku nelze otevřít přímo. Můžeš použít navigační tlačítka Kodi.");
    }

    private JSONObject listVideoAddons() throws IOException, JSONException {
        JSONObject result = (JSONObject) call("Addons.GetAddons", obj("type", "xbmc.python.pluginsource", "content", "video",
                "enabled", true, "installed", true, "properties", arr("name"),
                "limits", obj("start", 0, "end", 100)));
        availableVideoAddons.clear();
        JSONArray list = new JSONArray();
        JSONArray addons = result.optJSONArray("addons");
        if (addons == null) return fail("Kodi nevrátilo seznam doplňků.");
        for (int i = 0; i < Math.min(addons.length(), 100); i++) {
            JSONObject addon = addons.optJSONObject(i);
            if (addon == null) continue;
            String id = addon.optString("addonid");
            if (!id.matches("plugin\\.video\\.[A-Za-z0-9._-]{1,90}")) continue;
            availableVideoAddons.add(id);
            list.put(obj("id", id, "nazev", cleanLabel(addon.optString("name", id))));
        }
        return obj("ok", true, "doplnky", list);
    }

    private JSONObject openVideoAddon(JSONObject args) throws IOException, JSONException {
        String id = args.optString("id");
        if (!availableVideoAddons.contains(id))
            return fail("Nejdřív načti seznam nainstalovaných video doplňků a vyber položku z výsledků.");
        call("GUI.ActivateWindow", obj("window", "videos", "parameters", arr("plugin://" + id + "/", "return")));
        return accepted();
    }

    private JSONObject playErList(JSONObject args) throws IOException, JSONException {
        String list = args.optString("seznam");
        String action = switch (list) {
            case "play_back", "posledni_film" -> "playback_history";
            case "play_movie" -> "list_recommendations_from_history";
            case "play_show" -> "list_recommendations_from_history_series";
            case "watch_later" -> "list_watch_later";
            case "watch_movie" -> "list_recommendations_from_watch_later";
            case "watch_show" -> "list_recommendations_from_watch_later_series";
            case "continue" -> "continue_trigger_main";
            case "nejsledovanejsi" -> "most_watched";
            default -> null;
        };
        if (action == null) return fail("Neznámý seznam PLAY.ER.");
        return addonDirectory("plugin://plugin.video.play_er/?action=" + action + (list.equals("continue") ? "&widget=1" : ""),
                "PLAY_ER", "Místní seznam PLAY.ER: " + list + ". Záznam přehrávání nepotvrzuje dokoukání.",
                list.equals("posledni_film"));
    }

    private AddonItem selectedAddonItem(JSONObject args) {
        String id = args.optString("vyber");
        DiscoveryChoice choice = discoveryChoice(id);
        return choice == null ? addonItems.get(id) : choice.addon();
    }

    private record TmdbTitle(String id, String type) {}

    private static TmdbTitle tmdbTitle(AddonItem item) {
        if (item == null || !item.addon().equals("PLAY_ER")) return null;
        String id = routeField(item.path(), "tmdb_id");
        String type = routeField(item.path(), "tmdb_type");
        return id.matches("[1-9][0-9]{0,10}") && Set.of("movie", "tv").contains(type)
                && routeField(item.path(), "episode").isEmpty() && routeField(item.path(), "season").isEmpty()
                ? new TmdbTitle(id, type) : null;
    }

    private JSONObject addWatchLater(JSONObject args) throws IOException, JSONException {
        AddonItem item = selectedAddonItem(args);
        if (item == null || !item.addon().equals("PLAY_ER"))
            return fail("Nejdřív najdi a vyber titul v katalogu PLAY.ER.");
        TmdbTitle title = tmdbTitle(item);
        if (title == null) return fail("Výsledek nemá ověřené TMDB ID filmu nebo celého seriálu.");
        JSONObject meta = obj("tmdb_id", Long.parseLong(title.id()), "media_type", title.type(), "title", item.title());
        if (item.year() > 1800 && item.year() < 2200) meta.put("year", item.year());
        executeAddon("PLAY_ER", "add_to_watch_later&meta=" + URLEncoder.encode(meta.toString(), StandardCharsets.UTF_8));
        return obj("ok", true, "stav", "Požadavek na přidání do WATCH-LATER odeslán; zápis nebyl ověřen.");
    }

    private JSONObject addToTmdb(JSONObject args) throws IOException, JSONException {
        TmdbTitle title = tmdbTitle(selectedAddonItem(args));
        if (title == null) return fail("Nejdřív vyber film nebo celý seriál z výsledků PLAY.ER.");
        String action = switch (args.optString("seznam")) {
            case "oblibene" -> "tmdb_add_favorite";
            case "watchlist" -> "tmdb_add_watchlist";
            default -> null;
        };
        if (action == null) return fail("Vyber Oblíbené nebo Watchlist účtu TMDb.");
        executeAddon("PLAY_ER", action + "&tmdb_id=" + title.id() + "&media_type=" + title.type());
        return obj("ok", true, "stav", "PLAY.ER dostal požadavek na přidání do účtu TMDb; zápis nebyl ověřen.");
    }

    private JSONObject followPlayErTitle(JSONObject args) throws IOException, JSONException {
        TmdbTitle title = tmdbTitle(selectedAddonItem(args));
        if (title == null) return fail("Nejdřív vyber film nebo celý seriál z výsledků PLAY.ER.");
        return switch (args.optString("akce")) {
            case "podobne" -> addonDirectory("plugin://plugin.video.play_er/?action=show_similar_results"
                    + "&tmdb_id=" + title.id() + "&media_type=" + title.type(), "PLAY_ER",
                    "Podobné tituly podle PLAY.ER.");
            case "kolekce" -> title.type().equals("movie")
                    ? addonDirectory("plugin://plugin.video.play_er/?action=tmdb_movie_collection"
                    + "&tmdb_id=" + title.id(), "PLAY_ER",
                    "Filmy ze stejné kolekce TMDb; ne každý film patří do kolekce.")
                    : fail("Kolekce TMDb vyžaduje vybraný film.");
            case "trailer" -> {
                executeAddon("PLAY_ER", "play_trailer&tmdb_id=" + title.id() + "&media_type=" + title.type());
                yield obj("ok", true, "stav", "PLAY.ER dostal požadavek na trailer; přehrávání nebylo ověřeno.");
            }
            default -> fail("Vyber podobné tituly, kolekci nebo trailer.");
        };
    }

    private JSONObject addTubeErWatchLater(JSONObject args) throws IOException, JSONException {
        AddonItem item = selectedAddonItem(args);
        if (item == null || !item.addon().equals("TUBE_ER") || item.directory()
                || !routeField(item.path(), "action").equals("play"))
            return fail("Nejdřív vyber konkrétní video z výsledků TUBE.ER.");
        String video = routeField(item.path(), "videoId");
        if (!video.matches("[A-Za-z0-9_-]{11}")) return fail("Výsledek nemá ověřené ID videa.");
        executeAddon("TUBE_ER", "server_manage&op=watch_later&videoId=" + video);
        return obj("ok", true, "stav", "TUBE.ER dostal požadavek na uložení Na později (TUBEHAUS); zápis nebyl ověřen.");
    }

    private JSONObject playTubeErPlaylist(JSONObject args) throws IOException, JSONException {
        AddonItem item = selectedAddonItem(args);
        if (item == null || !item.addon().equals("TUBE_ER") || !item.directory())
            return fail("Nejdřív vyber playlist z nabídky TUBE.ER.");
        String action = routeField(item.path(), "action");
        String playlist = routeField(item.path(), "playlistId");
        boolean shuffle;
        switch (args.optString("poradi", "poporade")) {
            case "poporade" -> shuffle = false;
            case "nahodne" -> shuffle = true;
            default -> { return fail("Vyber přehrání po pořadě nebo náhodně."); }
        }
        if (action.equals("local_playlist") && playlist.matches("[A-Za-z0-9_-]{10,160}")) {
            executeAddon("TUBE_ER", "library_manage&op=" + (shuffle ? "play_random" : "play_all")
                    + "&playlistId=" + playlist);
        } else if (action.equals("playlist") && validTubePlaylist(playlist)) {
            String path = "plugin://plugin.video.tube_er/?action=play_playlist&playlistId=" + playlist
                    + "&shuffle=" + shuffle;
            call("Player.Open", obj("item", obj("file", path)));
        } else return fail("Výsledek nemá ověřené ID playlistu TUBE.ER.");
        return obj("ok", true, "stav", "Kodi dostalo požadavek na přehrání playlistu; přehrávání nebylo ověřeno.");
    }

    private static boolean validTubePlaylist(String id) {
        return id.equals("wl") || id.matches("[A-Za-z0-9_-]{10,160}");
    }

    private void executeAddon(String addon, String actionQuery) throws IOException, JSONException {
        call("Addons.ExecuteAddon", obj("addonid", ADDONS.get(addon), "params", "?action=" + actionQuery, "wait", false));
    }

    private static String routeField(String path, String name) {
        String query = URI.create(path).getRawQuery();
        String result = null;
        for (String part : query.split("&")) {
            String[] pair = part.split("=", 2);
            if (pair[0].equals(name)) {
                if (pair.length != 2 || result != null) return "";
                result = pair[1];
            }
        }
        return result == null ? "" : result;
    }

    private JSONObject tmdbAccountList(JSONObject args) throws IOException, JSONException {
        String list = args.optString("seznam");
        String type = args.optString("typ", "filmy");
        Object requestedPage = args.opt("strana");
        int page = args.optInt("strana", 1);
        if (!Set.of("filmy", "serialy").contains(type) || page < 1 || page > 20
                || (requestedPage != null && (!(requestedPage instanceof Number n) || n.doubleValue() != page)))
            return fail("Vyber filmy nebo seriály a stránku od 1 do 20.");
        String section = switch (list) {
            case "oblibene" -> "favorites";
            case "watchlist" -> "watchlist";
            case "hodnocene" -> "rated";
            case "doporucene" -> "recommendations";
            case "moje_seznamy" -> "user_lists";
            default -> null;
        };
        if (section == null) return fail("Neznámý seznam účtu TMDb.");
        String action = "tmdb_" + section + (list.equals("moje_seznamy") ? ""
                : type.equals("serialy") ? "_tv" : "_movies");
        return addonDirectory("plugin://plugin.video.play_er/?action=" + action + "&page=" + page,
                "PLAY_ER", "Stránka " + page + " účtu TMDb přes PLAY.ER. Vyžaduje přihlášení k TMDb.");
    }

    private JSONObject tubeErList(JSONObject args) throws IOException, JSONException {
        String list = args.optString("seznam");
        String route = switch (list) {
            case "historie" -> "watch_history";
            case "oblibene" -> "liked_playlist";
            case "na_pozdeji" -> "playlist&playlistId=wl";
            case "playlisty" -> "user_playlists";
            case "mistni_playlisty" -> "local_playlists&widgets=true";
            case "popularni" -> "popular";
            case "hudebni_trendy" -> "trending&type=music";
            default -> null;
        };
        if (route == null) return fail("Neznámý seznam TUBE.ER.");
        return addonDirectory("plugin://plugin.video.tube_er/?action=" + route, "TUBE_ER",
                "Seznam TUBE.ER: " + list + ". Oblíbené vyžadují nastavený playlist, Na později vyžaduje TUBEHAUS.");
    }

    private JSONObject traktList(JSONObject args) throws IOException, JSONException {
        String list = args.optString("seznam");
        String category = args.optString("typ", "filmy");
        Object requestedPage = args.opt("strana");
        int page = args.optInt("strana", 1);
        if (!Set.of("filmy", "serialy").contains(category) || page < 1 || page > 20
                || (requestedPage != null && (!(requestedPage instanceof Number n) || n.doubleValue() != page)))
            return fail("Vyber filmy nebo seriály a stránku od 1 do 20.");
        String action = switch (list) {
            case "doporucene" -> "trakt_recommended";
            case "historie" -> "trakt_history";
            case "watchlist" -> "trakt_watchlist";
            case "rozkoukane" -> "trakt_in_progress";
            case "dalsi_epizody" -> "trakt_next_to_watch";
            case "oblibene" -> "trakt_favorites";
            case "moje_seznamy" -> "trakt_personal_lists";
            case "popularni_seznamy" -> "trakt_popular_lists";
            case "trendy" -> "trakt_trending";
            case "kalendar" -> "trakt_calendar";
            default -> null;
        };
        if (action == null) return fail("Neznámý seznam Trakt.");
        String type = category.equals("filmy") ? "movies"
                : Set.of("historie", "rozkoukane").contains(list) ? "episodes" : "shows";
        String directory = "plugin://plugin.video.play_er/?action=" + action;
        if (!Set.of("moje_seznamy", "popularni_seznamy", "dalsi_epizody").contains(list))
            directory += "&category=" + type;
        if (list.equals("rozkoukane") && type.equals("episodes")) directory += "&view=episodes";
        if (!list.equals("moje_seznamy") && page > 1) directory += "&page=" + page;
        if (!Set.of("moje_seznamy", "popularni_seznamy").contains(list)) directory += "&widget=1";
        return addonDirectory(directory, "PLAY_ER",
                "Stránka " + page + " seznamu Trakt " + list + " přes PLAY.ER. Historie nemusí být úplná; "
                + "z této stránky nelze potvrdit, že zbývající tituly jsou nezhlédnuté.");
    }

    private JSONObject openAddonChoice(JSONObject args) throws IOException, JSONException {
        AddonItem item = addonItems.get(args.optString("vyber"));
        if (item == null) return fail("Nejdřív znovu vyhledej položku v addonu.");
        return openAddonItem(item);
    }

    private JSONObject openAddonItem(AddonItem item) throws IOException, JSONException {
        if (item.directory())
            return addonDirectory(item.path(), item.addon(), "Obsah výběru v " + item.addon() + ".");
        if (item.addon().equals("PLAY_ER") && routeField(item.path(), "action").equals("continue_quick_play_action")) {
            call("Addons.ExecuteAddon", obj("addonid", ADDONS.get("PLAY_ER"),
                    "params", "?" + URI.create(item.path()).getRawQuery(), "wait", false));
            return accepted();
        }
        call("Player.Open", obj("item", obj("file", item.path())));
        return obj("ok", true, "stav", "Kodi přijalo požadavek; skutečné přehrávání zatím nepotvrzeno.");
    }

    private JSONObject addonDirectory(String directory, String source, String context)
            throws IOException, JSONException {
        return addonDirectory(directory, source, context, false);
    }

    private JSONObject addonDirectory(String directory, String source, String context, boolean lastMovie)
            throws IOException, JSONException {
        addonItems.clear();
        addonGeneration++;
        return readAddonDirectory(directory, source, context, lastMovie, addonItems, "addon:" + addonGeneration + ":");
    }

    private JSONObject readAddonDirectory(String directory, String source, String context, boolean lastMovie,
                                          Map<String, AddonItem> selections, String prefix)
            throws IOException, JSONException {
        JSONObject result = (JSONObject) call("Files.GetDirectory", obj("directory", directory,
                "media", "video", "properties", arr("title", "year", "plot", "genre", "showtitle", "season", "episode", "resume", "cast"),
                "limits", obj("start", 0, "end", lastMovie ? 100 : 30)));
        JSONArray files = result.optJSONArray("files");
        if (files == null) return fail("Kodi nevrátilo seznam. Zkontroluj addon a jeho přihlášení.");
        JSONArray visible = new JSONArray();
        for (int i = 0; i < files.length() && visible.length() < (lastMovie ? 1 : 10); i++) {
            JSONObject row = files.optJSONObject(i);
            if (row == null) continue;
            boolean isDirectory = row.optString("filetype").equals("directory");
            if (!isDirectory && !row.optString("filetype").equals("file")) continue;
            String path = row.optString("file");
            if (!validAddonResult(path, source, isDirectory)) continue;
            if (lastMovie && !routeField(path, "tmdb_type").equals("movie")) continue;
            String title = cleanLabel(row.optString("title"));
            if (title.isEmpty()) title = cleanLabel(row.optString("label"));
            if (title.isEmpty()) continue;
            String id = prefix + visible.length();
            int year = row.optInt("year");
            JSONObject item = obj("vyber", id, "nazev", title,
                    "typ", isDirectory ? "složka" : "přehratelná položka");
            if (year > 1800 && year < 2200) item.put("rok", year);
            JSONObject details = obj("nazev", title);
            if (item.has("rok")) details.put("rok", year);
            addMetadata(details, row);
            for (String key : List.of("serial", "season", "episode", "prubeh_procent")) {
                if (details.has(key)) item.put(key, details.get(key));
            }
            selections.put(id, new AddonItem(path, source, isDirectory, title, year, details));
            visible.put(item);
        }
        return obj("ok", true, "zdroj", context, "vysledky", visible,
                "poznamka", "Odkazy zůstávají v telefonu. Prázdný seznam může znamenat "
                        + "žádné výsledky, chybějící addon nebo chybějící přihlášení.");
    }

    private static String cleanLabel(String value) {
        return cleanLabel(value, 200);
    }

    private static String cleanLabel(String value, int limit) {
        String text = value.replaceAll("(?i)\\[/?(?:B|I|LIGHT|UPPERCASE|LOWERCASE|COLOR(?: [^\\]]+)?)\\]", "")
                .replaceAll("[\\p{Cntrl}]", " ").replaceAll("\\s+", " ").strip();
        return text.substring(0, Math.min(limit, text.length()));
    }

    private static boolean validAddonResult(String path, String source, boolean directory) {
        if (path.length() > 16384 || path.chars().anyMatch(Character::isISOControl)) return false;
        try {
            URI uri = new URI(path);
            if (!"plugin".equals(uri.getScheme()) || !ADDONS.get(source).equals(uri.getRawAuthority())
                    || uri.getRawFragment() != null || !(uri.getRawPath().isEmpty() || uri.getRawPath().equals("/"))
                    || uri.getRawQuery() == null) return false;
            String action = null;
            Set<String> keys = new java.util.HashSet<>();
            for (String part : uri.getRawQuery().split("&")) {
                String[] pair = part.split("=", 2);
                if (!pair[0].matches("[a-zA-Z0-9_]+") || !keys.add(pair[0])) return false;
                if (pair[0].equals("action")) {
                    if (action != null || pair.length != 2) return false;
                    action = pair[1];
                }
            }
            if (action == null) return false;
            if (source.equals("TUBE_ER")) {
                if (!directory) return action.equals("play");
                String playlist = routeField(path, "playlistId");
                if (action.equals("playlist"))
                    return keys.equals(Set.of("action", "playlistId"))
                            && validTubePlaylist(playlist);
                if (!action.equals("local_playlist") || !playlist.matches("[A-Za-z0-9_-]{10,160}")
                        || playlist.startsWith("RD")
                        || !Set.of("action", "playlistId", "page", "widgets").containsAll(keys)) return false;
                return (!keys.contains("page") || routeField(path, "page").matches("[1-9][0-9]{0,2}"))
                        && (!keys.contains("widgets") || routeField(path, "widgets").equals("true"));
            }
            if (source.equals("IPTV_ER")) return !directory && action.equals("play");
            if (action.equals("continue_quick_play_action"))
                return !directory && keys.equals(Set.of("action", "meta")) && !routeField(path, "meta").isEmpty();
            if (action.equals("trakt_list_items"))
                return directory && routeField(path, "list_id").matches("[1-9][0-9]{0,11}");
            if (action.equals("trakt_popular_lists"))
                return directory && routeField(path, "list_id").matches("[1-9][0-9]{0,11}");
            if (action.equals("tmdb_user_list_items"))
                return directory && Set.of("action", "list_id", "page").containsAll(keys)
                        && routeField(path, "list_id").matches("[1-9][0-9]{0,11}")
                        && (!keys.contains("page") || routeField(path, "page").matches("[1-9][0-9]{0,2}"));
            if (action.equals("actor_detail"))
                return directory && keys.equals(Set.of("action", "id")) && routeField(path, "id").matches("[1-9][0-9]{0,11}");
            return directory ? Set.of("find_sources", "listing_search", "listing_tmdb_tv", "tmdb_tv_season", "playback_show_history").contains(action)
                    : Set.of("play", "create_movie_playlist_action").contains(action);
        } catch (URISyntaxException | NullPointerException e) {
            return false;
        }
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

    private JSONObject seek(JSONObject args) throws IOException, JSONException {
        String direction = args.optString("smer");
        Object duration = args.opt("sekundy");
        if (!Set.of("dopredu", "zpet").contains(direction) || !(duration instanceof Number))
            return fail("Zadej směr a délku posunu v celých sekundách.");
        double value = ((Number) duration).doubleValue();
        if (!Double.isFinite(value) || value != Math.rint(value) || value < 1 || value > 86400)
            return fail("Délka posunu musí být od 1 do 86400 celých sekund.");

        JSONArray players = (JSONArray) call("Player.GetActivePlayers", obj());
        JSONObject player = selectPlayer(players);
        if (player == null) return fail("Nic se nepřehrává.");
        int id = player.getInt("playerid");
        JSONObject properties = (JSONObject) call("Player.GetProperties",
                obj("playerid", id, "properties", arr("canseek")));
        if (!properties.has("canseek") || properties.isNull("canseek"))
            return fail("Kodi nepotvrdilo, zda lze přehrávání posouvat.");
        if (!properties.getBoolean("canseek"))
            return fail("Toto přehrávání neumožňuje posun.");
        int seconds = (int) value * (direction.equals("zpet") ? -1 : 1);
        call("Player.Seek", obj("playerid", id, "value", obj("seconds", seconds)));
        return obj("ok", true, "stav", "Kodi přijalo požadavek na posun; nová pozice ještě nemusí být potvrzena.");
    }

    private static JSONObject selectPlayer(JSONArray active) {
        JSONObject chosen = null;
        for (int i = 0; i < active.length(); i++) {
            JSONObject player = active.optJSONObject(i);
            if (player == null || player.optInt("playerid", -1) < 0) continue;
            if (chosen == null) chosen = player;
            if (player.optString("type").equals("video")) return player;
        }
        return chosen;
    }

    private JSONObject power(JSONObject args) throws IOException, JSONException {
        String method = switch (args.optString("akce")) {
            case "ukoncit_aplikaci" -> "Application.Quit";
            case "restart_zarizeni" -> "System.Reboot";
            case "vypnout_zarizeni" -> "System.Shutdown";
            default -> null;
        };
        if (method == null) return fail("Neznámá akce napájení.");
        if (!"OK".equals(call(method, obj()))) return fail("Kodi nepotvrdilo přijetí povelu.");
        return accepted();
    }

    private JSONObject control(JSONObject args) throws IOException, JSONException {
        String action = args.optString("akce");
        if (action.equals("pripojeni")) {
            return obj("ok", "pong".equals(call("JSONRPC.Ping", obj())));
        }
        if (!Set.of("stav", "pauza", "pokracovat", "zastavit").contains(action))
            return fail("Tuto akci Kodi nepodporuje.");
        JSONArray active = (JSONArray) call("Player.GetActivePlayers", obj());
        JSONObject chosen = selectPlayer(active);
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
        boolean audio = chosen.optString("type").equals("audio");
        JSONArray fields = audio ? arr("title", "artist", "album") : arr("title", "showtitle", "season", "episode", "year");
        JSONObject item = ((JSONObject) call("Player.GetItem", obj("playerid", id, "properties", fields))).getJSONObject("item");
        JSONObject properties = (JSONObject) call("Player.GetProperties",
                obj("playerid", id, "properties", arr("speed")));
        JSONObject status = obj("ok", true, "stav", properties.optInt("speed", 0) == 0 ? "pozastaveno" : "přehrává se",
                "nazev", cleanLabel(item.optString("title", item.optString("label"))));
        if (audio) addMusicDetails(status, item);
        if (!item.optString("showtitle").isBlank()) status.put("serial", cleanLabel(item.getString("showtitle")));
        for (String name : List.of("season", "episode", "year")) {
            Object value = item.opt(name);
            if (value instanceof Number n && n.intValue() >= 0) status.put(name, n.intValue());
        }
        return status;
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
