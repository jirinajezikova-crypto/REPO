package uk.south_fork.voicer;

import static org.junit.Assert.*;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.Test;

public class CaptureWaitTest {
    @Test public void waitsForTheRecorderThreadAndRejectsAStalledHandoff() throws Exception {
        CountDownLatch running = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        Thread capture = new Thread(() -> {
            running.countDown();
            try { release.await(); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        });
        capture.start();
        try {
            assertTrue(running.await(1, TimeUnit.SECONDS));
            assertFalse(CaptureWait.await(capture, 10));
        } finally {
            release.countDown();
        }
        assertTrue(CaptureWait.await(capture, 1000));
    }

    @Test public void acceptsAnUnstartedRecorderAndRejectsAnUnboundedWait() {
        assertTrue(CaptureWait.await(new Thread(), 10));
        assertThrows(IllegalArgumentException.class, () -> CaptureWait.await(new Thread(), 0));
    }
}
