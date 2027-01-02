package uk.south_fork.voicer;

import static org.junit.Assert.*;
import static uk.south_fork.voicer.Json.obj;
import org.junit.Test;

public class ApiStatusTest {
    @Test public void identifiesQuotaWithoutLeakingServerErrorText() {
        assertTrue(ApiStatus.quota(429, null));
        assertTrue(ApiStatus.quota(1008, "RESOURCE_EXHAUSTED private detail"));
        assertTrue(ApiStatus.error(429, "secret").contains("limit"));
        assertFalse(ApiStatus.error(429, "secret").contains("secret"));
        assertFalse(ApiStatus.quota(1008, "Session timed out"));
        assertFalse(ApiStatus.error(1008, "Session timed out").contains("vyčerpaný limit"));
    }

    @Test public void inlineUsagePreservesCountsAndShowsMissingValues() {
        assertEquals("VSTUP  :  ----    VÝSTUP  :  ----    THINK  :  ----    TOTAL  :  ----",
                ApiStatus.inlineUsage(ApiStatus.EMPTY_USAGE));
        String report = ApiStatus.usage(obj("promptTokenCount", 0, "totalTokenCount", 123456));
        assertEquals("VSTUP  :  00000    VÝSTUP  :  ----    THINK  :  ----    TOTAL  :  123456",
                ApiStatus.inlineUsage(report));
        assertEquals("VSTUP: 00000  VÝSTUP: ----  THINK: ----  TOTAL: 123456",
                ApiStatus.compactInlineUsage(report));
        assertTrue(report.contains("\nTHINK"));
        assertTrue(report.contains("CELKEM"));
    }

    @Test public void reportsOnlyActualValidUsageMetadata() {
        assertEquals("", ApiStatus.usage(obj()));
        assertEquals("VSTUP  :  00100   |   VÝSTUP  :  00006\nTHINK  :  00003   |   CELKEM  :  00109",
                ApiStatus.usage(obj("promptTokenCount", 100, "responseTokenCount", 6,
                        "thoughtsTokenCount", 3, "totalTokenCount", 109)));
        assertEquals("", ApiStatus.usage(obj("promptTokenCount", -1, "totalTokenCount", "123")));
        assertEquals("VSTUP  :  —   |   VÝSTUP  :  00000\nTHINK  :  —   |   CELKEM  :  123456",
                ApiStatus.usage(obj("responseTokenCount", 0, "totalTokenCount", 123456)));
    }
}
