package uk.south_fork.voicer;

import static org.junit.Assert.*;
import static uk.south_fork.voicer.Json.arr;
import static uk.south_fork.voicer.Json.obj;

import java.time.Instant;
import java.util.List;
import java.util.concurrent.TimeUnit;
import okhttp3.HttpUrl;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import org.json.JSONObject;
import org.junit.Test;

public final class MediaToolsTest {
    @Test public void findsCurrentBroadcastViaSamsungGuideWithoutStartingPlayback() throws Exception {
        try (MockWebServer server = new MockWebServer(); MockWebServer tv = new MockWebServer()) {
            enqueue(tv, arr(obj("playerid", 1, "type", "video")));
            enqueue(tv, obj("item", obj("id", 40, "type", "channel")));
            tv.enqueue(new MockResponse().setBody(obj("error", obj("code", -32601)).toString()));
            enqueue(tv, obj("channels", arr(obj("channelid", 40, "label", "ČT2",
                    "broadcastnow", obj("title", "Mars & Země")))));
            enqueue(server, obj("files", arr()));
            enqueue(server, obj("files", arr(obj("filetype", "directory", "title", "Mars & Země",
                    "file", "plugin://plugin.video.play_er/?action=listing_tmdb_tv&tmdb_id=7&tmdb_type=tv"))));
            MediaTools tools = new MediaTools(kodi(server), kodi(tv), new Receiver(), -1, -1);
            JSONObject result = tools.execute("najit_aktualni_porad", obj("cil", "samsung"));
            assertTrue(result.getBoolean("ok"));
            assertEquals("Mars & Země", result.getJSONObject("vysilani").getJSONObject("ted").getString("porad"));
            assertEquals(1, result.getJSONArray("vysledky").length());
            assertEquals("Player.GetActivePlayers", request(tv).getString("method"));
            assertEquals("Player.GetItem", request(tv).getString("method"));
            assertEquals("PVR.GetChannelDetails", request(tv).getString("method"));
            assertEquals("PVR.GetChannels", request(tv).getString("method"));
            JSONObject movie = request(server);
            assertEquals("Files.GetDirectory", movie.getString("method"));
            assertTrue(movie.getJSONObject("params").getString("directory").contains("name=Mars+%26+Zem%C4%9B&type=movie"));
            assertTrue(request(server).getJSONObject("params").getString("directory").endsWith("&type=tv"));
            assertEquals(2, server.getRequestCount());
        }
    }

    private static final class Receiver implements MediaTools.Yatse {
        int center = -1;
        int renderer = -1;
        int remote = -1;
        Boolean migrate;
        int rendererCalls;
        boolean available = true;
        String audio;
        String power;
        @Override public boolean selectCenter(int id) { center = id; return true; }
        @Override public boolean selectRenderer(int type, boolean transfer) {
            rendererCalls++;
            renderer = type;
            migrate = transfer;
            return available;
        }
        @Override public boolean mediaPower(String command) { power = command; return available; }
        @Override public boolean selectRemoteRenderer(int id) { remote = id; return available; }
        @Override public boolean playLocally(String url) { audio = url; return true; }
    }

    @Test public void handoffMigratesOnlyVerifiedConnectQueueAndNeverPlaysUri() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            Receiver receiver = new Receiver();
            MediaTools tools = new MediaTools(kodi(server), null, receiver, -1, -1);
            String origin = "http://192.168.1.22:8782";
            String active = audio(origin, Instant.now().getEpochSecond() + 3600, "00001-A1b2C3d4E5f");
            String next = audio(origin, Instant.now().getEpochSecond() + 3600, "00001-B1b2C3d4E5f");
            enqueueQueue(server, active, arr(obj("file", active), obj("file", next)), 2);
            JSONObject result = tools.execute("hudba_do_telefonu", obj("url", "https://example.test/song"));
            assertTrue(result.getBoolean("ok"));
            assertTrue(result.getString("stav").contains("nejsou potvrzené"));
            assertEquals(2, receiver.renderer);
            assertEquals(Boolean.TRUE, receiver.migrate);
            assertEquals(1, receiver.rendererCalls);
            assertNull(receiver.audio);
            assertEquals(-1, receiver.center);
            assertEquals(5, server.getRequestCount());
            assertEquals("Playlist.GetItems", requestAt(server, 5).getString("method"));
        }
    }

    @Test public void rejectsMixedOrIncompleteQueuesBeforeMigration() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            String origin = "http://192.168.1.22:8782";
            String active = audio(origin, Instant.now().getEpochSecond() + 3600, "A1b2C3d4E5f");
            enqueueQueue(server, active, arr(obj("file", active), obj("file", "plugin://other/video")), 2);
            enqueueQueue(server, active, arr(obj("file", active)), 2);
            Receiver receiver = new Receiver();
            MediaTools tools = new MediaTools(kodi(server), null, receiver, -1, -1);
            assertFalse(tools.execute("hudba_do_telefonu", obj()).getBoolean("ok"));
            assertFalse(tools.execute("hudba_do_telefonu", obj()).getBoolean("ok"));
            assertEquals(0, receiver.rendererCalls);
            assertNull(receiver.audio);
        }
    }

    @Test public void switchOnlyAndMigrationAreSeparateExplicitActions() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            Receiver receiver = new Receiver();
            MediaTools tools = new MediaTools(kodi(server), null, receiver, -1, -1);
            assertFalse(tools.execute("prepnout_prehravac_yatse", obj("cil", "telefon")).getBoolean("ok"));
            assertFalse(tools.execute("prepnout_prehravac_yatse",
                    obj("cil", "vychozi", "rezim", "prevest_frontu")).getBoolean("ok"));
            assertTrue(tools.execute("prepnout_prehravac_yatse",
                    obj("cil", "telefon", "rezim", "jen_prepnout")).getBoolean("ok"));
            assertEquals(2, receiver.renderer);
            assertEquals(Boolean.FALSE, receiver.migrate);
            assertTrue(tools.execute("prepnout_prehravac_yatse",
                    obj("cil", "vychozi", "rezim", "jen_prepnout")).getBoolean("ok"));
            assertEquals(1, receiver.renderer);
            assertNull(receiver.audio);
            assertEquals(0, server.getRequestCount());
            receiver.available = false;
            assertFalse(tools.execute("prepnout_prehravac_yatse",
                    obj("cil", "telefon", "rezim", "jen_prepnout")).getBoolean("ok"));
        }
    }

    @Test public void rejectsLoopbackExpiredAndWrongFileRoutes() {
        long now = 1_800_000_000;
        assertFalse(YatseCommands.isConnectAudio(HttpUrl.get(audio("http://127.0.0.1", now + 1, "A1b2C3d4E5f")), now));
        assertFalse(YatseCommands.isConnectAudio(HttpUrl.get(audio("https://audio.example", now - 1, "A1b2C3d4E5f")), now));
        assertFalse(YatseCommands.isConnectAudio(HttpUrl.get(audio("https://audio.example", now + 1, "00002-A1b2C3d4E5f")), now));
        assertFalse(YatseCommands.isConnectAudio(HttpUrl.get("https://audio.example/random.m4a"), now));
        assertFalse(YatseCommands.isConnectAudio(HttpUrl.get(audio("https://audio.example", now + 1, "A1b2C3d4E5f") + "?x=y"), now));
    }

    @Test public void browsesConnectAndStartsNewTrackOnPhoneWithoutOpeningKodiPlayer() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            String origin = "http://192.168.1.22:8782";
            String audio = audio(origin, Instant.now().getEpochSecond() + 3600, "A1b2C3d4E5f");
            String folder = "plugin://plugin.video.tube_er/?action=connect_music&kind=likes";
            enqueue(server, obj("files", arr(
                    obj("filetype", "directory", "label", "Oblíbené", "file", folder),
                    obj("filetype", "directory", "label", "Nesouvisející", "file",
                            "plugin://plugin.video.tube_er/?action=connect_music&%61ction=connect_android"))));
            enqueue(server, obj("files", arr(
                    obj("filetype", "file", "label", "Skladba", "file", audio),
                    obj("filetype", "file", "label", "Klip", "file",
                            "plugin://plugin.video.tube_er/?action=play&videoId=A1b2C3d4E5f"))));
            JSONObject sources = obj("sources", arr(obj("file", origin + "/tubeer-audio/")));
            enqueue(server, sources);
            enqueue(server, sources);
            Receiver receiver = new Receiver();
            MediaTools tools = new MediaTools(kodi(server), null, receiver, -1, -1);
            JSONObject found = tools.execute("hudba_v_telefonu", obj("dotaz", "A & B"));
            JSONObject searchRequest = request(server);
            assertEquals("Files.GetDirectory", searchRequest.getString("method"));
            assertTrue(searchRequest.getJSONObject("params").getString("directory").endsWith("kind=search&q=A+%26+B"));
            var folders = found.getJSONArray("vysledky");
            assertEquals(1, folders.length());
            String id = folders.getJSONObject(0).getString("vyber");
            var tracks = tools.execute("hudba_v_telefonu", obj("vyber", id)).getJSONArray("vysledky");
            assertEquals(folder, request(server).getJSONObject("params").getString("directory"));
            assertEquals("Files.GetSources", request(server).getString("method"));
            assertEquals(1, tracks.length());
            assertNull(receiver.audio);
            assertFalse(tools.execute("hudba_v_telefonu", obj("vyber", id)).getBoolean("ok"));
            assertTrue(tools.execute("hudba_v_telefonu", obj("vyber", tracks.getJSONObject(0).getString("vyber")))
                    .getBoolean("ok"));
            assertEquals("Files.GetSources", request(server).getString("method"));
            assertEquals(audio, receiver.audio);
            assertEquals(4, server.getRequestCount());
        }
    }

    @Test public void selectsOnlyConfiguredYatseCenters() throws Exception {
        Receiver receiver = new Receiver();
        Kodi kodi = new Kodi("http://127.0.0.1:8080", "", "");
        MediaTools tools = new MediaTools(kodi, null, receiver, -1, 18);
        assertFalse(tools.execute("prepnout_yatse", obj("cil", "kodi", "id", 91)).getBoolean("ok"));
        assertEquals(-1, receiver.center);
        assertTrue(tools.execute("prepnout_yatse", obj("cil", "samsung", "id", 91)).getBoolean("ok"));
        assertEquals(18, receiver.center);
    }

    @Test public void readsPvrProgrammeWithPlotAndTunesOnSameEndpointOnly() throws Exception {
        try (MockWebServer server = new MockWebServer(); MockWebServer tv = new MockWebServer()) {
            JSONObject channels = obj("channels", arr(
                    obj("channelid", 40, "channel", "ČT2", "broadcastnow", obj("title", "Příroda", "plot", "Dokument o horách.")),
                    obj("channelid", 41, "channel", "ČT1", "broadcastnow", obj("title", "Zprávy")),
                    obj("channelid", 42, "channel", "ČT sport", "locked", true)),
                    "limits", obj("total", 85));
            enqueue(server, channels);
            enqueue(tv, channels);
            enqueue(tv, "OK");
            MediaTools tools = new MediaTools(kodi(server), kodi(tv), new Receiver(), 3, 5);
            String old = tools.execute("tv_program", obj()).getJSONArray("program").getJSONObject(0).getString("vyber");
            JSONObject programs = tools.execute("tv_program", obj("cil", "samsung", "stanice", "ct2"));
            assertEquals("alltv", request(tv).getJSONObject("params").getString("channelgroupid"));
            assertTrue(programs.getBoolean("dalsi_strana"));
            assertEquals(1, programs.getJSONArray("program").length());
            JSONObject channel = programs.getJSONArray("program").getJSONObject(0);
            assertEquals("Dokument o horách.", channel.getJSONObject("ted").getString("popis"));
            assertFalse(tools.execute("prepnout_tv", obj("vyber", old)).getBoolean("ok"));
            assertTrue(tools.execute("prepnout_tv", obj("vyber", channel.getString("vyber"))).getBoolean("ok"));
            JSONObject tune = request(tv);
            assertEquals("Player.Open", tune.getString("method"));
            assertEquals(40, tune.getJSONObject("params").getJSONObject("item").getInt("channelid"));
            assertEquals(1, server.getRequestCount());
            assertEquals(2, tv.getRequestCount());
        }
    }

    @Test public void guardsSelectionsAcrossKodiPlayersAndUsesOnlyEnabledCenters() throws Exception {
        try (MockWebServer primary = new MockWebServer(); MockWebServer second = new MockWebServer()) {
            enqueue(primary, obj("movies", arr(obj("movieid", 42, "title", "Mars"))));
            enqueue(second, obj("movies", arr(obj("movieid", 42, "title", "Země"))));
            enqueue(second, "OK");
            Receiver receiver = new Receiver();
            MediaTools tools = new MediaTools(List.of(
                    new MediaTools.Player("kodi", "Obývák", kodi(primary), 7),
                    new MediaTools.Player("kodi2", "Ložnice", kodi(second), 9)), null, receiver, -1);
            assertEquals(2, tools.execute("prehravace_kodi", obj()).getJSONArray("prehravace").length());
            assertFalse(tools.execute("prepnout_kodi", obj("cil", "kodi3")).getBoolean("ok"));
            assertEquals(0, primary.getRequestCount());
            assertEquals(0, second.getRequestCount());
            String home = tools.execute("hledat_v_kodi", obj("typ", "movie", "dotaz", "Mars"))
                    .getJSONArray("vysledky").getJSONObject(0).getString("vyber");
            assertTrue(tools.execute("prepnout_kodi", obj("cil", "kodi2")).getBoolean("ok"));
            String bedroom = tools.execute("hledat_v_kodi", obj("typ", "movie", "dotaz", "Země"))
                    .getJSONArray("vysledky").getJSONObject(0).getString("vyber");
            assertFalse(tools.execute("prehrat_z_knihovny", obj("vyber", home)).getBoolean("ok"));
            assertTrue(tools.execute("prehrat_z_knihovny", obj("vyber", bedroom)).getBoolean("ok"));
            assertEquals(1, primary.getRequestCount());
            assertEquals(2, second.getRequestCount());
            assertEquals("VideoLibrary.GetMovies", request(second).getString("method"));
            assertEquals("Player.Open", request(second).getString("method"));
            assertFalse(tools.execute("prepnout_prehravac_yatse", obj("cil", "kodi3", "rezim", "jen_prepnout")).getBoolean("ok"));
            assertFalse(tools.execute("prepnout_prehravac_yatse", obj("cil", "kodi2", "rezim", "prevest_frontu")).getBoolean("ok"));
            assertEquals(-1, receiver.remote);
            assertTrue(tools.execute("prepnout_prehravac_yatse", obj("cil", "kodi2", "rezim", "jen_prepnout")).getBoolean("ok"));
            assertEquals(9, receiver.remote);
            assertEquals(-1, receiver.center);
            assertTrue(tools.execute("prepnout_yatse", obj("cil", "kodi2")).getBoolean("ok"));
            assertEquals(9, receiver.center);
        }
    }

    @Test public void controlsPowerOnAnExplicitTargetAndCanWakeWithoutDirectAccess() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            Receiver receiver = new Receiver();
            MediaTools.Player bedroom = new KodiProfile("Ložnice", "", "", "", "9", true, false).player(1);
            assertNull(bedroom.client());
            MediaTools tools = new MediaTools(List.of(bedroom,
                    new MediaTools.Player("kodi", "Obývák", kodi(server), 7)), null, receiver, -1);
            assertTrue(tools.execute("prepnout_yatse", obj("cil", "kodi2")).getBoolean("ok"));
            assertEquals(9, receiver.center);
            assertFalse(tools.execute("prepnout_kodi", obj("cil", "kodi2")).getBoolean("ok"));
            assertFalse(tools.execute("napajeni_kodi", obj("akce", "restart_zarizeni")).getBoolean("ok"));
            assertFalse(tools.execute("napajeni_kodi", obj("cil", "kodi2", "akce", "probudit")).getBoolean("ok"));
            assertFalse(tools.execute("napajeni_kodi", obj("cil", "aktualni_yatse", "akce", "power")).getBoolean("ok"));
            assertNull(receiver.power);
            assertEquals(0, server.getRequestCount());
            assertTrue(tools.execute("napajeni_kodi", obj("cil", "aktualni_yatse", "akce", "probudit")).getBoolean("ok"));
            assertEquals("wol", receiver.power);
            assertEquals(9, receiver.center);
            enqueue(server, "OK");
            assertTrue(tools.execute("napajeni_kodi", obj("cil", "kodi", "akce", "ukoncit_aplikaci")).getBoolean("ok"));
            assertEquals("Application.Quit", request(server).getString("method"));
            enqueue(server, "OK");
            assertTrue(tools.execute("napajeni_kodi", obj("cil", "kodi", "akce", "restart_zarizeni")).getBoolean("ok"));
            assertEquals("System.Reboot", request(server).getString("method"));
        }
    }

    @Test public void searchesMusicAndPlaysOnlyOnTheSelectedKodi() throws Exception {
        try (MockWebServer home = new MockWebServer(); MockWebServer bedroom = new MockWebServer()) {
            enqueue(bedroom, obj("songs", arr(obj("songid", 11, "title", "Alive"))));
            enqueue(bedroom, "OK");
            Receiver receiver = new Receiver();
            MediaTools tools = new MediaTools(List.of(
                    new MediaTools.Player("kodi", "Obývák", kodi(home), 7),
                    new MediaTools.Player("kodi3", "Ložnice", kodi(bedroom), 9)), null, receiver, -1);
            assertTrue(tools.execute("prepnout_kodi", obj("cil", "kodi3")).getBoolean("ok"));
            JSONObject result = tools.execute("najit_hudbu_v_kodi", obj("typ", "skladby", "dotaz", "Alive"));
            assertEquals("kodi3", result.getString("kodi_cil"));
            String choice = result.getJSONArray("vysledky").getJSONObject(0).getString("vyber");
            assertTrue(tools.execute("prepnout_kodi", obj("cil", "kodi")).getBoolean("ok"));
            assertFalse(tools.execute("prehrat_hudbu_v_kodi", obj("vyber", choice)).getBoolean("ok"));
            assertTrue(tools.execute("prepnout_kodi", obj("cil", "kodi3")).getBoolean("ok"));
            assertTrue(tools.execute("prehrat_hudbu_v_kodi", obj("vyber", choice)).getBoolean("ok"));
            assertEquals(0, home.getRequestCount());
            assertEquals(2, bedroom.getRequestCount());
            assertEquals("AudioLibrary.GetSongs", request(bedroom).getString("method"));
            assertEquals("Player.Open", request(bedroom).getString("method"));
            assertEquals(-1, receiver.renderer);
        }
    }

    private static String audio(String origin, long expiry, String track) {
        return origin + "/tubeer-audio/00001/" + expiry + "/" + "a".repeat(64) + "/" + track + ".m4a";
    }

    private static Kodi kodi(MockWebServer server) {
        return new Kodi("http://127.0.0.1:" + server.url("/").port(), "", "");
    }

    private static JSONObject request(MockWebServer server) throws Exception {
        var request = server.takeRequest(2, TimeUnit.SECONDS);
        assertNotNull(request);
        return new JSONObject(request.getBody().readUtf8());
    }

    private static JSONObject requestAt(MockWebServer server, int count) throws Exception {
        JSONObject result = null;
        for (int i = 0; i < count; i++) result = request(server);
        return result;
    }

    private static void enqueueQueue(MockWebServer server, String active, org.json.JSONArray items, int total) {
        String origin = HttpUrl.get(active).newBuilder().encodedPath("/tubeer-audio/").build().toString();
        enqueue(server, arr(obj("playerid", 0, "type", "audio")));
        enqueue(server, obj("item", obj("file", active)));
        enqueue(server, obj("sources", arr(obj("file", origin))));
        enqueue(server, obj("playlistid", 0, "position", 0));
        enqueue(server, obj("items", items, "limits", obj("start", 0, "end", items.length(), "total", total)));
    }

    private static void enqueue(MockWebServer server, Object result) {
        server.enqueue(new MockResponse().setBody(obj("jsonrpc", "2.0", "id", 1, "result", result).toString()));
    }
}
