package uk.south_fork.voicer;

import android.annotation.SuppressLint;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.media.audiofx.AcousticEchoCanceler;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BiConsumer;
import java.util.function.Consumer;

final class VoiceAudio implements AutoCloseable {
    private record Output(byte[] pcm, int turn, Runnable played) {}

    private final ArrayBlockingQueue<Output> output = new ArrayBlockingQueue<>(96);
    private final AtomicInteger turn = new AtomicInteger();
    private final Thread input;
    private final Thread speaker;
    private final int boost;
    private Runnable captureReady = () -> {};
    private volatile boolean running = true;

    VoiceAudio(BiConsumer<byte[], Integer> send, Consumer<String> error, int boost) {
        this.boost = boost;
        input = new Thread(() -> capture(send, error), "VOICER microphone");
        speaker = new Thread(() -> speak(error), "VOICER speaker");
    }

    void start(boolean microphone, Runnable ready) {
        captureReady = ready;
        speaker.start();
        if (microphone) input.start();
        else if (running) ready.run();
    }

    void enqueue(byte[] data) {
        if (!running) return;
        amplifyPcm(data, boost);
        if (!output.offer(new Output(data, turn.get(), null))) {
            clear();
            output.offer(new Output(data, turn.get(), null));
        }
    }

    boolean finishAfterPlayback(Runnable played) {
        return running && output.offer(new Output(null, turn.get(), played));
    }

    static void amplifyPcm(byte[] data, int boost) {
        if (boost <= 0) return;
        for (int i = 0; i + 1 < data.length; i += 2) {
            int sample = (short) ((data[i] & 255) | (data[i + 1] << 8));
            int scaled = sample * (100 + boost) / 100;
            scaled = Math.max(Short.MIN_VALUE, Math.min(Short.MAX_VALUE, scaled));
            data[i] = (byte) scaled;
            data[i + 1] = (byte) (scaled >> 8);
        }
    }

    void clear() {
        turn.incrementAndGet();
        output.clear();
    }

    @SuppressLint("MissingPermission") // The activity requests permission before starting the session.
    private void capture(BiConsumer<byte[], Integer> send, Consumer<String> error) {
        AudioRecord record = null;
        AcousticEchoCanceler echo = null;
        try {
            int min = AudioRecord.getMinBufferSize(16000, AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT);
            if (min <= 0) throw new IllegalStateException();
            record = new AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                    16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT,
                    Math.max(min, 3200));
            if (record.getState() != AudioRecord.STATE_INITIALIZED) throw new IllegalStateException();
            if (AcousticEchoCanceler.isAvailable()) {
                try {
                    echo = AcousticEchoCanceler.create(record.getAudioSessionId());
                    if (echo != null) echo.setEnabled(true);
                } catch (RuntimeException ignored) { /* Optional device effect */ }
            }
            if (!running) return;
            record.startRecording();
            if (record.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING)
                throw new IllegalStateException();
            if (running) captureReady.run();
            byte[] buffer = new byte[1280];
            while (running) {
                int length = record.read(buffer, 0, buffer.length);
                if (length < 0) throw new IllegalStateException();
                if (running && length > 0) send.accept(buffer, length);
            }
        } catch (RuntimeException e) {
            if (running) error.accept("Mikrofon se nepodařilo spustit nebo číst.");
        } finally {
            if (echo != null) echo.release();
            if (record != null) {
                if (record.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) record.stop();
                record.release();
            }
        }
    }

    private void speak(Consumer<String> error) {
        AudioTrack track = null;
        try {
            int min = AudioTrack.getMinBufferSize(24000, AudioFormat.CHANNEL_OUT_MONO,
                    AudioFormat.ENCODING_PCM_16BIT);
            if (min <= 0) throw new IllegalStateException();
            track = new AudioTrack.Builder().setAudioAttributes(new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                    .setAudioFormat(new AudioFormat.Builder().setSampleRate(24000)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
                    .setBufferSizeInBytes(Math.max(min, 4800))
                    .setTransferMode(AudioTrack.MODE_STREAM).build();
            if (track.getState() != AudioTrack.STATE_INITIALIZED) throw new IllegalStateException();
            track.play();
            int playingTurn = 0;
            long bytesWritten = 0;
            while (running) {
                Output chunk = output.poll(30, TimeUnit.MILLISECONDS);
                int currentTurn = turn.get();
                if (currentTurn != playingTurn) {
                    track.pause();
                    track.flush();
                    track.play();
                    playingTurn = currentTurn;
                    bytesWritten = 0;
                }
                if (chunk == null || chunk.turn != playingTurn) continue;
                if (chunk.played != null) {
                    long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30);
                    while (running && playingTurn == turn.get()
                            && Integer.toUnsignedLong(track.getPlaybackHeadPosition()) < bytesWritten / 2) {
                        if (System.nanoTime() > deadline)
                            throw new IllegalStateException("Přehrávání se nedokončilo.");
                        Thread.sleep(20);
                    }
                    if (running && playingTurn == turn.get()) chunk.played.run();
                    continue;
                }
                for (int pos = 0; pos < chunk.pcm.length && running && playingTurn == turn.get();) {
                    int written = track.write(chunk.pcm, pos, chunk.pcm.length - pos,
                            AudioTrack.WRITE_NON_BLOCKING);
                    if (written < 0) throw new IllegalStateException();
                    if (written == 0) Thread.sleep(10);
                    pos += written;
                    bytesWritten += written;
                }
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (RuntimeException e) {
            if (running) error.accept("Zvuk odpovědi se nepodařilo přehrát.");
        } finally {
            if (track != null) track.release();
        }
    }

    boolean awaitMicrophoneRelease(long timeoutMillis) {
        return CaptureWait.await(input, timeoutMillis);
    }

    @Override public void close() {
        running = false;
        output.clear();
        speaker.interrupt();
    }
}
