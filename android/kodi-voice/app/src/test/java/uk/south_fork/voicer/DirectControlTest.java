package uk.south_fork.voicer;

import static org.junit.Assert.*;
import static uk.south_fork.voicer.Json.obj;

import org.junit.Test;

public class DirectControlTest {
    @Test public void matchesWholeCzechCommandsOnly() {
        assertEquals(DirectControl.Action.PAUSE, DirectControl.fromSpeech("  Pozastav   přehrávání! "));
        assertEquals(DirectControl.Action.STATUS, DirectControl.fromSpeech("co se prehrava?"));
        assertEquals(DirectControl.Action.VOLUME_UP, DirectControl.fromSpeech("Zvyš hlasitost."));
        org.junit.Assert.assertNull(DirectControl.fromSpeech("neříkej pauza"));
        org.junit.Assert.assertNull(DirectControl.fromSpeech("pauza a zase pokračuj"));
        org.junit.Assert.assertNull(DirectControl.fromSpeech(null));
    }

    @Test public void basicFallbackUsesOnlyKnownKodiToolsAndExpectedRelativeVolume() throws Exception {
        DirectControl.Request louder = DirectControl.request(DirectControl.Action.VOLUME_UP);
        assertEquals("hlasitost_kodi", louder.tool());
        assertEquals("zvysit", louder.args().getString("akce"));
        assertEquals(5, louder.args().getInt("procent"));
        assertEquals("zastavit", DirectControl.request(DirectControl.Action.STOP).args().getString("akce"));
        assertEquals("zpet", DirectControl.request(DirectControl.Action.BACK).args().getString("cil"));
    }

    @Test public void displaysActualErrorOrUnconfirmedAcceptance() {
        assertEquals("Nedostupné", DirectControl.describe(obj("ok", false, "detail", "Nedostupné")));
        assertEquals("Přehrává se: Matrix",
                DirectControl.describe(obj("ok", true, "stav", "Přehrává se", "nazev", "Matrix")));
        assertEquals("Kodi přijalo požadavek.", DirectControl.describe(obj("ok", true)));
    }
}
