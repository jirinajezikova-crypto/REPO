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

    @Test public void onlyEnablesGoogleSearchOnRequest() throws Exception {
        assertEquals(1, LiveProtocol.setup(false).getJSONObject("setup").getJSONArray("tools").length());
        assertTrue(LiveProtocol.setup(true).getJSONObject("setup").getJSONArray("tools")
                .getJSONObject(1).has("googleSearch"));
    }
}
