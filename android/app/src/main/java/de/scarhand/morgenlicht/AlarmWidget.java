package de.scarhand.morgenlicht;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.widget.RemoteViews;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** Startbildschirm: nächster Wecker, wie ihn Android gespeichert hat, und „Überspringen“ mit Nachfrage. */
public class AlarmWidget extends AppWidgetProvider {
    static final String ACTION_SKIP = "de.scarhand.morgenlicht.WIDGET_SKIP";
    /** So lange gilt die Nachfrage. Ein einzelner Tipp in der Hosentasche schaltet keinen Wecker aus. */
    static final long CONFIRM_MS = 6_000L;
    private static long confirmUntil, confirmEnd;

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        update(context);
    }

    /** true: Die Nachfrage steht jetzt da. */
    static synchronized boolean skip(Context context) {
        long end = AlarmScheduler.plannedEnd(context), now = System.currentTimeMillis();
        boolean confirmed = now < confirmUntil && confirmEnd == end;
        confirmUntil = confirmed || end <= now || AlarmService.running() ? 0 : now + CONFIRM_MS;
        confirmEnd = end;
        if (confirmed && end > now && !AlarmService.running()) {
            HueLamps.cancelDawn(context);
            AlarmSound.stop();
            AlarmScheduler.skipNext(context);
        }
        update(context);
        return confirmUntil > 0;
    }

    static void update(Context context) {
        try {
            if (!AlarmScheduler.unlocked(context)) return;
            AppWidgetManager manager = AppWidgetManager.getInstance(context);
            ComponentName name = new ComponentName(context, AlarmWidget.class);
            if (manager == null || manager.getAppWidgetIds(name).length == 0) return;
            manager.updateAppWidget(name, views(context));
        } catch (RuntimeException ignored) {
            // Das Widget darf den Wecker nie stören
        }
    }

    private static RemoteViews views(Context context) {
        boolean german = Extras.german();
        long end = AlarmScheduler.plannedEnd(context), now = System.currentTimeMillis();
        boolean set = end > now;
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_wecker);
        views.setTextViewText(R.id.widget_time, set ? android.text.format.DateFormat.getTimeFormat(context).format(new Date(end)) : "–:–");
        // Datum statt „morgen“: Das Widget wird um Mitternacht nicht neu gezeichnet
        views.setTextViewText(R.id.widget_day, set ? new SimpleDateFormat(german ? "EEE, d. MMM" : "EEE, d MMM", german ? Locale.GERMAN : Locale.ENGLISH).format(new Date(end))
                : german ? "Nicht gestellt" : "Not set");
        views.setTextViewText(R.id.widget_skip, now < confirmUntil ? (german ? "Wirklich? Tippen" : "Sure? Tap again") : german ? "Überspringen" : "Skip");
        views.setViewVisibility(R.id.widget_skip, set ? View.VISIBLE : View.GONE);
        views.setOnClickPendingIntent(R.id.widget, PendingIntent.getActivity(context, 47, new Intent(context, MainActivity.class),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        views.setOnClickPendingIntent(R.id.widget_skip, PendingIntent.getBroadcast(context, 48,
                new Intent(context, ExtrasReceiver.class).setAction(ACTION_SKIP), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        return views;
    }
}
