package uk.south_fork.voicer;

import static uk.south_fork.voicer.Json.arr;
import static uk.south_fork.voicer.Json.obj;
import static org.junit.Assert.*;
import org.json.JSONObject;
import org.junit.Test;

public class LiveProtocolTest {
    @Test public void selectedLiveModelIsUsedForConversationAndPreview() throws Exception {
        JSONObject selected = LiveProtocol.setup(true, "", "", 2, 0, 1).getJSONObject("setup");
        assertEquals("models/gemini-4-live", selected.getString("model"));
        assertTrue(selected.has("tools"));
        assertEquals("NON_BLOCKING", selected.getJSONArray("tools").getJSONObject(0)
                .getJSONArray("functionDeclarations").getJSONObject(0).getString("behavior"));
        assertEquals("models/gemini-4-live", LiveProtocol.previewSetup("", "", 0, 0, 1)
                .getJSONObject("setup").getString("model"));
        assertEquals("models/gemini-live-1", LiveProtocol.setup(false).getJSONObject("setup").getString("model"));
        assertThrows(IllegalArgumentException.class, () -> LiveProtocol.setup(false, "", "", 0, 0, 5));
    }

    @Test public void exposesSeparateExplicitModesForTheYatseRenderer() throws Exception {
        var tools = LiveProtocol.setup(false).getJSONObject("setup").getJSONArray("tools")
                .getJSONObject(0).getJSONArray("functionDeclarations");
        JSONObject renderer = null;
        for (int i = 0; i < tools.length(); i++) {
            JSONObject candidate = tools.getJSONObject(i);
            if (candidate.getString("name").equals("prepnout_prehravac_yatse")) renderer = candidate;
        }
        assertNotNull(renderer);
        var params = renderer.getJSONObject("parameters");
        var modes = params.getJSONObject("properties").getJSONObject("rezim").getJSONArray("enum");
        assertEquals("jen_prepnout", modes.getString(0));
        assertEquals("prevest_frontu", modes.getString(1));
        assertEquals(2, params.getJSONArray("required").length());
    }

    @Test public void audioAndToolRepliesUseTheLiveWebSocketEnvelopes() throws Exception {
        JSONObject input = LiveProtocol.audio("AA==").getJSONObject("realtimeInput").getJSONObject("audio");
        assertEquals("audio/pcm;rate=16000", input.getString("mimeType"));
        assertEquals("AA==", input.getString("data"));
        JSONObject response = LiveProtocol.response(arr(
                obj("id", "call-1", "name", "otevrit_odkaz", "response", obj("ok", true))));
        assertEquals("call-1", response.getJSONObject("toolResponse")
                .getJSONArray("functionResponses").getJSONObject(0).getString("id"));
    }

    @Test public void exposesSeekWithDirectionAndSecondsToGemini() throws Exception {
        var tools = LiveProtocol.setup(false).getJSONObject("setup").getJSONArray("tools")
                .getJSONObject(0).getJSONArray("functionDeclarations");
        JSONObject seek = null;
        for (int i = 0; i < tools.length(); i++) {
            JSONObject candidate = tools.getJSONObject(i);
            if (candidate.getString("name").equals("posunout_prehravani")) seek = candidate;
        }
        assertNotNull(seek);
        JSONObject params = seek.getJSONObject("parameters");
        assertEquals("INTEGER", params.getJSONObject("properties").getJSONObject("sekundy").getString("type"));
        assertEquals("dopredu", params.getJSONObject("properties").getJSONObject("smer").getJSONArray("enum").getString(0));
        assertEquals("zpet", params.getJSONObject("properties").getJSONObject("smer").getJSONArray("enum").getString(1));
        assertEquals(2, params.getJSONArray("required").length());
    }

    @Test public void selectsGeminiVoiceAndKeepsStyleSeparateFromCoreInstructions() throws Exception {
        JSONObject setup = LiveProtocol.setup(false, "Kore", "Odpovídej stručně.").getJSONObject("setup");
        assertEquals("Kore", setup.getJSONObject("generationConfig").getJSONObject("speechConfig")
                .getJSONObject("voiceConfig").getJSONObject("prebuiltVoiceConfig").getString("voiceName"));
        var parts = setup.getJSONObject("systemInstruction").getJSONArray("parts");
        assertEquals(2, parts.length());
        assertTrue(parts.getJSONObject(1).getString("text").contains("Odpovídej stručně."));
        assertFalse(LiveProtocol.setup(false, "unknown", "").getJSONObject("setup")
                .getJSONObject("generationConfig").has("speechConfig"));
    }

    @Test public void amplifiesSpeechAndSaturatesInsteadOfWrappingPcmSamples() {
        java.nio.ByteBuffer pcm = java.nio.ByteBuffer.allocate(8).order(java.nio.ByteOrder.LITTLE_ENDIAN);
        pcm.putShort((short) 10000).putShort((short) -10000).putShort((short) 30000).putShort((short) -30000);
        VoiceAudio.amplifyPcm(pcm.array(), 30);
        assertEquals(13000, pcm.getShort(0));
        assertEquals(-13000, pcm.getShort(2));
        assertEquals(Short.MAX_VALUE, pcm.getShort(4));
        assertEquals(Short.MIN_VALUE, pcm.getShort(6));
    }

    @Test public void deeperThinkingUsesNonBlockingToolsAndKeepsTheFastDefault() throws Exception {
        JSONObject setup = LiveProtocol.setup(false, "Sulafat", "", 2, 1).getJSONObject("setup");
        JSONObject config = setup.getJSONObject("generationConfig");
        assertEquals("MEDIUM", config.getJSONObject("thinkingConfig").getString("thinkingLevel"));
        assertEquals("Sulafat", config.getJSONObject("speechConfig").getJSONObject("voiceConfig")
                .getJSONObject("prebuiltVoiceConfig").getString("voiceName"));
        assertTrue(setup.getJSONObject("systemInstruction").getJSONArray("parts").getJSONObject(1)
                .getString("text").contains("jedna až dvě věty"));
        var tools = setup.getJSONArray("tools").getJSONObject(0).getJSONArray("functionDeclarations");
        for (int i = 0; i < tools.length(); i++)
            assertEquals("NON_BLOCKING", tools.getJSONObject(i).getString("behavior"));
        JSONObject fast = LiveProtocol.setup(false).getJSONObject("setup");
        assertFalse(fast.getJSONObject("generationConfig").has("thinkingConfig"));
        assertFalse(fast.getJSONArray("tools").getJSONObject(0).getJSONArray("functionDeclarations")
                .getJSONObject(0).has("behavior"));
    }

    @Test public void voicePreviewUsesTheSameVoiceThinkingAndStyleWithoutKodiTools() throws Exception {
        JSONObject conversation = LiveProtocol.setup(false, "Sulafat", "Tykej mi.", 2, 1).getJSONObject("setup");
        JSONObject preview = LiveProtocol.previewSetup("Sulafat", "Tykej mi.", 2, 1).getJSONObject("setup");
        assertEquals(conversation.getString("model"), preview.getString("model"));
        assertEquals(conversation.getJSONObject("generationConfig").toString(),
                preview.getJSONObject("generationConfig").toString());
        assertFalse(preview.has("tools"));
        assertTrue(preview.getJSONObject("systemInstruction").getJSONArray("parts").getJSONObject(1)
                .getString("text").contains("Tykej mi."));
        assertTrue(preview.getJSONObject("systemInstruction").getJSONArray("parts").getJSONObject(2)
                .getString("text").contains("jedna až dvě věty"));
        assertTrue(conversation.has("tools"));
    }

    @Test public void onlyEnablesGoogleSearchOnRequest() throws Exception {
        assertEquals(1, LiveProtocol.setup(false).getJSONObject("setup").getJSONArray("tools").length());
        assertTrue(LiveProtocol.setup(true).getJSONObject("setup").getJSONArray("tools")
                .getJSONObject(1).has("googleSearch"));
    }
}
