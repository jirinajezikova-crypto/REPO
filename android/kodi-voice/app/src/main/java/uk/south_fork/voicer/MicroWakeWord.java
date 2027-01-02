package uk.south_fork.voicer;

import java.io.Closeable;
import java.nio.ByteBuffer;

/** Native microWakeWord engine. Instances are confined to their capture thread. */
final class MicroWakeWord implements Closeable {
    static { System.loadLibrary("microwakeword"); }
    private long handle;

    MicroWakeWord(ByteBuffer model) {
        if (!model.isDirect()) throw new IllegalArgumentException("Model musí být v přímé paměti.");
        handle = nativeCreate(model, 16000, 10, .97f, 5);
        if (handle == 0) throw new IllegalStateException("Model probuzení se nepodařilo načíst.");
    }

    boolean process(short[] samples) {
        if (handle == 0) throw new IllegalStateException("Model probuzení je zavřený.");
        return nativeProcessAudio(handle, samples);
    }

    @Override public void close() {
        if (handle != 0) nativeDestroy(handle);
        handle = 0;
    }

    private static native long nativeCreate(ByteBuffer model, int sampleRate, int featureStepMs,
                                            float threshold, int window);
    private static native boolean nativeProcessAudio(long handle, short[] samples);
    private static native void nativeReset(long handle);
    private static native void nativeDestroy(long handle);
}
