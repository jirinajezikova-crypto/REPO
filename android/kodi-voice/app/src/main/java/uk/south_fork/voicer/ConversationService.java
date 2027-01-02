package uk.south_fork.voicer;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Binder;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

public final class ConversationService extends Service {
    private static final String CHANNEL = "voicer_conversation";
    private static final String STOP = "uk.south_fork.voicer.STOP";
    private static final int NOTIFICATION = 301;
    private final Handler main = new Handler(Looper.getMainLooper());
    private LiveSession session;
    private int generation;
    private boolean ready;
    private boolean microphone;
    private boolean background;
    private boolean preview;
    private String message = "Připraveno";
    private String transcript = "";
    private Runnable listener;
    private final Connection connection = new Connection();

    record State(boolean active, boolean ready, boolean microphone, boolean preview, String message, String transcript) {}

    final class Connection extends Binder {
        ConversationService service() { return ConversationService.this; }
    }

    @Override public IBinder onBind(Intent intent) { return connection; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && STOP.equals(intent.getAction())) end("Rozhovor ukončen.");
        return START_NOT_STICKY;
    }

    State state() {
        return new State(session != null, ready, microphone, preview, message, transcript);
    }

    void listen(Runnable callback) {
        listener = callback;
        publish();
    }

    void unlisten(Runnable callback) {
        if (listener == callback) listener = null;
    }

    void begin(MediaTools media, String key, boolean mic, boolean web, String voice, String prompt,
               int boost, int thinking, int responseLength, boolean keepBackground) {
        startSession(media, key, mic, web, voice, prompt, boost, thinking, responseLength, keepBackground, false);
    }

    void preview(String key, String voice, String prompt, int boost, int thinking, int responseLength) {
        startSession(null, key, false, false, voice, prompt, boost, thinking, responseLength, false, true);
    }

    private void startSession(MediaTools media, String key, boolean mic, boolean web, String voice, String prompt,
                              int boost, int thinking, int responseLength, boolean keepBackground, boolean previewOnly) {
        if (session != null) return;
        preview = previewOnly;
        microphone = mic;
        background = mic && keepBackground;
        if (background) {
            try {
                startService(new Intent(this, ConversationService.class));
                startForeground(NOTIFICATION, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            } catch (RuntimeException e) {
                end("Rozhovor na pozadí se nepodařilo spustit. Zkus vypnout režim na pozadí.");
                return;
            }
        }
        ready = false;
        if (!previewOnly) transcript = "";
        message = previewOnly ? "Připravuji ukázku hlasu…" : "Připojuji se ke Gemini…";
        int current = ++generation;
        session = new LiveSession(media, new LiveSession.View() {
            @Override public void ready(boolean withMic) {
                update(current, () -> {
                    ready = true;
                    message = previewOnly ? "Přehrávám ukázku hlasu…"
                            : withMic ? "Poslouchám…" : "Připraveno pro text.";
                });
            }
            @Override public void transcript(String role, String text) {
                if (!previewOnly) update(current, () -> addTranscript(role, text));
            }
            @Override public void working(String text) {
                update(current, () -> message = text);
            }
            @Override public void ended(String text) {
                update(current, () -> end(text));
            }
        }, mic, web, voice, prompt, boost, thinking, responseLength, previewOnly);
        publish();
        session.start(key);
        main.postDelayed(() -> {
            if (current == generation && session != null && !ready)
                end("Gemini neodpovědělo včas. Zkontroluj síť, klíč a kvótu.");
        }, 20_000);
        if (previewOnly) main.postDelayed(() -> {
            if (current == generation && session != null)
                end("Ukázka hlasu trvala příliš dlouho. Zkus to znovu.");
        }, 90_000);
    }

    boolean sendText(String text) {
        if (preview || session == null || !session.sendText(text)) return false;
        addTranscript("Ty", text);
        publish();
        return true;
    }

    void activityHidden() {
        if (session != null && !background) end("Rozhovor ukončen.");
    }

    void end(String reason) {
        ++generation;
        LiveSession old = session;
        session = null;
        if (old != null) old.close();
        ready = false;
        microphone = false;
        preview = false;
        message = reason;
        if (background) {
            background = false;
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
        }
        publish();
    }

    @Override public void onTaskRemoved(Intent intent) {
        end("Rozhovor ukončen.");
        super.onTaskRemoved(intent);
    }

    @Override public void onDestroy() {
        listener = null;
        end("Rozhovor ukončen.");
        main.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    private Notification notification() {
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
                .setContentText("Hlasový rozhovor je aktivní")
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
