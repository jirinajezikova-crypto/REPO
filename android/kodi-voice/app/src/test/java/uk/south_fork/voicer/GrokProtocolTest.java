package uk.south_fork.voicer;

import static org.junit.Assert.*;
import static uk.south_fork.voicer.Json.obj;

import org.json.JSONObject;
import org.junit.Test;

public class GrokProtocolTest {
    @Test public void configuresCzechConversationWithoutChangingPcmRatesOrKodiTools() throws Exception {
        var setup = GrokProtocol.setup(true, false, "Odpovídej stručně", new GrokProtocol.Options(0, 0, 2, false), 1);
        assertEquals("session.update", setup.event().getString("type"));
        var config = setup.event().getJSONObject("session");
        assertTrue(config.getString("instructions").contains("Odpovídej stručně"));
        assertEquals("server_vad", config.getJSONObject("turn_detection").getString("type"));
        var audio = config.getJSONObject("audio");
        assertEquals(16000, audio.getJSONObject("input").getJSONObject("format").getInt("rate"));
        assertEquals(24000, audio.getJSONObject("output").getJSONObject("format").getInt("rate"));
        assertTrue(setup.functions().contains("posunout_prehravani"));
        assertFalse(setup.functions().contains("web_search"));
        var tools = config.getJSONArray("tools");
        for (int i = 0; i < tools.length(); i++) {
            var tool = tools.getJSONObject(i);
            assertEquals("function", tool.getString("type"));
            assertEquals("object", tool.getJSONObject("parameters").getString("type"));
            assertFalse(tool.has("behavior"));
        }
        var preview = GrokProtocol.setup(false, true, "", new GrokProtocol.Options(0, 0, 2, true), 0);
        assertTrue(preview.functions().isEmpty());
        assertTrue(preview.event().getJSONObject("session").isNull("turn_detection"));
        assertEquals("Gemini", VoiceProvider.read("").title);
    }

    @Test public void usesDocumentedGrokSettingsAndKeepsPreviewReasoningOff() throws Exception {
        var options = new GrokProtocol.Options(1, 3, 5, true);
        assertEquals("https://api.grok.com/v1/realtime?model=grok-voice-3.0", options.endpoint());
        var session = GrokProtocol.setup(true, false, "", options, 0).event().getJSONObject("session");
        assertEquals("rex", session.getString("voice"));
        assertEquals("high", session.getJSONObject("reasoning").getString("effort"));
        var audio = session.getJSONObject("audio");
        assertEquals(1.5, audio.getJSONObject("output").getDouble("speed"), 0.001);
        assertEquals("cs-CZ", audio.getJSONObject("input").getJSONObject("transcription").getString("language_hint"));
        var preview = GrokProtocol.setup(false, true, "", options, 0).event().getJSONObject("session");
        assertEquals("rex", preview.getString("voice"));
        assertEquals("none", preview.getJSONObject("reasoning").getString("effort"));
        assertFalse(preview.getJSONObject("audio").getJSONObject("input").has("transcription"));
        var invalid = new GrokProtocol.Options(9, -1, -1, false);
        assertEquals("grok-voice-latest", invalid.modelName());
        assertEquals("eve", invalid.voiceId());
        assertEquals(1.0, invalid.audioSpeed(), 0.001);
    }

    @Test public void reportsGrokAccessBillingQuotaAndModelErrorsWithoutEchoingServerText() {
        assertTrue(GrokProtocol.error(403, "permission_denied").contains("odmítl přístup"));
        assertTrue(GrokProtocol.error(403, "billing project internal-details").contains("fakturaci"));
        assertFalse(GrokProtocol.error(403, "billing project internal-details").contains("internal-details"));
        assertTrue(GrokProtocol.error(429, "").contains("limit"));
        assertTrue(GrokProtocol.error(0, "invalid_model").contains("grok-voice-latest"));
    }

    @Test public void waitsForCompletionAndRejectsDuplicateOrInterruptedToolCalls() throws Exception {
        var turns = new GrokProtocol.Turns();
        assertTrue(turns.start(obj("id", "first")));
        var pause = obj("response_id", "first", "call_id", "a", "name", "ovladat_kodi",
                "arguments", "{\"akce\":\"pauza\"}");
        var status = obj("response_id", "first", "call_id", "b", "name", "ovladat_kodi",
                "arguments", "{\"akce\":\"stav\"}");
        assertTrue(turns.queue(pause));
        assertTrue(turns.queue(status));
        assertTrue(turns.queue(pause));
        assertNull(turns.complete(obj("id", "other", "status", "completed")));
        var batch = turns.complete(obj("id", "first", "status", "completed"));
        assertEquals(2, batch.size());
        assertEquals("pauza", GrokProtocol.arguments(batch.get(0)).getString("akce"));
        JSONObject output = GrokProtocol.toolResult("a", obj("ok", true)).getJSONObject("item");
        assertEquals("function_call_output", output.getString("type"));
        assertEquals("a", output.getString("call_id"));
        assertTrue(new JSONObject(output.getString("output")).getBoolean("ok"));
        assertNull(turns.complete(obj("id", "first", "status", "completed")));
        assertTrue(turns.start(obj("id", "second")));
        assertTrue(turns.queue(obj("response_id", "second", "call_id", "a")));
        assertTrue(turns.complete(obj("id", "second")).isEmpty());
        assertTrue(turns.start(obj("id", "third")));
        assertTrue(turns.queue(obj("response_id", "third", "call_id", "c")));
        int before = turns.generation();
        turns.interrupt();
        assertNotEquals(before, turns.generation());
        assertNull(turns.complete(obj("id", "third", "status", "completed")));
        assertNull(GrokProtocol.arguments(obj("arguments", "malformed")));
    }
}
