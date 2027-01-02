package uk.south_fork.voicer;

import static org.junit.Assert.*;
import static uk.south_fork.voicer.Json.*;

import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import okhttp3.OkHttpClient;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import org.json.JSONObject;
import org.junit.Test;

public class GroqClientTest {
    @Test public void sendsWhisperAudioThenGroqChatWithExistingKodiTools() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(new MockResponse().setBody("{\"text\":\"Pozastav to\"}"));
            server.enqueue(new MockResponse().setBody("{\"choices\":[{\"message\":{\"role\":\"assistant\",\"content\":\"Rozumím.\"}}]}"));
            var options = new GroqClient.Options(0, 0);
            try (var client = new GroqClient(server.url("/openai/v1/"), "synthetic-key", options,
                    new OkHttpClient.Builder().callTimeout(4, TimeUnit.SECONDS).build())) {
                assertEquals("Pozastav to", client.transcribe(new byte[]{1, 2, 3, 4}));
                var request = server.takeRequest();
                assertEquals("/openai/v1/audio/transcriptions", request.getPath());
                assertEquals("Bearer synthetic-key", request.getHeader("Authorization"));
                byte[] bytes = request.getBody().readByteArray();
                String body = new String(bytes, StandardCharsets.ISO_8859_1);
                assertTrue(body.contains("whisper-large-v3"));
                assertTrue(body.contains("name=\"language\""));
                assertTrue(body.contains("RIFF"));
                var setup = GroqClient.setup("Odpovídej stručně", 0);
                var answer = client.chat(arr(obj("role", "user", "content", "Pozastav to")), setup);
                assertEquals("Rozumím.", answer.getJSONArray("choices").getJSONObject(0).getJSONObject("message").getString("content"));
                request = server.takeRequest();
                assertEquals("/openai/v1/chat/completions", request.getPath());
                var payload = new JSONObject(request.getBody().readUtf8());
                assertEquals("openai/gpt-oss-120b", payload.getString("model"));
                assertFalse(payload.has("parallel_tool_calls"));
                assertEquals("low", payload.getString("reasoning_effort"));
                assertTrue(payload.getJSONArray("tools").toString().contains("ovladat_kodi"));
                assertEquals("function", payload.getJSONArray("tools").getJSONObject(0).getString("type"));
                assertEquals("object", payload.getJSONArray("tools").getJSONObject(0).getJSONObject("function")
                        .getJSONObject("parameters").getString("type"));
            }
        }
    }

    @Test public void respectsQuotaAndCancelsClosedSession() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(new MockResponse().setResponseCode(429));
            var client = new GroqClient(server.url("/"), "synthetic-key", new GroqClient.Options(-1, -1), new OkHttpClient());
            try { client.transcribe(new byte[16]); fail(); }
            catch (GroqClient.Failure e) { assertEquals(429, e.code); assertTrue(GroqClient.error(e.code).contains("limit")); }
            client.close();
            try { client.transcribe(new byte[16]); fail(); }
            catch (java.io.IOException expected) { assertFalse(expected.getMessage().contains("synthetic-key")); }
            assertEquals(1, server.getRequestCount());
        }
    }

    @Test public void distinguishesRetiredChatModelFromBadWhisperRequest() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(new MockResponse().setResponseCode(400)
                    .setBody(obj("error", obj("code", "model_decommissioned", "message", "private detail")).toString()));
            server.enqueue(new MockResponse().setResponseCode(400).setBody("not JSON"));
            try (var client = new GroqClient(server.url("/"), "synthetic-key",
                    new GroqClient.Options(1, 0), new OkHttpClient())) {
                try { client.chat(arr(), GroqClient.setup("", 0)); fail(); }
                catch (GroqClient.Failure e) {
                    assertTrue(e.getMessage().contains("rozhovor (openai/gpt-oss-20b, HTTP 400)"));
                    assertTrue(e.getMessage().contains("Model v projektu není dostupný"));
                    assertFalse(e.getMessage().contains("private detail"));
                }
                try { client.transcribe(new byte[16]); fail(); }
                catch (GroqClient.Failure e) {
                    assertTrue(e.getMessage().contains("přepis (whisper-large-v3, HTTP 400)"));
                    assertTrue(e.getMessage().contains("Služba odmítla požadavek"));
                }
            }
        }
    }

    @Test public void retriesOnlyOnceWhenGroqProvidesAShortWait() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(new MockResponse().setResponseCode(429).addHeader("Retry-After", "0"));
            server.enqueue(new MockResponse().setBody("{\"text\":\"Ahoj\"}"));
            server.enqueue(new MockResponse().setResponseCode(429).addHeader("Retry-After", "120"));
            try (var client = new GroqClient(server.url("/"), "synthetic-key", new GroqClient.Options(0, 0), new OkHttpClient())) {
                var retries = new java.util.concurrent.atomic.AtomicInteger();
                client.onRetry(seconds -> retries.incrementAndGet());
                assertEquals("Ahoj", client.transcribe(new byte[16]));
                assertEquals(1, retries.get());
                try { client.transcribe(new byte[16]); fail(); }
                catch (GroqClient.Failure e) { assertTrue(e.getMessage().contains("120 sekund")); }
                assertEquals(3, server.getRequestCount());
            }
        }
        assertEquals(-1, GroqClient.retryAfter("-1"));
        assertEquals(-1, GroqClient.retryAfter("1234567"));
        assertEquals(-1, GroqClient.retryAfter("garbage"));
    }

    @Test public void requestedAnswerLengthSetsGroqOutputBudget() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            for (int i = 0; i < 3; i++) server.enqueue(new MockResponse().setBody("{}"));
            try (var client = new GroqClient(server.url("/"), "synthetic-key", new GroqClient.Options(0, 0), new OkHttpClient())) {
                for (int length : new int[]{0, 1, 2}) client.chat(arr(), GroqClient.setup("", length), length);
                assertEquals(768, new JSONObject(server.takeRequest().getBody().readUtf8()).getInt("max_completion_tokens"));
                assertEquals(512, new JSONObject(server.takeRequest().getBody().readUtf8()).getInt("max_completion_tokens"));
                assertEquals(1024, new JSONObject(server.takeRequest().getBody().readUtf8()).getInt("max_completion_tokens"));
            }
        }
    }

    @Test public void closingInterruptsQuotaWaitWithoutAnotherRequest() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(new MockResponse().setResponseCode(429).addHeader("Retry-After", "20"));
            var client = new GroqClient(server.url("/"), "synthetic-key", new GroqClient.Options(0, 0), new OkHttpClient());
            var waiting = new java.util.concurrent.CountDownLatch(1);
            var executor = java.util.concurrent.Executors.newSingleThreadExecutor();
            client.onRetry(seconds -> waiting.countDown());
            try {
                var future = executor.submit(() -> { try { client.transcribe(new byte[16]); return false; }
                    catch (Exception expected) { return true; } });
                assertTrue(waiting.await(3, TimeUnit.SECONDS));
                client.close();
                assertTrue(future.get(3, TimeUnit.SECONDS));
                assertEquals(1, server.getRequestCount());
            } finally { client.close(); executor.shutdownNow(); }
        }
    }

    @Test public void constructsSixteenKhzMonoWav() {
        byte[] wav = GroqClient.wav(new byte[]{1,2,3,4});
        assertEquals(48, wav.length);
        assertEquals("RIFF", new String(wav, 0, 4, StandardCharsets.US_ASCII));
        assertEquals(40, wav[4]);
        assertEquals(4, wav[40]);
        assertEquals(1, wav[22]);
        assertEquals(0x80, wav[24] & 255);
        assertEquals(0x3e, wav[25]);
    }
}
