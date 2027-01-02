package uk.south_fork.voicer;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

public final class VoiceWidget extends AppWidgetProvider {
    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] widgetIds) {
        Intent open = new Intent(context, QuickEntryActivity.class);
        PendingIntent voice = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE);
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.voice_widget);
        views.setOnClickPendingIntent(R.id.voice_widget, voice);
        manager.updateAppWidget(widgetIds, views);
    }
}
