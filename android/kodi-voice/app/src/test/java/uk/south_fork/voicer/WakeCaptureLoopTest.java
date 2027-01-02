package uk.south_fork.voicer;

import static org.junit.Assert.*;

import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.Test;

public class WakeCaptureLoopTest {
    @Test public void passesOnlyCapturedSamplesAndStopsAtFirstDetection() {
        AtomicInteger reads = new AtomicInteger();
        AtomicInteger inferences = new AtomicInteger();
        boolean detected = WakeCaptureLoop.run(buffer -> {
            int n = reads.incrementAndGet();
            if (n == 1) return 0;
            buffer[0] = 123;
            return 1;
        }, samples -> {
            inferences.incrementAndGet();
            assertArrayEquals(new short[]{123}, samples);
            return true;
        }, () -> true);
        assertTrue(detected);
        assertEquals(2, reads.get());
        assertEquals(1, inferences.get());
    }

    @Test public void stoppingDuringReadDiscardsAudioAndCannotWake() {
        AtomicBoolean running = new AtomicBoolean(true);
        assertFalse(WakeCaptureLoop.run(buffer -> {
            running.set(false);
            return 160;
        }, samples -> {
            fail("Detector ran after the listener was stopped");
            return true;
        }, running::get));
    }

    @Test public void negativeReadIsAnErrorUnlessStopped() {
        assertThrows(IllegalStateException.class,
                () -> WakeCaptureLoop.run(buffer -> -3, samples -> false, () -> true));
        AtomicBoolean running = new AtomicBoolean(true);
        assertFalse(WakeCaptureLoop.run(buffer -> {
            running.set(false);
            return -3;
        }, samples -> false, running::get));
    }
}
