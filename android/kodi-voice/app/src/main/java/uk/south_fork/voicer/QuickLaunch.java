package uk.south_fork.voicer;

import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;

import java.util.UUID;

final class QuickLaunch {
    static final String TEXT_ACTION = "uk.south_fork.voicer.quick.TEXT";
    private static final String EXTRA_TICKET = "uk.south_fork.voicer.quick.TICKET";
    private static final Ticket TICKET = new Ticket();

    enum Mode { VOICE, TEXT, CONVERSATION }

    private QuickLaunch() {}

    static Intent intent(Context context, Mode mode) {
        return new Intent(context, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP
                        | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra(EXTRA_TICKET, TICKET.issue(mode, SystemClock.elapsedRealtime()));
    }

    static Mode consume(Intent intent) {
        if (intent == null) return null;
        Mode mode = TICKET.consume(intent.getStringExtra(EXTRA_TICKET), SystemClock.elapsedRealtime());
        if (mode != null) intent.removeExtra(EXTRA_TICKET);
        return mode;
    }

    // MainActivity is exported for the launcher. Entry points mint a fresh ticket in the app process.
    static final class Ticket {
        private String value;
        private Mode mode;
        private long deadline;

        synchronized String issue(Mode next, long now) {
            value = UUID.randomUUID().toString();
            mode = next;
            deadline = now + 30_000;
            return value;
        }

        synchronized Mode consume(String candidate, long now) {
            if (value == null || !value.equals(candidate)) return null;
            value = null;
            return now <= deadline ? mode : null;
        }
    }
}
