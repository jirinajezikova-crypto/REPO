package uk.south_fork.voicer;

import static uk.south_fork.voicer.Json.arr;
import static uk.south_fork.voicer.Json.obj;
import static org.junit.Assert.*;
import org.json.JSONObject;
import org.junit.Test;

public class LiveProtocolTest {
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

    @Test public void onlyEnablesGoogleSearchOnRequest() throws Exception {
        assertEquals(1, LiveProtocol.setup(false).getJSONObject("setup").getJSONArray("tools").length());
        assertTrue(LiveProtocol.setup(true).getJSONObject("setup").getJSONArray("tools")
                .getJSONObject(1).has("googleSearch"));
    }
}
