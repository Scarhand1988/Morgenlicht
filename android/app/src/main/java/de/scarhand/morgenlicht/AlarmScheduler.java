package de.scarhand.morgenlicht;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.UserManager;
import android.text.format.DateFormat;

import java.io.File;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

/**
 * Plant die zwei Systemalarme der App: Lichtbeginn und Weckzeit.
 * Die Zeiten stehen zusätzlich in den Einstellungen, damit sie nach einem Neustart neu geplant werden können.
 */
final class AlarmScheduler {
    static final String ACTION = "de.scarhand.morgenlicht.ALARM";
    static final String EXTRA_PHASE = "alarm_phase";
    static final String ACTION_OFF = "de.scarhand.morgenlicht.OFF";
    // Eigener Kanal mit normaler Wichtigkeit (ohne Ton): Nur so zeigt Android das Symbol oben in der Statusleiste.
    // "Lautlose" Benachrichtigungen blendet das Pixel dort standardmäßig aus.
    private static final String STATUS_CHANNEL = "wecker_symbol";
    private static final String OLD_STATUS_CHANNEL = "wecker_status";
    static final int STATUS_ID = 8;
    private static final String PREFS = "alarm";
    /** Ton, Lautstärke, Schlummerzeit und Folgetermin für den Wecker ohne Seite (auch vor dem ersten Entsperren). */
    private static final String RING_PREFS = "ring";
    private static final int CODE_LIGHT = 11, CODE_RING = 12, CODE_SHOW = 13, CODE_OFF = 14;

    private AlarmScheduler() {
    }

    static void schedule(Context context, long start, long end) {
        cancelAlarms(context);
        long now = System.currentTimeMillis();
        if (end <= now) {
            clear(context);
            return;
        }
        prefs(context).edit().putLong("start", start).putLong("end", end).apply();
        AlarmManager manager = context.getSystemService(AlarmManager.class);
        if (manager == null) return;

        PendingIntent show = PendingIntent.getActivity(context, CODE_SHOW,
                new Intent(context, MainActivity.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        // Weckzeit: als Wecker beim System angemeldet (zeigt das Wecker-Symbol, funktioniert auch im Ruhezustand)
        manager.setAlarmClock(new AlarmManager.AlarmClockInfo(end, show), pending(context, CODE_RING, "ring"));

        // Lichtbeginn: exakt, wenn erlaubt, sonst ebenfalls als Wecker
        if (start > now && start < end) {
            PendingIntent light = pending(context, CODE_LIGHT, "light");
            boolean exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || manager.canScheduleExactAlarms();
            if (exact) manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, start, light);
            else manager.setAlarmClock(new AlarmManager.AlarmClockInfo(start, show), light);
        }
        showStatus(context, start, end);
    }

    /**
     * Kleines Wecker-Symbol oben in der Statusleiste, solange der Wecker gestellt ist.
     * Leise Benachrichtigung ohne Ton; Antippen öffnet die App, "Ausschalten" meldet den Wecker ab.
     */
    static void showStatus(Context context, long start, long end) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        boolean german = "de".equals(Locale.getDefault().getLanguage());
        NotificationChannel channel = new NotificationChannel(STATUS_CHANNEL,
                german ? "Wecker gestellt" : "Alarm set", NotificationManager.IMPORTANCE_DEFAULT);
        channel.setDescription(german ? "Zeigt oben ein Symbol, solange der Wecker gestellt ist"
                : "Shows an icon at the top while the alarm is set");
        channel.setShowBadge(false);
        channel.setSound(null, null);
        channel.enableVibration(false);
        manager.createNotificationChannel(channel);
        manager.deleteNotificationChannel(OLD_STATUS_CHANNEL);

        String time = DateFormat.getTimeFormat(context).format(new Date(end));
        String text = dayWord(end, german) + " " + (german ? "um " : "at ") + time;
        if (start > 0 && start < end) {
            text += german ? " · Licht ab " : " · light from ";
            text += DateFormat.getTimeFormat(context).format(new Date(start));
        }

        PendingIntent open = PendingIntent.getActivity(context, CODE_SHOW,
                new Intent(context, MainActivity.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        PendingIntent off = PendingIntent.getBroadcast(context, CODE_OFF,
                new Intent(context, AlarmReceiver.class).setAction(ACTION_OFF),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        Notification notification = new Notification.Builder(context, STATUS_CHANNEL)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle(german ? "Wecker gestellt" : "Alarm set")
                .setContentText(text)
                .setCategory(Notification.CATEGORY_STATUS)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setContentIntent(open)
                .addAction(new Notification.Action.Builder(null, german ? "Ausschalten" : "Turn off", off).build())
                .build();
        try {
            manager.notify(STATUS_ID, notification);
        } catch (RuntimeException ignored) {
            // Ohne Benachrichtigungs-Erlaubnis bleibt das System-Wecker-Symbol von setAlarmClock
        }
    }

    static void hideStatus(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager != null) manager.cancel(STATUS_ID);
    }

    private static String dayWord(long ms, boolean german) {
        Calendar a = Calendar.getInstance();
        Calendar b = Calendar.getInstance();
        b.setTimeInMillis(ms);
        if (a.get(Calendar.YEAR) == b.get(Calendar.YEAR) && a.get(Calendar.DAY_OF_YEAR) == b.get(Calendar.DAY_OF_YEAR))
            return german ? "Heute" : "Today";
        a.add(Calendar.DAY_OF_YEAR, 1);
        if (a.get(Calendar.YEAR) == b.get(Calendar.YEAR) && a.get(Calendar.DAY_OF_YEAR) == b.get(Calendar.DAY_OF_YEAR))
            return german ? "Morgen" : "Tomorrow";
        return new SimpleDateFormat("EEEE", german ? Locale.GERMAN : Locale.ENGLISH).format(new Date(ms));
    }

    static void cancel(Context context) {
        cancelAlarms(context);
        clear(context);
    }

    /** Nach Neustart oder App-Update: gespeicherte Zeiten erneut planen. */
    static void restore(Context context) {
        SharedPreferences p = prefs(context);
        long start = p.getLong("start", 0), end = p.getLong("end", 0);
        if (end > System.currentTimeMillis()) schedule(context, start, end);
    }

    /** {"start":ms,"end":ms} oder leer, wenn nichts geplant ist. */
    static String planJson(Context context) {
        SharedPreferences p = prefs(context);
        long end = p.getLong("end", 0);
        if (end <= 0) return "{}";
        return "{\"start\":" + p.getLong("start", 0) + ",\"end\":" + end + "}";
    }

    private static void cancelAlarms(Context context) {
        AlarmManager manager = context.getSystemService(AlarmManager.class);
        if (manager == null) return;
        manager.cancel(pending(context, CODE_LIGHT, "light"));
        manager.cancel(pending(context, CODE_RING, "ring"));
    }

    private static void clear(Context context) {
        prefs(context).edit().clear().apply();
        hideStatus(context);
    }

    private static PendingIntent pending(Context context, int code, String phase) {
        Intent intent = new Intent(context, AlarmReceiver.class).setAction(ACTION).putExtra(EXTRA_PHASE, phase);
        return PendingIntent.getBroadcast(context, code, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /**
     * Ton-Einstellungen für das Klingeln ohne Seite und der nächste Wiederholungstermin.
     * nextEnd = 0: keine Wiederholung.
     */
    static void setRing(Context context, String asset, double volume, int snoozeMin, boolean vibrate, long nextStart, long nextEnd) {
        ringPrefs(context).edit()
                .putString("asset", asset == null || asset.isEmpty() ? "sounds/meer.wav" : asset)
                .putFloat("volume", (float) Math.max(0.05, Math.min(1, volume)))
                .putInt("snooze", Math.max(1, Math.min(60, snoozeMin)))
                .putBoolean("vibrate", vibrate)
                .putLong("nextStart", nextStart)
                .putLong("nextEnd", nextEnd)
                .apply();
    }

    static SharedPreferences ringPrefs(Context context) {
        return storage(context, RING_PREFS);
    }

    /** Schlummern ohne Seite: in ein paar Minuten noch einmal klingeln (ohne Licht). */
    static void snooze(Context context) {
        int minutes = ringPrefs(context).getInt("snooze", 9);
        schedule(context, 0, System.currentTimeMillis() + minutes * 60_000L);
    }

    /** Wecker ohne Seite beendet: nächsten Wiederholungstermin anmelden, sonst alles abmelden. */
    static void followUp(Context context) {
        SharedPreferences r = ringPrefs(context);
        long nextStart = r.getLong("nextStart", 0), nextEnd = r.getLong("nextEnd", 0);
        long now = System.currentTimeMillis();
        if (nextEnd > now) {
            // Der Folgetermin wird damit verbraucht; die Seite legt beim nächsten Stellen einen neuen an
            r.edit().putLong("nextStart", 0).putLong("nextEnd", 0).apply();
            schedule(context, Math.max(nextStart, 0), nextEnd);
        } else {
            cancel(context);
        }
    }

    static boolean unlocked(Context context) {
        UserManager users = context.getSystemService(UserManager.class);
        return users == null || users.isUserUnlocked();
    }

    private static SharedPreferences prefs(Context context) {
        return storage(context, PREFS);
    }

    /**
     * Einstellungen im geräteverschlüsselten Speicher: Er ist schon vor dem ersten Entsperren lesbar,
     * damit der Wecker auch nach einem nächtlichen Neustart (z. B. System-Update) klingelt.
     * Alte Einstellungen aus dem normalen Speicher werden einmalig übernommen.
     */
    private static SharedPreferences storage(Context context, String name) {
        Context device = context.createDeviceProtectedStorageContext();
        // Nur die alte Weckzeit liegt evtl. noch im normalen Speicher ("ring" gab es dort nie)
        if (PREFS.equals(name) && unlocked(context)) {
            SharedPreferences moved = device.getSharedPreferences("migration", Context.MODE_PRIVATE);
            if (!moved.getBoolean(name, false)) {
                File old = new File(context.getDataDir(), "shared_prefs/" + name + ".xml");
                if (old.exists()) device.moveSharedPreferencesFrom(context, name);
                moved.edit().putBoolean(name, true).apply();
            }
        }
        return device.getSharedPreferences(name, Context.MODE_PRIVATE);
    }
}
