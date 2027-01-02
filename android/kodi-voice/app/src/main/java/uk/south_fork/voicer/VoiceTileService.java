package uk.south_fork.voicer;

import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.content.Intent;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

public final class VoiceTileService extends TileService {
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
        Intent request = QuickLaunch.intent(this, QuickLaunch.Mode.VOICE);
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

}
