package uk.south_fork.voicer;

import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;

final class YatseReceiver implements MediaTools.Yatse {
    private static final ComponentName RECEIVER = new ComponentName(
            "org.leetzone.android.yatsewidgetfree", "tv.yatse.api.ApiReceiver");
    private final Context context;

    YatseReceiver(Context context) {
        this.context = context.getApplicationContext();
    }

    private static Intent command(String action) {
        return new Intent("tv.yatse.api." + action).setComponent(RECEIVER);
    }

    @Override public boolean selectCenter(int center) {
        return send(command("SELECT_MEDIACENTER").putExtra("ID", center),
                command("SELECT_RENDERER").putExtra("TYPE", 1));
    }

    @Override public boolean playLocally(String uri) {
        return send(command("SELECT_RENDERER").putExtra("TYPE", 2), command("PLAY_URI").putExtra("URI", uri));
    }

    @Override public boolean selectRenderer(int type, boolean migrate) {
        Intent intent = command("SELECT_RENDERER").putExtra("TYPE", type);
        if (migrate) intent.putExtra("MIGRATE", "yes");
        return broadcast(intent);
    }

    @Override public boolean selectRemoteRenderer(int center) {
        return broadcast(command("SELECT_RENDERER").putExtra("TYPE", 3)
                .putExtra("IDENTIFIER", Integer.toString(center)));
    }

    @Override public boolean mediaPower(String value) {
        return broadcast(command("MEDIA_COMMAND").putExtra("COMMAND", value));
    }

    private boolean broadcast(Intent intent) {
        try {
            var receiver = context.getPackageManager().getReceiverInfo(RECEIVER, 0);
            if (!receiver.enabled || !receiver.exported || !receiver.applicationInfo.enabled) return false;
            context.sendBroadcast(intent);
            return true;
        } catch (PackageManager.NameNotFoundException | SecurityException e) {
            return false;
        }
    }

    private boolean send(Intent first, Intent second) {
        try {
            var receiver = context.getPackageManager().getReceiverInfo(RECEIVER, 0);
            if (!receiver.enabled || !receiver.exported || !receiver.applicationInfo.enabled) return false;
            context.sendOrderedBroadcast(first, null, new BroadcastReceiver() {
                @Override public void onReceive(Context context, Intent intent) {
                    // This orders delivery only; Yatse does not provide a playback acknowledgement.
                    try {
                        context.sendBroadcast(second);
                    } catch (SecurityException ignored) {
                        // The package could have changed since dispatch.
                    }
                }
            }, null, 0, null, null);
            return true;
        } catch (PackageManager.NameNotFoundException | SecurityException e) {
            return false;
        }
    }
}
