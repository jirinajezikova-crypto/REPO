package uk.south_fork.voicer;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioManager;
import android.media.ToneGenerator;
import android.os.Binder;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;

public final class ConversationService extends Service {
    private static final String CHANNEL = "voicer_conversation";
    private static final String STOP = "uk.south_fork.voicer.STOP";
    private static final int NOTIFICATION = 301;
    private static final int WAKE_ERROR_NOTIFICATION = 302;
    private final Handler main = new Handler(Looper.getMainLooper());
    private LiveSession session;
    private WakeListener wakeListener;
    private PowerManager.WakeLock wakeLock;
    private boolean wakeStopping;
    private boolean wakingConversation;
    private boolean wakeOrigin;
    private boolean rearming;
    private WakeRequest rearmRequest;
    private String wakeStopReason;
    private WakeRequest wakeRequest;

    private record WakeRequest(MediaTools media, String key, boolean web, String voice, String prompt,
                               int boost, int thinking, int responseLength, boolean idleTimeout, int model, boolean repeatWake, VoiceProvider provider, GrokProtocol.Options grokOptions, GroqClient.Options groqOptions) {}
    private volatile int generation;
    private volatile long lastActivity;
    private boolean ready;
    private boolean microphone;
    private boolean background;
    private boolean preview;
    private String message = "Připraveno";
    private String transcript = "";
    private String usage = "";
    private Runnable listener;
    private final Connection connection = new Connection();

    record State(boolean active, boolean ready, boolean microphone, boolean preview, boolean waitingForWake,
                 String message, String transcript, String usage) {}

    final class Connection extends Binder {
        ConversationService service() { return ConversationService.this; }
    }

    @Override public IBinder onBind(Intent intent) { return connection; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && STOP.equals(intent.getAction())) end("Rozhovor ukončen.");
        return START_NOT_STICKY;
    }

    State state() {
        return new State(session != null || wakeListener != null || rearming, ready, microphone, preview,
                wakeListener != null || rearming, message, transcript, usage);
    }

    void listen(Runnable callback) {
        listener = callback;
        publish();
    }

    void unlisten(Runnable callback) {
        if (listener == callback) listener = null;
    }

    void begin(MediaTools media, String key, boolean mic, boolean web, String voice, String prompt,
               int boost, int thinking, int responseLength, boolean keepBackground, boolean idleTimeout, int model, VoiceProvider provider, GrokProtocol.Options grokOptions, GroqClient.Options groqOptions) {
        if (state().active()) return;
        wakeOrigin = false;
        rearmRequest = null;
        startSession(media, key, mic, web, voice, prompt, boost, thinking, responseLength, keepBackground, false, idleTimeout, model, provider, grokOptions, groqOptions);
    }

    void preview(String key, String voice, String prompt, int boost, int thinking, int responseLength, int model, VoiceProvider provider, GrokProtocol.Options grokOptions, GroqClient.Options groqOptions) {
        startSession(null, key, false, false, voice, prompt, boost, thinking, responseLength, false, true, false, model, provider, grokOptions, groqOptions);
    }

    void waitForWake(MediaTools media, String key, boolean web, String voice, String prompt,
                     int boost, int thinking, int responseLength, boolean idleTimeout, int model, boolean repeatWake, VoiceProvider provider, GrokProtocol.Options grokOptions, GroqClient.Options groqOptions) {
        startWake(new WakeRequest(media, key, web, voice, prompt, boost, thinking, responseLength,
                idleTimeout, model, repeatWake, provider, grokOptions, groqOptions), false);
    }

    @SuppressLint("WakelockTimeout")
    // User explicitly starts wake mode. The lock is released when the mode ends.
    private void startWake(WakeRequest request, boolean preserveTranscript) {
        if (session != null || wakeListener != null || rearming) return;
        boolean alreadyForeground = background && wakeLock != null;
        background = true;
        try {
            if (!alreadyForeground) {
                startService(new Intent(this, ConversationService.class));
                startForeground(NOTIFICATION, notification(true), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
                PowerManager power = getSystemService(PowerManager.class);
                wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "voicer:wakeword");
                wakeLock.acquire();
            } else {
                getSystemService(NotificationManager.class).notify(NOTIFICATION, notification(true));
            }
            getSystemService(NotificationManager.class).cancel(WAKE_ERROR_NOTIFICATION);
        } catch (RuntimeException e) {
            boolean notify = preserveTranscript && listener == null;
            String reason = "Čekání na oslovení se nepodařilo spustit. Zkontroluj oprávnění.";
            end(reason);
            if (notify) wakeEndedNotification(reason);
            return;
        }
        wakeOrigin = true;
        wakeRequest = request;
        wakeStopping = false;
        preview = false;
        ready = false;
        microphone = false;
        if (!preserveTranscript) { transcript = ""; usage = ""; }
        message = "Čekám na „Hey Jarvis“…";
        int run = ++generation;
        wakeListener = new WakeListener(this, (detected, error) -> main.post(() -> wakeFinished(run, detected, error)));
        wakeListener.start();
        publish();
    }

    private void wakeFinished(int run, boolean detected, String error) {
        if (wakeListener == null) return;
        wakeListener = null; // The recorder has been released before this callback.
        WakeRequest request = wakeRequest;
        wakeRequest = null;
        if (run == generation && detected && !wakeStopping && request != null) {
            wakingConversation = true;
            rearmRequest = request.repeatWake() ? request : null;
            startSession(request.media(), request.key(), true, request.web(), request.voice(), request.prompt(),
                    request.boost(), request.thinking(), request.responseLength(), true, false, request.idleTimeout() || request.repeatWake(), request.model(), request.provider(), request.grokOptions(), request.groqOptions());
        } else {
            String reason = wakeStopping ? wakeStopReason : error.isEmpty() ? "Čekání na oslovení ukončeno." : error;
            boolean notify = !wakeStopping && wakeOrigin && listener == null;
            wakeStopping = false;
            end(reason);
            if (notify) wakeEndedNotification(reason);
        }
    }

    private void startSession(MediaTools media, String key, boolean mic, boolean web, String voice, String prompt,
                              int boost, int thinking, int responseLength, boolean keepBackground, boolean previewOnly, boolean idleTimeout, int model, VoiceProvider provider, GrokProtocol.Options grokOptions, GroqClient.Options groqOptions) {
        if (session != null || wakeListener != null || rearming) return;
        boolean foregroundAlreadyRunning = background && wakeLock != null;
        preview = previewOnly;
        microphone = mic;
        background = mic && keepBackground;
        if (background) {
            try {
                if (!foregroundAlreadyRunning) {
                    startService(new Intent(this, ConversationService.class));
                    startForeground(NOTIFICATION, notification(false), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
                } else {
                    getSystemService(NotificationManager.class).notify(NOTIFICATION, notification(false));
                }
            } catch (RuntimeException e) {
                end("Rozhovor na pozadí se nepodařilo spustit. Zkus vypnout režim na pozadí.");
                return;
            }
        }
        ready = false;
        if (!previewOnly) transcript = "";
        usage = "";
        message = previewOnly ? "Připravuji ukázku hlasu…" : "Připojuji se · " + provider.title + "…";
        int current = ++generation;
        lastActivity = SystemClock.elapsedRealtime();
        session = new LiveSession(this, media, new LiveSession.View() {
            @Override public void ready(boolean withMic) {
                update(current, () -> {
                    lastActivity = SystemClock.elapsedRealtime();
                    ready = true;
                    message = previewOnly ? "Přehrávám ukázku hlasu…"
                            : withMic ? "Poslouchám…" : "Připraveno pro text.";
                    if (wakingConversation && withMic) {
                        wakingConversation = false;
                        readyTone();
                    }
                });
            }
            @Override public void transcript(String role, String text) {
                if (!previewOnly) update(current, () -> addTranscript(role, text));
            }
            @Override public void working(String text) {
                update(current, () -> message = text);
            }
            @Override public void activity() {
                if (current == generation) lastActivity = SystemClock.elapsedRealtime();
            }
            @Override public void usage(String report) {
                update(current, () -> {
                    if (report.equals(usage)) return;
                    usage = report;
                    UsageWidget.record(ConversationService.this, report, provider == VoiceProvider.GROK ? grokOptions.modelName() :
                            provider == VoiceProvider.GROQ ? groqOptions.chatModel() : LiveProtocol.MODELS[model]);
                });
            }
            @Override public void ended(String text) {
                update(current, () -> {
                    boolean notify = wakeOrigin && listener == null;
                    end(text);
                    if (notify) wakeEndedNotification(text);
                });
            }
        }, mic, web, voice, prompt, boost, thinking, responseLength, previewOnly, model, provider, grokOptions, groqOptions);
        publish();
        session.start(key);
        if (idleTimeout && !previewOnly) scheduleIdleCheck(current);
        main.postDelayed(() -> {
            if (current == generation && session != null && !ready) {
                boolean notify = wakeOrigin && listener == null;
                String reason = provider.title + " neodpověděl včas. Zkontroluj síť, klíč a kvótu.";
                end(reason);
                if (notify) wakeEndedNotification(reason);
            }
        }, 20_000);
        if (previewOnly) main.postDelayed(() -> {
            if (current == generation && session != null)
                end("Ukázka hlasu trvala příliš dlouho. Zkus to znovu.");
        }, 90_000);
    }

    private void scheduleIdleCheck(int current) {
        main.postDelayed(() -> {
            if (current != generation || session == null) return;
            if (ready && SystemClock.elapsedRealtime() - lastActivity >= 120_000) {
                if (rearmRequest != null) returnToWake();
                else end("Rozhovor ukončen po 2 minutách bez aktivity.");
            } else scheduleIdleCheck(current);
        }, 10_000);
    }

    private void returnToWake() {
        LiveSession old = session;
        WakeRequest request = rearmRequest;
        if (old == null || request == null) return;
        int transition = ++generation;
        session = null;
        rearmRequest = null;
        rearming = true;
        ready = false;
        microphone = false;
        message = "Uvolňuji mikrofon pro čekání na oslovení…";
        old.close();
        publish();
        new Thread(() -> {
            boolean released = old.awaitMicrophoneRelease(3_000);
            main.post(() -> {
                if (transition != generation || !rearming) return;
                rearming = false;
                if (released) startWake(request, true);
                else {
                    boolean notify = listener == null;
                    String reason = "Mikrofon se neuvolnil. Spusť čekání na oslovení znovu.";
                    end(reason);
                    if (notify) wakeEndedNotification(reason);
                }
            });
        }, "VOICER microphone handoff").start();
    }

    boolean sendText(String text) {
        if (preview || session == null || !session.sendText(text)) return false;
        lastActivity = SystemClock.elapsedRealtime();
        addTranscript("Ty", text);
        publish();
        return true;
    }

    void activityHidden() {
        if (session != null && !background) end("Rozhovor ukončen.");
    }

    void end(String reason) {
        ++generation;
        if (wakeListener != null) {
            wakeStopping = true;
            wakeStopReason = reason;
            wakeRequest = null;
            message = "Ukončuji čekání na oslovení…";
            wakeListener.stop();
            publish();
            return;
        }
        rearming = false;
        rearmRequest = null;
        wakeOrigin = false;
        LiveSession old = session;
        session = null;
        if (old != null) old.close();
        ready = false;
        microphone = false;
        preview = false;
        wakingConversation = false;
        message = reason;
        if (wakeLock != null) {
            if (wakeLock.isHeld()) wakeLock.release();
            wakeLock = null;
        }
        if (background) {
            background = false;
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
        }
        publish();
    }

    @Override public void onTaskRemoved(Intent intent) {
        // Wake mode was explicitly started and can be stopped from its notification.
        if (!wakeOrigin) end("Rozhovor ukončen.");
        super.onTaskRemoved(intent);
    }

    @Override public void onDestroy() {
        listener = null;
        if (wakeListener != null) {
            wakeListener.stop();
            wakeListener = null;
            wakeRequest = null;
        }
        end("Rozhovor ukončen.");
        main.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    private void readyTone() {
        try {
            ToneGenerator tone = new ToneGenerator(AudioManager.STREAM_MUSIC, 80);
            tone.startTone(ToneGenerator.TONE_PROP_BEEP, 120);
            new Handler(Looper.getMainLooper()).postDelayed(tone::release, 300);
        } catch (RuntimeException ignored) {
            // The conversation can still proceed if the device does not provide a tone.
        }
    }

    private void wakeEndedNotification(String reason) {
        try {
            PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP), PendingIntent.FLAG_IMMUTABLE);
            Notification notice = new Notification.Builder(this, CHANNEL)
                    .setSmallIcon(android.R.drawable.ic_dialog_alert)
                    .setContentTitle("VOICER: rozhovor skončil")
                    .setContentText(reason).setStyle(new Notification.BigTextStyle().bigText(reason))
                    .setContentIntent(open).setAutoCancel(true)
                    .setVisibility(Notification.VISIBILITY_PRIVATE).build();
            getSystemService(NotificationManager.class).notify(WAKE_ERROR_NOTIFICATION, notice);
        } catch (RuntimeException ignored) {
            // Notification permission may have been revoked while the app was in the background.
        }
    }

    private Notification notification(boolean waiting) {
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Hlasový rozhovor VOICER",
                NotificationManager.IMPORTANCE_LOW));
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP), PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop = PendingIntent.getService(this, 1,
                new Intent(this, ConversationService.class).setAction(STOP), PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setContentTitle("VOICER")
                .setContentText(waiting ? "Čekám na „Hey Jarvis“" : "Hlasový rozhovor je aktivní")
                .setContentIntent(open)
                .addAction(new Notification.Action.Builder(null, "Ukončit", stop).build())
                .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
                .setOngoing(true)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .build();
    }

    private void update(int current, Runnable action) {
        main.post(() -> {
            if (current != generation || session == null) return;
            action.run();
            publish();
        });
    }

    private void publish() {
        if (listener != null) listener.run();
    }

    private void addTranscript(String role, String value) {
        if (value.isBlank()) return;
        String combined = transcript + role + ": " + value + "\n\n";
        transcript = combined.substring(Math.max(0, combined.length() - 9000));
    }
}
