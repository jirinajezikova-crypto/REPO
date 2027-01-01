package uk.south_fork.voicer;

import static uk.south_fork.voicer.Json.arr;
import static uk.south_fork.voicer.Json.obj;
import static org.junit.Assert.*;

import java.util.concurrent.TimeUnit;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import org.json.JSONObject;
import org.junit.Test;

public class KodiTest {
    @Test public void forwardsOneValidatedLinkToExistingAddon() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc("OK"));
            Kodi kodi = new Kodi(loopback(server), "viewer", "example-password");
            JSONObject result = kodi.execute("otevrit_odkaz",
                    obj("url", "https://youtu.be/dQw4w9WgXcQ?t=10"));
            assertTrue(result.getBoolean("ok"));
            assertTrue(result.getString("stav").contains("nepotvrzeno"));
            RecordedRequest request = server.takeRequest(1, TimeUnit.SECONDS);
            assertNotNull(request);
            assertEquals("/jsonrpc", request.getPath());
            assertTrue(request.getHeader("Authorization").startsWith("Basic "));
            JSONObject payload = new JSONObject(request.getBody().readUtf8());
            assertEquals("Addons.ExecuteAddon", payload.getString("method"));
            JSONObject params = payload.getJSONObject("params");
            assertEquals("script.yatse.kodi", params.getString("addonid"));
            assertEquals("action=share", params.getJSONArray("params").getString(0));
            assertEquals("type=unresolvedurl", params.getJSONArray("params").getString(1));
            assertEquals("data=https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                    params.getJSONArray("params").getString(2));
        }
    }

    @Test public void playsOnlyAnItemFromTheReturnedLibraryResults() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(obj("movies", arr(obj("movieid", 7, "title", "Ukázka",
                    "playcount", 0, "year", 2025)))));
            server.enqueue(rpc("OK"));
            Kodi kodi = new Kodi(loopback(server), "", "");
            assertFalse(kodi.execute("prehrat_z_knihovny", obj("vyber", "movie:7")).getBoolean("ok"));
            JSONObject search = kodi.execute("hledat_v_kodi",
                    obj("typ", "movie", "dotaz", "Ukázka", "jen_nezhlednute", true));
            assertTrue(search.getBoolean("ok"));
            assertEquals("movie:7", search.getJSONArray("vysledky").getJSONObject(0).getString("vyber"));
            assertFalse(kodi.execute("prehrat_z_knihovny", obj("vyber", "movie:8")).getBoolean("ok"));
            assertTrue(kodi.execute("prehrat_z_knihovny", obj("vyber", "movie:7")).getBoolean("ok"));
            assertEquals(2, server.getRequestCount());
            JSONObject library = take(server);
            assertEquals("VideoLibrary.GetMovies", library.getString("method"));
            assertEquals("playcount", library.getJSONObject("params").getJSONObject("filter")
                    .getJSONArray("and").getJSONObject(1).getString("field"));
            JSONObject playback = take(server);
            assertEquals("Player.Open", playback.getString("method"));
            assertEquals(7, playback.getJSONObject("params").getJSONObject("item").getInt("movieid"));
        }
    }

    @Test public void rejectsOtherUrlHostsAndDoesNotFollowRedirects() throws Exception {
        try (MockWebServer kodiServer = new MockWebServer(); MockWebServer redirect = new MockWebServer()) {
            kodiServer.enqueue(new MockResponse().setResponseCode(307)
                    .addHeader("Location", redirect.url("/jsonrpc")));
            Kodi kodi = new Kodi(loopback(kodiServer), "viewer", "example-password");
            assertFalse(kodi.execute("otevrit_odkaz",
                    obj("url", "https://www.youtube.com.evil.test/watch?v=dQw4w9WgXcQ")).getBoolean("ok"));
            assertFalse(kodi.execute("otevrit_odkaz",
                    obj("url", "https://www.youtube.com@evil.test/watch?v=dQw4w9WgXcQ")).getBoolean("ok"));
            assertEquals(0, kodiServer.getRequestCount());
            assertFalse(kodi.execute("ovladat_kodi", obj("akce", "pripojeni")).getBoolean("ok"));
            assertEquals(0, redirect.getRequestCount());
            assertThrows(IllegalArgumentException.class, () -> Kodi.endpoint("http://example.org"));
        }
    }

    @Test public void checksActualPlayerStateAfterOpening() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(arr(obj("playerid", 3, "type", "video"))));
            server.enqueue(rpc(obj("item", obj("label", "Ukázka"))));
            server.enqueue(rpc(obj("speed", 1)));
            Kodi kodi = new Kodi(loopback(server), "", "");
            JSONObject result = kodi.execute("ovladat_kodi", obj("akce", "stav"));
            assertEquals("přehrává se", result.getString("stav"));
            assertEquals("Ukázka", result.getString("nazev"));
            assertEquals("Player.GetActivePlayers", take(server).getString("method"));
            assertEquals(3, take(server).getJSONObject("params").getInt("playerid"));
            assertEquals("speed", take(server).getJSONObject("params").getJSONArray("properties").getString(0));
        }
    }

    @Test public void searchesTubeAndPlaysOnlyTheOfferedItem() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            String path = "plugin://plugin.video.tube_er/?action=play&videoId=dQw4w9WgXcQ";
            server.enqueue(rpc(obj("files", arr(
                    obj("filetype", "file", "file", path, "label", "[B]Trailer[/B]"),
                    obj("filetype", "file", "file", "plugin://plugin.video.tube_er/?action=delete&id=1", "label", "bad"),
                    obj("filetype", "file", "file", "plugin://evil/?action=play", "label", "bad")))));
            server.enqueue(rpc("OK"));
            Kodi kodi = new Kodi(loopback(server), "", "");
            JSONObject results = kodi.execute("hledat_v_addonu", obj("addon", "TUBE_ER", "dotaz", "český trailer"));
            assertTrue(results.getBoolean("ok"));
            assertEquals(1, results.getJSONArray("vysledky").length());
            assertEquals("Trailer", results.getJSONArray("vysledky").getJSONObject(0).getString("nazev"));
            assertFalse(results.toString().contains("plugin://"));
            String id = results.getJSONArray("vysledky").getJSONObject(0).getString("vyber");
            JSONObject request = take(server);
            assertEquals("Files.GetDirectory", request.getString("method"));
            assertEquals("plugin://plugin.video.tube_er/?action=af3_search&q=%C4%8Desk%C3%BD+trailer",
                    request.getJSONObject("params").getString("directory"));
            assertFalse(kodi.execute("otevrit_vyber_addonu", obj("vyber", "addon:1:99")).getBoolean("ok"));
            assertTrue(kodi.execute("otevrit_vyber_addonu", obj("vyber", id)).getBoolean("ok"));
            assertEquals(path, take(server).getJSONObject("params").getJSONObject("item").getString("file"));
        }
    }

    @Test public void playErFoldersCanBeBrowsedBeforeChoosingSource() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            String folder = "plugin://plugin.video.play_er/?action=find_sources&meta=example";
            String file = "plugin://plugin.video.play_er/?action=play&link=private-data";
            server.enqueue(rpc(obj("files", arr(obj("filetype", "directory", "file", folder, "title", "Film")))));
            server.enqueue(rpc(obj("files", arr(obj("filetype", "file", "file", file, "title", "Zdroj")))));
            server.enqueue(rpc("OK"));
            Kodi kodi = new Kodi(loopback(server), "", "");
            JSONObject initial = kodi.execute("hledat_v_addonu", obj("addon", "PLAY_ER", "dotaz", "Film"));
            String firstId = initial.getJSONArray("vysledky").getJSONObject(0).getString("vyber");
            assertTrue(take(server).getJSONObject("params").getString("directory").contains("action=search_tmdb"));
            JSONObject next = kodi.execute("otevrit_vyber_addonu", obj("vyber", firstId));
            assertEquals(folder, take(server).getJSONObject("params").getString("directory"));
            assertFalse(next.toString().contains("private-data"));
            assertFalse(kodi.execute("otevrit_vyber_addonu", obj("vyber", firstId)).getBoolean("ok"));
            String secondId = next.getJSONArray("vysledky").getJSONObject(0).getString("vyber");
            assertTrue(kodi.execute("otevrit_vyber_addonu", obj("vyber", secondId)).getBoolean("ok"));
            assertEquals(file, take(server).getJSONObject("params").getJSONObject("item").getString("file"));
        }
    }

    @Test public void iptvSearchAndTraktFeedUseTheirDocumentedRoutes() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(obj("files", arr(obj("filetype", "file",
                    "file", "plugin://plugin.video.iptv_er/?action=play&id=CT1.cz", "label", "ČT1")))));
            server.enqueue(rpc(obj("files", arr())));
            Kodi kodi = new Kodi(loopback(server), "", "");
            assertTrue(kodi.execute("hledat_v_addonu", obj("addon", "IPTV_ER", "dotaz", "ČT1")).getBoolean("ok"));
            assertTrue(take(server).getJSONObject("params").getString("directory").contains("action=search&q=%C4%8CT1"));
            JSONObject trakt = kodi.execute("zobrazit_trakt", obj("seznam", "historie", "typ", "serialy"));
            assertTrue(trakt.getString("zdroj").contains("Historie nemusí být úplná"));
            assertEquals("plugin://plugin.video.play_er/?action=trakt_history&category=episodes&widget=1",
                    take(server).getJSONObject("params").getString("directory"));
        }
    }

    @Test public void rejectsMalformedOrUnexpectedAddonPaths() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(obj("files", arr(
                    obj("filetype", "file", "file", "plugin://plugin.video.play_er/?action=play&action=delete", "label", "bad"),
                    obj("filetype", "directory", "file", "plugin://plugin.video.play_er/?action=clear_history", "label", "bad"),
                    obj("filetype", "file", "file", "https://attacker.invalid/video", "label", "bad")))));
            Kodi kodi = new Kodi(loopback(server), "", "");
            assertFalse(kodi.execute("hledat_v_addonu", obj("addon", "MISSING", "dotaz", "abc")).getBoolean("ok"));
            JSONObject results = kodi.execute("hledat_v_addonu", obj("addon", "PLAY_ER", "dotaz", "abc", "typ", "zdroje"));
            assertEquals(0, results.getJSONArray("vysledky").length());
            assertEquals(1, server.getRequestCount());
        }
    }

    @Test public void seeksTenMinutesForwardOnTheActiveVideo() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(arr(obj("playerid", 0, "type", "audio"), obj("playerid", 3, "type", "video"))));
            server.enqueue(rpc(obj("canseek", true)));
            server.enqueue(rpc(obj("time", obj("hours", 0, "minutes", 20, "seconds", 0, "milliseconds", 0))));
            Kodi kodi = new Kodi(loopback(server), "", "");
            JSONObject result = kodi.execute("posunout_prehravani", obj("smer", "dopredu", "sekundy", 600));
            assertTrue(result.getBoolean("ok"));
            assertTrue(result.getString("stav").contains("ještě nemusí být potvrzena"));
            assertEquals("Player.GetActivePlayers", take(server).getString("method"));
            JSONObject properties = take(server);
            assertEquals("Player.GetProperties", properties.getString("method"));
            assertEquals(3, properties.getJSONObject("params").getInt("playerid"));
            assertEquals("canseek", properties.getJSONObject("params").getJSONArray("properties").getString(0));
            JSONObject request = take(server);
            assertEquals("Player.Seek", request.getString("method"));
            assertEquals(3, request.getJSONObject("params").getInt("playerid"));
            assertEquals(600, request.getJSONObject("params").getJSONObject("value").getInt("seconds"));
        }
    }

    @Test public void seeksBackwardsOnAudioWhenNoVideoIsActive() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(arr(obj("playerid", 1, "type", "audio"))));
            server.enqueue(rpc(obj("canseek", true)));
            server.enqueue(rpc(obj()));
            Kodi kodi = new Kodi(loopback(server), "", "");
            assertTrue(kodi.execute("posunout_prehravani", obj("smer", "zpet", "sekundy", 150)).getBoolean("ok"));
            take(server);
            take(server);
            JSONObject seek = take(server).getJSONObject("params");
            assertEquals(1, seek.getInt("playerid"));
            assertEquals(-150, seek.getJSONObject("value").getInt("seconds"));
        }
    }

    @Test public void seekRejectsInvalidArgumentsBeforeContactingKodi() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            Kodi kodi = new Kodi(loopback(server), "", "");
            for (JSONObject args : new JSONObject[]{
                    obj("smer", "dopredu", "sekundy", 0),
                    obj("smer", "zpet", "sekundy", -1),
                    obj("smer", "dopredu", "sekundy", 86401),
                    obj("smer", "dopredu", "sekundy", 0.5),
                    obj("smer", "jinam", "sekundy", 600),
                    obj("smer", "dopredu"),
                    obj("smer", "dopredu", "sekundy", "600")}) {
                assertFalse(kodi.execute("posunout_prehravani", args).getBoolean("ok"));
            }
            assertEquals(0, server.getRequestCount());
        }
    }

    @Test public void seekReportsUnseekableAndUnavailablePlayersWithoutSeeking() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(arr()));
            server.enqueue(rpc(arr(obj("playerid", 1, "type", "video"))));
            server.enqueue(rpc(obj("canseek", false)));
            server.enqueue(rpc(arr(obj("playerid", 1, "type", "video"))));
            server.enqueue(rpc(obj()));
            Kodi kodi = new Kodi(loopback(server), "", "");
            JSONObject args = obj("smer", "dopredu", "sekundy", 600);
            assertFalse(kodi.execute("posunout_prehravani", args).getBoolean("ok"));
            assertFalse(kodi.execute("posunout_prehravani", args).getBoolean("ok"));
            assertFalse(kodi.execute("posunout_prehravani", args).getBoolean("ok"));
            assertEquals(5, server.getRequestCount());
            for (int i = 0; i < 5; i++) assertNotEquals("Player.Seek", take(server).getString("method"));
        }
    }

    private static String loopback(MockWebServer server) {
        return server.url("/").newBuilder().host("127.0.0.1").build().toString();
    }

    private static MockResponse rpc(Object result) {
        return new MockResponse().setBody(obj("jsonrpc", "2.0", "id", 1, "result", result).toString());
    }

    private static JSONObject take(MockWebServer server) throws Exception {
        RecordedRequest request = server.takeRequest(1, TimeUnit.SECONDS);
        assertNotNull(request);
        return new JSONObject(request.getBody().readUtf8());
    }
}
