package uk.south_fork.voicer;

import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.content.Intent;
import android.os.Build;
import android.os.SystemClock;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;
import java.util.UUID;

public final class VoiceTileService extends TileService {
    private static final String EXTRA_TICKET = "uk.south_fork.voicer.voice_tile_ticket";
    private static final long TICKET_LIFETIME_MS = 30_000;
    private static String ticket;
    private static long expiresAt;

    @Override public void onStartListening() {
        super.onStartListening();
        Tile tile = getQsTile();
        if (tile != null) {
            tile.setState(Tile.STATE_INACTIVE);
            tile.updateTile();
        }
    }

    @Override public void onClick() {
        super.onClick();
        if (isLocked()) unlockAndRun(this::openVoice);
        else openVoice();
    }

    private void openVoice() {
        // MainActivity also accepts ordinary launcher intents. Only a recent tile tap can start the mic.
        ticket = UUID.randomUUID().toString();
        expiresAt = SystemClock.elapsedRealtime() + TICKET_LIFETIME_MS;
        Intent request = new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP
                        | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra(EXTRA_TICKET, ticket);
        if (Build.VERSION.SDK_INT >= 34) {
            PendingIntent launch = PendingIntent.getActivity(this, 2, request,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_CANCEL_CURRENT | PendingIntent.FLAG_ONE_SHOT);
            startActivityAndCollapse(launch);
        } else {
            openOnAndroid13(request);
        }
    }

    // Android 13 has only the Intent overload; on Android 14+ callers must use PendingIntent.
    @SuppressLint("StartActivityAndCollapseDeprecated")
    @SuppressWarnings("deprecation")
    private void openOnAndroid13(Intent request) {
        startActivityAndCollapse(request);
    }

    static boolean consume(Intent intent) {
        if (intent == null || ticket == null || !ticket.equals(intent.getStringExtra(EXTRA_TICKET))) return false;
        ticket = null;
        intent.removeExtra(EXTRA_TICKET);
        return SystemClock.elapsedRealtime() <= expiresAt;
    }
}
