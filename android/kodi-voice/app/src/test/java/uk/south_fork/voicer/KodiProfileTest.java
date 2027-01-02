package uk.south_fork.voicer;

import static org.junit.Assert.*;
import static uk.south_fork.voicer.Json.arr;
import static uk.south_fork.voicer.Json.obj;

import java.util.concurrent.TimeUnit;
import okhttp3.Credentials;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import org.junit.Test;

public class KodiProfileTest {
    @Test public void migratesTheOldPrimaryAndKeepsDisabledProfilesDisabled() {
        KodiProfile defaults = new KodiProfile("", "http://127.0.0.1:8080", "demo", "demo", "", true, true);
        var old = obj("address", "http://127.0.0.1:9000", "user", "", "password", "", "kodiCenter", "21");
        KodiProfile primary = KodiProfile.read(old, 0, defaults);
        assertTrue(primary.enabled());
        assertFalse(primary.authentication());
        assertEquals(21, primary.player(0).center());
        assertFalse(KodiProfile.read(old, 1, defaults).enabled());
        KodiProfile disabled = new KodiProfile("Ložnice", "invalid", "demo", "demo", "invalid", false, true);
        assertEquals(disabled, KodiProfile.read(obj("kodiProfiles", arr(primary.save(), disabled.save())), 1, defaults));
        assertThrows(IllegalArgumentException.class, disabled::client);
    }

    @Test public void turningOffAuthenticationNeverSendsTheRetainedCredentials() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            String address = server.url("/").newBuilder().host("127.0.0.1").build().toString();
            for (boolean auth : new boolean[]{false, true}) {
                server.enqueue(new MockResponse().setBody("{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":\"pong\"}"));
                KodiProfile profile = new KodiProfile("", address, "demo", "test", "", true, auth);
                assertTrue(profile.client().execute("ovladat_kodi", obj("akce", "pripojeni")).getBoolean("ok"));
                var request = server.takeRequest(1, TimeUnit.SECONDS);
                assertNotNull(request);
                assertEquals(auth ? Credentials.basic("demo", "test") : null, request.getHeader("Authorization"));
            }
        }
    }
}
