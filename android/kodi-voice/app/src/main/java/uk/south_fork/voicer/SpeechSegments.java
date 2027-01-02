package uk.south_fork.voicer;

import java.io.ByteArrayOutputStream;

/** Bounded PCM utterances; called on the microphone thread only. */
final class SpeechSegments {
    private final ByteArrayOutputStream audio = new ByteArrayOutputStream();
    private int silenceBytes;
    private int voicedBytes;

    byte[] accept(byte[] pcm, int length) {
        long sum = 0;
        int samples = length / 2;
        for (int i = 0; i + 1 < length; i += 2) {
            int v = (short) ((pcm[i] & 255) | (pcm[i + 1] << 8));
            sum += (long) v * v;
        }
        boolean voice = samples > 0 && sum / samples > 350L * 350L;
        if (voice) { voicedBytes += length; silenceBytes = 0; }
        else if (audio.size() > 0) silenceBytes += length;
        if (voice || audio.size() > 0) audio.write(pcm, 0, length);
        if (audio.size() >= 16000 * 2 * 15 || silenceBytes >= 16000 * 2) {
            byte[] result = voicedBytes >= 16000 * 2 / 4 ? audio.toByteArray() : null;
            reset();
            return result;
        }
        return null;
    }

    void reset() { audio.reset(); silenceBytes = 0; voicedBytes = 0; }
}
