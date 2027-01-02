package uk.south_fork.voicer;

/** Wait for the previous recording thread to release its AudioRecord before another starts. */
final class CaptureWait {
    private CaptureWait() {}

    static boolean await(Thread capture, long timeoutMillis) {
        if (timeoutMillis <= 0) throw new IllegalArgumentException("Timeout must be positive");
        try {
            capture.join(timeoutMillis);
            return !capture.isAlive();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }
}
