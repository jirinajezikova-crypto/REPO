package uk.south_fork.voicer;

import static org.junit.Assert.*;
import static uk.south_fork.voicer.Json.obj;

import org.json.JSONObject;
import org.junit.Test;

public class GeminiProfilesTest {
    @Test public void olderSettingsKeepTheirOriginalKeyAndSelection() {
        JSONObject existing = obj("apiKey", "existing");
        assertEquals(0, GeminiProfiles.selected(existing));
        assertEquals("existing", GeminiProfiles.key(existing, 0, "packaged"));
        assertEquals("", GeminiProfiles.key(existing, 1, "packaged"));
        assertEquals("packaged", GeminiProfiles.key(obj(), 0, "packaged"));
        assertEquals("", GeminiProfiles.key(obj("apiKey", ""), 0, "packaged"));
    }

    @Test public void profileSelectionSurvivesSavingWithoutUsingAnotherProfilesKey() throws Exception {
        JSONObject settings = obj("voiceProvider", "GEMINI");
        GeminiProfiles.write(settings, new String[]{"main", "family", "", "fourth"}, 2);
        JSONObject restored = new JSONObject(settings.toString());
        assertEquals("main", restored.getString("apiKey"));
        assertEquals(2, GeminiProfiles.selected(restored));
        assertEquals("", GeminiProfiles.key(restored, GeminiProfiles.selected(restored), "packaged"));
        assertEquals("family", GeminiProfiles.key(restored, 1, "packaged"));
        assertEquals("fourth", GeminiProfiles.key(restored, 3, "packaged"));
        assertEquals(0, GeminiProfiles.selected(obj("geminiProfile", 99)));
    }
}
