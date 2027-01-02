package uk.south_fork.voicer;

import static org.junit.Assert.*;
import static uk.south_fork.voicer.Json.obj;

import org.json.JSONObject;
import org.junit.Test;

public class GrokProtocolTest {
    @Test public void configuresCzechConversationWithoutChangingPcmRatesOrKodiTools() throws Exception {
        var setup = GrokProtocol.setup(true, false, "Odpovídej stručně", 0, 1);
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
        var preview = GrokProtocol.setup(false, true, "", 2, 0);
        assertTrue(preview.functions().isEmpty());
        assertTrue(preview.event().getJSONObject("session").isNull("turn_detection"));
        assertEquals("Gemini", VoiceProvider.read("").title);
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
