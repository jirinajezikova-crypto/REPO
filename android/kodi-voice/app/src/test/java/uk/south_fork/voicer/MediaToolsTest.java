package uk.south_fork.voicer;

import static org.junit.Assert.*;
import static uk.south_fork.voicer.Json.arr;
import static uk.south_fork.voicer.Json.obj;

import java.time.Instant;
import java.util.concurrent.TimeUnit;
import okhttp3.HttpUrl;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import org.json.JSONObject;
import org.junit.Test;

public final class MediaToolsTest {
    private static final class Receiver implements MediaTools.Yatse {
        int center = -1;
        String audio;
        @Override public boolean selectCenter(int id) { center = id; return true; }
        @Override public boolean playLocally(String url) { audio = url; return true; }
    }

    @Test public void handsOffOnlyActiveSignedAudioFromConfiguredMusicSource() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            String origin = "http://192.168.1.22:8782";
            String audio = audio(origin, Instant.now().getEpochSecond() + 3600, "00001-A1b2C3d4E5f");
            enqueue(server, arr(obj("playerid", 1, "type", "video")));
            enqueue(server, arr(obj("playerid", 0, "type", "audio")));
            enqueue(server, obj("item", obj("file", audio)));
            enqueue(server, obj("sources", arr(obj("file", "http://192.168.1.33:8782/tubeer-audio/"))));
            enqueue(server, arr(obj("playerid", 0, "type", "audio")));
            enqueue(server, obj("item", obj("file", audio)));
            enqueue(server, obj("sources", arr(obj("file", origin + "/tubeer-audio/"))));
            Receiver receiver = new Receiver();
            MediaTools tools = new MediaTools(kodi(server), null, receiver, -1, -1);
            assertFalse(tools.execute("hudba_do_telefonu", obj("url", audio)).getBoolean("ok"));
            assertFalse(tools.execute("hudba_do_telefonu", obj()).getBoolean("ok"));
            assertNull(receiver.audio);
            JSONObject sent = tools.execute("hudba_do_telefonu", obj());
            assertTrue(sent.getBoolean("ok"));
            assertFalse(sent.toString().contains(origin));
            assertEquals(audio, receiver.audio);
            assertEquals(7, server.getRequestCount());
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

    private static void enqueue(MockWebServer server, Object result) {
        server.enqueue(new MockResponse().setBody(obj("jsonrpc", "2.0", "id", 1, "result", result).toString()));
    }
}
