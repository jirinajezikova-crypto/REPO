package uk.south_fork.voicer;

import static org.junit.Assert.*;
import static uk.south_fork.voicer.Json.*;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import okhttp3.OkHttpClient;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

public class GroqTurnTest {
    @Test public void executesValidatedKodiCallAndSendsItsResultToGroq() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            JSONObject call = obj("id", "call_1", "type", "function", "function", obj("name", "ovladat_kodi", "arguments", "{\"akce\":\"pauza\"}"));
            JSONObject first = obj("choices", arr(obj("message", obj("role", "assistant", "content", JSONObject.NULL, "tool_calls", arr(call)))));
            JSONObject second = obj("choices", arr(obj("message", obj("role", "assistant", "content", "Pauza odeslána."))));
            server.enqueue(new MockResponse().setBody(first.toString()));
            server.enqueue(new MockResponse().setBody(second.toString()));
            var setup = GroqClient.setup("", 0);
            var called = new AtomicInteger();
            try (var client = new GroqClient(server.url("/"), "synthetic-key", new GroqClient.Options(0, 0), new OkHttpClient())) {
                var result = GroqTurn.run("Pozastav to", List.of(), setup, m -> client.chat(m, setup), (name, args) -> {
                    assertEquals("ovladat_kodi", name);
                    assertEquals("pauza", args.optString("akce"));
                    called.incrementAndGet(); return obj("ok", true, "stav", "Povel přijat");
                }, () -> true, usage -> {}, () -> {});
                assertEquals(1, called.get());
                assertEquals("Pauza odeslána.", result.answer());
                assertEquals(4, result.history().length());
                JSONObject sent1 = new JSONObject(server.takeRequest().getBody().readUtf8());
                assertEquals(2, sent1.getJSONArray("messages").length());
                JSONObject sent2 = new JSONObject(server.takeRequest().getBody().readUtf8());
                JSONArray messages = sent2.getJSONArray("messages");
                assertEquals("tool", messages.getJSONObject(3).getString("role"));
                assertEquals("call_1", messages.getJSONObject(3).getString("tool_call_id"));
                assertTrue(new JSONObject(messages.getJSONObject(3).getString("content")).getBoolean("ok"));
            }
        }
    }

    @Test public void warnsWhenRateLimitFollowsAnExecutedKodiAction() throws Exception {
        var setup = GroqClient.setup("", 0);
        var requests = new AtomicInteger();
        var actions = new AtomicInteger();
        JSONObject call = obj("id", "call_1", "type", "function", "function", obj("name", "ovladat_kodi", "arguments", "{}"));
        try {
            GroqTurn.run("Pozastav", List.of(), setup, messages -> {
                if (requests.getAndIncrement() == 0)
                    return obj("choices", arr(obj("message", obj("role", "assistant", "tool_calls", arr(call)))));
                throw new GroqClient.Failure(429, "", false, "openai/gpt-oss-120b", 40);
            }, (name, args) -> { actions.incrementAndGet(); return obj("ok", true); },
                    () -> true, usage -> {}, () -> {});
            fail();
        } catch (GroqTurn.AfterActionFailure expected) {
            assertEquals(1, actions.get());
            assertTrue(expected.getMessage().contains("40 sekund"));
        }
    }

    @Test public void rejectsTruncatedToolCallBeforeExecutingIt() throws Exception {
        var setup = GroqClient.setup("", 0);
        var actions = new AtomicInteger();
        JSONObject call = obj("id", "call_1", "type", "function", "function", obj("name", "ovladat_kodi", "arguments", "{}"));
        JSONObject incomplete = obj("choices", arr(obj("finish_reason", "length", "message", obj("tool_calls", arr(call)))));
        try {
            GroqTurn.run("Pozastav", List.of(), setup, messages -> incomplete,
                    (name, args) -> { actions.incrementAndGet(); return obj(); }, () -> true, usage -> {}, () -> {});
            fail();
        } catch (GroqTurn.OutputLimit expected) {
            assertFalse(expected.afterAction);
            assertEquals(0, actions.get());
        }
    }

    @Test public void rejectsUnrecognizedAndDuplicateCallsBeforeExecutingAnyOfTheBatch() throws Exception {
        var setup = GroqClient.setup("", 0);
        var counter = new AtomicInteger();
        JSONObject good = obj("id", "call_1", "type", "function", "function", obj("name", "ovladat_kodi", "arguments", "{}"));
        JSONObject bad = obj("id", "call_1", "type", "function", "function", obj("name", "spust_shell", "arguments", "{}"));
        JSONObject response = obj("choices", arr(obj("message", obj("role", "assistant", "tool_calls", arr(good, bad)))));
        try {
            GroqTurn.run("Ahoj", List.of(), setup, messages -> response, (name, args) -> { counter.incrementAndGet(); return obj(); },
                    () -> true, usage -> {}, () -> {});
            fail();
        } catch (JSONException expected) { assertEquals(0, counter.get()); }
    }
}
