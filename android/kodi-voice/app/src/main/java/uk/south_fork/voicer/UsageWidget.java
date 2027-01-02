package uk.south_fork.voicer;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.view.View;
import android.widget.RemoteViews;
import java.text.DateFormat;
import java.util.Date;

/** Shows the last token report actually received from a conversation provider. */
public class UsageWidget extends AppWidgetProvider {
    public static final class Detailed extends UsageWidget {}

    private static SharedPreferences storage(Context context) {
        return context.getSharedPreferences("last_usage_widget", Context.MODE_PRIVATE);
    }

    static void record(Context context, String report, String model) {
        storage(context).edit().putString("report", report).putString("model", model)
                .putLong("updated", System.currentTimeMillis()).apply();
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        refresh(context, manager, false);
        refresh(context, manager, true);
    }

    private static void refresh(Context context, AppWidgetManager manager, boolean detailed) {
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, detailed ? Detailed.class : UsageWidget.class));
        if (ids.length > 0) update(context, manager, ids, detailed);
    }

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] widgetIds) {
        update(context, manager, widgetIds, this instanceof Detailed);
    }

    private static void update(Context context, AppWidgetManager manager, int[] ids, boolean detailed) {
        SharedPreferences values = storage(context);
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.usage_widget);
        views.setTextViewText(R.id.widget_usage,
                ApiStatus.inlineUsage(values.getString("report", ApiStatus.EMPTY_USAGE)));
        views.setViewVisibility(R.id.widget_details, detailed ? View.VISIBLE : View.GONE);
        long updated = values.getLong("updated", 0L);
        views.setTextViewText(R.id.widget_model, context.getString(R.string.widget_last_model,
                values.getString("model", "—")));
        views.setTextViewText(R.id.widget_updated, updated == 0L
                ? context.getString(R.string.widget_no_report)
                : DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(new Date(updated)));
        views.setOnClickPendingIntent(R.id.usage_widget, PendingIntent.getActivity(context, 0,
                new Intent(context, MainActivity.class), PendingIntent.FLAG_IMMUTABLE));
        manager.updateAppWidget(ids, views);
    }
}
