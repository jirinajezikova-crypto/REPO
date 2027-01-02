package uk.south_fork.voicer;

import java.util.Arrays;
import java.util.function.BooleanSupplier;
import java.util.function.Predicate;

/** Runs on the recording thread; caller owns the microphone and detector lifetimes. */
final class WakeCaptureLoop {
    interface Reader { int read(short[] buffer); }

    private WakeCaptureLoop() {}

    static boolean run(Reader reader, Predicate<short[]> detector, BooleanSupplier running) {
        short[] samples = new short[160];
        while (running.getAsBoolean()) {
            int count = reader.read(samples);
            if (!running.getAsBoolean()) return false;
            if (count < 0 || count > samples.length) throw new IllegalStateException("Čtení mikrofonu selhalo.");
            if (count > 0 && detector.test(count == samples.length ? samples : Arrays.copyOf(samples, count)))
                return true;
        }
        return false;
    }
}
