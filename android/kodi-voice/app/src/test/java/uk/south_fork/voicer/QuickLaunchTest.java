package uk.south_fork.voicer;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class QuickLaunchTest {
    @Test public void externalRequestsCannotConsumeOrReplayVoiceTicket() {
        QuickLaunch.Ticket ticket = new QuickLaunch.Ticket();
        String issued = ticket.issue(QuickLaunch.Mode.VOICE, 100);
        assertNull(ticket.consume(null, 200));
        assertNull(ticket.consume("voice", 200));
        assertEquals(QuickLaunch.Mode.VOICE, ticket.consume(issued, 200));
        assertNull(ticket.consume(issued, 201));
    }

    @Test public void newRequestsReplacePreviousModeAndExpiredTicketsDoNotLaunch() {
        QuickLaunch.Ticket ticket = new QuickLaunch.Ticket();
        String voice = ticket.issue(QuickLaunch.Mode.VOICE, 100);
        String assist = ticket.issue(QuickLaunch.Mode.CONVERSATION, 200);
        assertNull(ticket.consume(voice, 300));
        assertEquals(QuickLaunch.Mode.CONVERSATION, ticket.consume(assist, 300));
        String text = ticket.issue(QuickLaunch.Mode.TEXT, 400);
        assertNull(ticket.consume(text, 30_401));
    }
}
