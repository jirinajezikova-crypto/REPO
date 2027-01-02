package uk.south_fork.voicer;

import static org.junit.Assert.assertEquals;
import static uk.south_fork.voicer.Json.obj;

import org.junit.Test;

public class PreviewTurnTest {
    @Test public void keepsPlayingThroughIntermediateThinkingAndFinishesAfterIdle() {
        PreviewTurn turn = new PreviewTurn(true);
        turn.audioReceived();
        assertEquals(PreviewTurn.Result.WAIT, turn.accept(obj("turnComplete", true, "interactionStatus", "IN_PROGRESS")));
        assertEquals(PreviewTurn.Result.WAIT, turn.accept(obj("turnComplete", true)));
        turn.audioReceived();
        assertEquals(PreviewTurn.Result.DRAIN, turn.accept(obj("turnComplete", true, "interactionStatus", "IDLE")));
        assertEquals(PreviewTurn.Result.WAIT, turn.accept(obj("interactionStatus", "IDLE")));
    }

    @Test public void fastModeDrainsAudioButReportsMissingAudio() {
        PreviewTurn fast = new PreviewTurn(false);
        fast.audioReceived();
        assertEquals(PreviewTurn.Result.WAIT, fast.accept(obj("turnComplete", true, "interactionStatus", "IN_PROGRESS")));
        assertEquals(PreviewTurn.Result.DRAIN, fast.accept(obj("turnComplete", true)));
        PreviewTurn noAudio = new PreviewTurn(false);
        assertEquals(PreviewTurn.Result.NO_AUDIO, noAudio.accept(obj("turnComplete", true)));
        assertEquals(PreviewTurn.Result.WAIT, noAudio.accept(obj("turnComplete", true)));
    }
}
