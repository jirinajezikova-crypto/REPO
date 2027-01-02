package uk.south_fork.voicer;

import static org.junit.Assert.*;
import org.junit.Test;

public class SpeechSegmentsTest {
    @Test public void emitsOnlyAfterVoiceAndSilenceAndCanReset() {
        var detector = new SpeechSegments();
        byte[] silence = new byte[1280], voice = new byte[1280];
        for (int i = 0; i < voice.length; i += 2) { voice[i] = (byte) 0xe8; voice[i + 1] = 3; }
        for (int i = 0; i < 40; i++) assertNull(detector.accept(silence, silence.length));
        for (int i = 0; i < 8; i++) assertNull(detector.accept(voice, voice.length));
        for (int i = 0; i < 24; i++) assertNull(detector.accept(silence, silence.length));
        assertNotNull(detector.accept(silence, silence.length));
        for (int i = 0; i < 8; i++) detector.accept(voice, voice.length);
        detector.reset();
        for (int i = 0; i < 25; i++) assertNull(detector.accept(silence, silence.length));
    }
}
