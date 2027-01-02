package uk.south_fork.voicer;

import android.annotation.SuppressLint;
import android.content.Context;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;

import java.io.InputStream;
import java.nio.ByteBuffer;
import java.util.Random;
import java.util.function.BiConsumer;

/** A single local wake-word capture. Calls its completion only after releasing the microphone. */
final class WakeListener {
    private final Context context;
    private final BiConsumer<Boolean, String> completion;
    private volatile boolean running = true;
    private volatile AudioRecord recorder;
    private Thread thread;

    WakeListener(Context context, BiConsumer<Boolean, String> completion) {
        this.context = context.getApplicationContext();
        this.completion = completion;
    }

    void start() {
        thread = new Thread(this::listen, "VOICER wake word");
        thread.start();
    }

    void stop() {
        running = false;
        AudioRecord current = recorder;
        if (current != null) {
            try { current.stop(); } catch (IllegalStateException ignored) { }
        }
    }

    @SuppressLint("MissingPermission")
    // Started only by an explicit, permission-checked foreground action.
    private void listen() {
        boolean detected = false;
        String error = "";
        AudioRecord current = null;
        try {
            byte[] data;
            try (InputStream input = context.getAssets().open("wakeword/hey_jarvis.tflite")) {
                data = input.readAllBytes();
            }
            ByteBuffer model = ByteBuffer.allocateDirect(data.length).put(data);
            model.rewind();
            try (MicroWakeWord wake = new MicroWakeWord(model)) {
                // Prime the noise reduction frontend without recording or sending audio.
                Random noise = new Random(42);
                short[] warmup = new short[160];
                for (int chunk = 0; running && chunk < 400; chunk++) {
                    for (int i = 0; i < warmup.length; i++)
                        warmup[i] = (short) Math.round(noise.nextGaussian() * 25);
                    wake.process(warmup);
                }
                int min = AudioRecord.getMinBufferSize(16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
                if (min <= 0) throw new IllegalStateException();
                current = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, 16000,
                        AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(min, 3200));
                recorder = current;
                if (!running) return;
                if (current.getState() != AudioRecord.STATE_INITIALIZED) throw new IllegalStateException();
                current.startRecording();
                if (current.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) throw new IllegalStateException();
                AudioRecord activeRecorder = current;
                detected = WakeCaptureLoop.run(
                        samples -> activeRecorder.read(samples, 0, samples.length),
                        wake::process, () -> running);
            }
        } catch (Exception | LinkageError e) {
            if (running) error = "Čekání na oslovení se nepodařilo spustit nebo číst mikrofon.";
        } finally {
            recorder = null;
            if (current != null) {
                try { if (current.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) current.stop(); }
                catch (IllegalStateException ignored) { }
                current.release();
            }
            completion.accept(detected && running, error);
        }
    }
}
