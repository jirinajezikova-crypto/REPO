package uk.south_fork.voicer;

import static org.junit.Assert.*;
import static uk.south_fork.voicer.Json.obj;

import org.junit.Test;

public class DirectControlTest {
    @Test public void matchesWholeCzechCommandsOnly() throws Exception {
        assertEquals("pauza", DirectControl.fromPhrase("  Pozastav   přehrávání! ").args().getString("akce"));
        assertEquals("stav", DirectControl.fromPhrase("co se prehrava?").args().getString("akce"));
        assertEquals("zvysit", DirectControl.fromPhrase("Zvyš hlasitost.").args().getString("akce"));
        assertEquals("odtlumit", DirectControl.fromPhrase("zapni zvuk").args().getString("akce"));
        assertEquals("vybrat", DirectControl.fromPhrase("Stiskni OK.").args().getString("cil"));
        assertNull(DirectControl.fromPhrase("neříkej pauza"));
        assertNull(DirectControl.fromPhrase("pauza a zase pokračuj"));
        assertNull(DirectControl.fromPhrase(null));
    }

    @Test public void recognizesBoundedVolumeAndSeekWithNumbersAndCzechWords() throws Exception {
        var volume = DirectControl.fromPhrase("Nastav hlasitost na 30 %.");
        assertEquals("hlasitost_kodi", volume.tool());
        assertEquals("nastavit", volume.args().getString("akce"));
        assertEquals(30, volume.args().getInt("procent"));
        var seek = DirectControl.fromPhrase("Posuň to o dvě minuty zpět.");
        assertEquals("posunout_prehravani", seek.tool());
        assertEquals(120, seek.args().getInt("sekundy"));
        assertEquals("zpet", seek.args().getString("smer"));
        assertEquals(30, DirectControl.fromPhrase("přeskoč o půl minuty").args().getInt("sekundy"));
        assertEquals("dopredu", DirectControl.fromPhrase("přeskoč o 15 sekund").args().getString("smer"));
        assertNull(DirectControl.fromPhrase("hlasitost 101"));
        assertNull(DirectControl.fromPhrase("hlasitost -5"));
        assertNull(DirectControl.fromPhrase("posuň o 0 minut"));
        assertNull(DirectControl.fromPhrase("posuň o 1800 minut"));
        assertNull(DirectControl.fromPhrase("neposuň o 2 minuty"));
        assertNull(DirectControl.fromPhrase("nastav hlasitost na 30 a zastav"));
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
