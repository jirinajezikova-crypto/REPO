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
