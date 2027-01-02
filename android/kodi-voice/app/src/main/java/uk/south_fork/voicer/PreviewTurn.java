package uk.south_fork.voicer;

import org.json.JSONObject;

/** Tracks final response separately from intermediate spoken thinking updates. */
final class PreviewTurn {
    private final boolean thinking;
    private boolean hasAudio;
    private boolean finished;

    PreviewTurn(boolean thinking) { this.thinking = thinking; }

    void audioReceived() { if (!finished) hasAudio = true; }

    enum Result { WAIT, DRAIN, NO_AUDIO }

    Result accept(JSONObject content) {
        if (finished) return Result.WAIT;
        String status = content.optString("interactionStatus");
        boolean done = "IDLE".equals(status)
                || (!thinking && status.isEmpty() && content.optBoolean("turnComplete"));
        if (!done) return Result.WAIT;
        finished = true;
        return hasAudio ? Result.DRAIN : Result.NO_AUDIO;
    }
}
