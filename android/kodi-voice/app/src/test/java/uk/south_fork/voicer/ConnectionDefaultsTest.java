package uk.south_fork.voicer;

import static org.junit.Assert.assertEquals;
import static uk.south_fork.voicer.Json.obj;

import org.json.JSONObject;
import org.junit.Test;

public class ConnectionDefaultsTest {
    @Test public void defaultsApplyOnlyWhereSavedValuesAreMissing() {
        JSONObject fresh = obj();
        assertEquals("fallback", ConnectionDefaults.value(fresh, "address", "fallback"));

        JSONObject configured = obj("address", "new address", "password", "", "apiKey", JSONObject.NULL);
        assertEquals("new address", ConnectionDefaults.value(configured, "address", "fallback"));
        assertEquals("", ConnectionDefaults.value(configured, "password", "fallback"));
        assertEquals("fallback", ConnectionDefaults.value(configured, "apiKey", "fallback"));
        assertEquals("fallback", ConnectionDefaults.value(configured, "user", "fallback"));
    }
}
