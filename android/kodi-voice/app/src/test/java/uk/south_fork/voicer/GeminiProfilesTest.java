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
        GeminiProfiles.write(settings, new String[]{"main", "family", "", "fourth", "fifth"}, 4);
        JSONObject restored = new JSONObject(settings.toString());
        assertEquals("main", restored.getString("apiKey"));
        assertEquals(4, GeminiProfiles.selected(restored));
        assertEquals("fifth", GeminiProfiles.key(restored, GeminiProfiles.selected(restored), "packaged"));
        assertEquals("", GeminiProfiles.key(restored, 2, "packaged"));
        assertEquals("family", GeminiProfiles.key(restored, 1, "packaged"));
        assertEquals("fourth", GeminiProfiles.key(restored, 3, "packaged"));
        assertEquals(0, GeminiProfiles.selected(obj("geminiProfile", 99)));
        GeminiProfiles.write(restored, new String[]{"main", "family", "", "fourth", "fifth"}, 2);
        assertEquals("", GeminiProfiles.key(restored, GeminiProfiles.selected(restored), "packaged"));
    }

    @Test public void addingFifthSlotPreservesFourProfileSettings() throws Exception {
        JSONObject existing = new JSONObject("{\"apiKey\":\"main\",\"geminiAdditionalKeys\":[\"second\",\"third\",\"fourth\"],\"geminiProfile\":3}");
        String[] keys = new String[GeminiProfiles.COUNT];
        for (int i = 0; i < keys.length; i++) keys[i] = GeminiProfiles.key(existing, i, "");
        assertEquals("", keys[4]);
        keys[4] = "fifth";
        GeminiProfiles.write(existing, keys, GeminiProfiles.selected(existing));
        JSONObject restored = new JSONObject(existing.toString());
        assertEquals(3, GeminiProfiles.selected(restored));
        for (int i = 0; i < keys.length; i++) assertEquals(keys[i], GeminiProfiles.key(restored, i, ""));
    }
}
