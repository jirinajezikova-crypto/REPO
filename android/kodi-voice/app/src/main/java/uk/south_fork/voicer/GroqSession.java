package uk.south_fork.voicer;

import static uk.south_fork.voicer.Json.obj;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONArray;

/** Turn-based Groq conversation: Whisper, function calls, and Android speech output. */
final class GroqSession implements AutoCloseable {
    private final Context context;
    private final MediaTools media;
    private final LiveSession.View view;
    private final boolean microphone, preview;
    private final int responseLength;
    private final GroqClient client;
    private final GrokProtocol.Setup setup;
    private final VoiceAudio audio;
    private final SpeechSegments segments = new SpeechSegments();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicBoolean busy = new AtomicBoolean();
    private final List<JSONArray> history = new ArrayList<>();
    private volatile boolean active = true, ready, speechReady;
    private volatile long quotaUntil;
    private TextToSpeech tts;

    GroqSession(Context context, MediaTools media, LiveSession.View view, boolean microphone, boolean preview,
                String key, String style, int length, GroqClient.Options options) {
        this.context = context.getApplicationContext(); this.media = media; this.view = view;
        this.microphone = microphone; this.preview = preview;
        this.responseLength = length;
        client = new GroqClient(key, options);
        client.onRetry(seconds -> {
            if (active) {
                view.activity();
                view.working("Groq hlásí limit. Čekám " + seconds + " s a zkusím požadavek znovu…");
            }
        });
        setup = GroqClient.setup(style, length);
        audio = new VoiceAudio(this::samples, this::fail, 0);
    }

    void start() {
        main.post(() -> {
            if (!active) return;
            try {
                tts = new TextToSpeech(context, status -> main.post(() -> speechInitialized(status)));
            } catch (RuntimeException e) { speechInitialized(TextToSpeech.ERROR); }
        });
    }

    private void speechInitialized(int status) {
        if (!active) return;
        if (status == TextToSpeech.SUCCESS && tts != null) {
            int supported = tts.setLanguage(Locale.forLanguageTag("cs-CZ"));
            speechReady = supported != TextToSpeech.LANG_MISSING_DATA && supported != TextToSpeech.LANG_NOT_SUPPORTED;
            if (speechReady) tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String id) {}
                @Override public void onDone(String id) { speechFinished(); }
                @Override public void onError(String id) { speechFailed(); }
            });
        }
        if (!speechReady && (microphone || preview)) {
            fail("V telefonu není dostupný český hlas Androidu. Nainstaluj ho v nastavení převodu textu na řeč.");
            return;
        }
        if (preview) {
            busy.set(true); ready = true; view.ready(false);
            speak("Ahoj, tady VOICER.");
        } else {
            audio.start(microphone, () -> {
                if (active) { ready = true; view.ready(microphone); }
            });
        }
    }

    boolean sendText(String text) {
        if (active && ready && SystemClock.elapsedRealtime() < quotaUntil) {
            long seconds = (quotaUntil - SystemClock.elapsedRealtime() + 999) / 1000;
            view.working("Groq má stále limit. Zkus to znovu za " + Math.max(1, seconds) + " s.");
            return false;
        }
        if (!active || !ready || text.isBlank() || !busy.compareAndSet(false, true)) return false;
        worker.execute(() -> conversation(text));
        return true;
    }

    private void samples(byte[] pcm, int length) {
        if (!active || !ready || busy.get() || SystemClock.elapsedRealtime() < quotaUntil) { segments.reset(); return; }
        byte[] utterance = segments.accept(pcm, length);
        if (utterance != null && busy.compareAndSet(false, true)) {
            view.activity(); view.working("Přepisuji řeč přes Groq…");
            worker.execute(() -> {
                try {
                    String text = client.transcribe(utterance);
                    if (!active) return;
                    if (text.isBlank()) { busy.set(false); view.working("Nerozpoznal jsem řeč. Zkus to znovu."); return; }
                    if (text.length() > 2000) text = text.substring(0, 2000);
                    view.transcript("Ty", text); conversation(text);
                } catch (GroqClient.Failure e) { providerFailure(e); }
                catch (Exception e) { fail(GroqClient.error(0)); }
            });
        }
    }

    private void conversation(String text) {
        try {
            view.activity(); view.working("Groq přemýšlí…");
            GroqTurn.Result result = GroqTurn.run(text, history, setup, messages -> client.chat(messages, setup, responseLength),
                    (name, params) -> media.execute(name, params), () -> active, usage -> {
                        String report = ApiStatus.usage(obj("promptTokenCount", usage.opt("prompt_tokens"),
                                "responseTokenCount", usage.opt("completion_tokens"), "totalTokenCount", usage.opt("total_tokens")));
                        if (!report.isEmpty()) view.usage(report);
                    }, () -> view.working("Komunikuji s Kodi…"));
            if (!active || result == null) return;
            history.add(result.history());
            while (history.size() > 5) history.remove(0);
            view.transcript("Groq", result.answer()); view.activity();
            if (speechReady) speak(result.answer());
            else { busy.set(false); view.working("Připraveno pro text."); }
        } catch (GroqTurn.OutputLimit e) {
            if (e.afterAction) fail("Kodi mohlo povel provést, ale odpověď Groqu byla příliš dlouhá. Ověř stav Kodi.");
            else {
                busy.set(false);
                view.working("Odpověď Groqu byla příliš dlouhá. V Nastavení zvol podrobnou délku odpovědi.");
            }
        } catch (GroqTurn.AfterActionFailure e) {
            fail("Kodi mohlo povel provést, ale Groq nedokončil odpověď. Ověř stav Kodi. " + e.getMessage());
        } catch (GroqClient.Failure e) { providerFailure(e); }
        catch (Exception e) { fail("Groq nedokončil odpověď. Zkontroluj připojení a model."); }
    }

    private void providerFailure(GroqClient.Failure error) {
        if (!active) return;
        if (error.code == 429) {
            quotaUntil = SystemClock.elapsedRealtime() + 1000L * (error.retryAfter > 0 ? error.retryAfter : 5);
            busy.set(false);
            view.activity();
            view.working(error.getMessage());
        } else fail(error.getMessage());
    }

    private void speak(String text) {
        main.post(() -> {
            if (!active) return;
            if (tts == null || tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "voicer-groq") == TextToSpeech.ERROR)
                speechFailed();
        });
    }
    private void speechFailed() {
        if (!active) return;
        if (preview || microphone) fail("Český hlas Androidu se nepodařilo přehrát.");
        else { busy.set(false); view.working("Odpověď je v textu; český hlas Androidu selhal."); }
    }
    private void speechFinished() {
        if (!active) return;
        if (preview) { fail("Ukázka hlasu dokončena."); return; }
        busy.set(false); view.activity(); view.working(microphone ? "Poslouchám…" : "Připraveno pro text.");
    }
    private void fail(String message) { if (active) { close(); view.ended(message); } }
    boolean awaitMicrophoneRelease(long timeoutMillis) { return audio.awaitMicrophoneRelease(timeoutMillis); }
    @Override public synchronized void close() {
        if (!active) return;
        active = false; ready = false; client.close(); audio.close(); worker.shutdownNow();
        main.post(() -> { if (tts != null) { tts.stop(); tts.shutdown(); tts = null; } });
    }
}
