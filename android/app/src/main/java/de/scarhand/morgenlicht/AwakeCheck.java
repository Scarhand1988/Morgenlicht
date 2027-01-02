package de.scarhand.morgenlicht;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.RingtoneManager;

import java.time.LocalDate;

/**
 * „Bist du wirklich wach?“: Einige Minuten nach dem Aufstehen fragt die App nach. Ohne Antwort klingelt der Wecker
 * noch einmal, und zwar über denselben Weg wie nach dem Schlummern (Systemalarm → AlarmReceiver → AlarmService).
 * Der Zustand liegt im geräteverschlüsselten Speicher und übersteht einen Neustart.
 * Alle Schritte nutzen die Sperre des AlarmScheduler: Beide rufen sich gegenseitig auf, zwei Sperren könnten sich blockieren.
 */
final class AwakeCheck {
    static final String ACTION_ASK = "de.scarhand.morgenlicht.AWAKE_ASK";
    static final String ACTION_RING = "de.scarhand.morgenlicht.AWAKE_RING";
    static final String ACTION_YES = "de.scarhand.morgenlicht.AWAKE_YES";
    static final int NOTICE_ID = 9;
    private static final String CHANNEL = "wach";
    /** So lange bleibt Zeit für die Antwort. */
    static final long ANSWER_MS = 2 * 60_000L;
    /** Danach ist die Frage veraltet (Handy war aus, Uhr verstellt): nicht mehr klingeln. */
    private static final long STALE_MS = 15 * 60_000L;
    /** Höchstens so oft klingelt es an einem Morgen wegen einer fehlenden Antwort. */
    private static final int MAX_ROUNDS = 3;

    private AwakeCheck() {
    }

    private static SharedPreferences prefs(Context context) {
        return AlarmScheduler.ringPrefs(context);
    }

    static void setMinutes(Context context, int minutes) {
        prefs(context).edit().putInt("awakeMinutes", minutes).apply();
        if (minutes == 0 && ringAt(context) > 0) confirm(context);
    }

    static long askAt(Context context) {
        return prefs(context).getLong("awakeAsk", 0);
    }

    static long ringAt(Context context) {
        return prefs(context).getLong("awakeRing", 0);
    }

    static boolean asking(Context context) {
        long now = System.currentTimeMillis(), ask = askAt(context);
        return ask > 0 && now >= ask && now < ringAt(context) + STALE_MS;
    }

    /** Der Wecker wurde mit „Aufstehen“ oder „Ausschalten“ beendet. Erst nach dem Stellen des Folgetermins aufrufen. */
    static void start(Context context) {
        synchronized (AlarmScheduler.class) {
            try {
                SharedPreferences p = prefs(context);
                int minutes = p.getInt("awakeMinutes", 0);
                if (minutes <= 0 || ringAt(context) > 0) return;
                String today = LocalDate.now().toString();
                int round = today.equals(p.getString("awakeDay", "")) ? p.getInt("awakeRound", 0) : 0;
                if (round >= MAX_ROUNDS) return;
                long ask = System.currentTimeMillis() + minutes * 60_000L;
                p.edit().putLong("awakeAsk", ask).putLong("awakeRing", ask + ANSWER_MS)
                        .putString("awakeDay", today).putInt("awakeRound", round).apply();
                register(context);
                AlarmLog.add(context, "Aufsteh-Kontrolle um " + AlarmLog.time(ask), "Wake check at " + AlarmLog.time(ask));
            } catch (RuntimeException error) {
                AlarmLog.add(context, "Aufsteh-Kontrolle nicht gestellt: " + error, "Wake check not set: " + error);
            }
        }
    }

    /** Beide Alarme sofort stellen: Scheitert die Frage, klingelt es trotzdem. */
    private static void register(Context context) {
        AlarmManager manager = context.getSystemService(AlarmManager.class);
        long now = System.currentTimeMillis(), ask = askAt(context), ring = ringAt(context);
        if (manager == null || ring <= 0) return;
        if (ask > now) manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, ask, intent(context, 41, ACTION_ASK));
        manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, Math.max(now + 1_000L, ring), intent(context, 42, ACTION_RING));
    }

    private static PendingIntent intent(Context context, int code, String action) {
        return PendingIntent.getBroadcast(context, code, new Intent(context, ExtrasReceiver.class).setAction(action),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static void restore(Context context) {
        synchronized (AlarmScheduler.class) {
            long ring = ringAt(context), now = System.currentTimeMillis();
            if (ring <= 0) return;
            // Zu alt, oder die Uhr wurde weit zurückgestellt
            if (now > ring + STALE_MS || ring - now > 60 * 60_000L) {
                clear(context);
                return;
            }
            register(context);
            if (asking(context) && !AlarmService.running()) show(context);
        }
    }

    static void ask(Context context) {
        synchronized (AlarmScheduler.class) {
            if (!asking(context) || AlarmService.running()) return;
            AlarmLog.add(context, "Frage: Bist du wirklich wach?", "Question: are you really awake?");
            AlarmScheduler.clearNotices(context);
            show(context);
        }
    }

    static void show(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        boolean german = Extras.german();
        NotificationChannel channel = new NotificationChannel(CHANNEL, german ? "Aufsteh-Kontrolle" : "Wake check",
                NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription(german ? "Fragt nach dem Aufstehen, ob du wirklich wach bist" : "Asks after getting up whether you are really awake");
        channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
                new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build());
        channel.enableVibration(true);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(channel);
        PendingIntent open = PendingIntent.getActivity(context, 43, new Intent(context, MainActivity.class),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification notification = new Notification.Builder(context, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle(german ? "Bist du wirklich wach?" : "Are you really awake?")
                .setContentText((german ? "Sonst klingelt es um " : "Otherwise the alarm rings at ")
                        + android.text.format.DateFormat.getTimeFormat(context).format(new java.util.Date(ringAt(context))))
                .setCategory(Notification.CATEGORY_ALARM)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(open)
                .addAction(new Notification.Action.Builder(null, german ? "Ja, ich bin wach" : "Yes, I'm awake",
                        intent(context, 44, ACTION_YES)).build())
                .build();
        try {
            manager.notify(NOTICE_ID, notification);
        } catch (RuntimeException ignored) {
            // Ohne Erlaubnis für Hinweise: Die Frage steht in der App, und es klingelt ohne Antwort
        }
    }

    static void confirm(Context context) {
        synchronized (AlarmScheduler.class) {
            if (ringAt(context) <= 0) return;
            clear(context);
            AlarmLog.add(context, "Wach bestätigt", "Confirmed awake");
            AlarmScheduler.refreshStatus(context);
        }
    }

    /** Keine Antwort: noch einmal wecken. */
    static void ring(Context context) {
        synchronized (AlarmScheduler.class) {
            long due = ringAt(context), now = System.currentTimeMillis();
            if (due <= 0 || now < due - 5_000L) return;
            int round = prefs(context).getInt("awakeRound", 0) + 1;
            clear(context);
            long planned = AlarmScheduler.plannedEnd(context);
            // Zu spät, klingelt schon oder klingelt ohnehin gleich: den gestellten Wecker nicht anfassen
            if (now > due + STALE_MS || AlarmService.running() || (planned > 0 && planned - now < STALE_MS)) {
                AlarmScheduler.refreshStatus(context);
                return;
            }
            prefs(context).edit().putInt("awakeRound", round).apply();
            AlarmLog.add(context, "Keine Antwort, es klingelt noch einmal", "No answer, ringing again");
            AlarmScheduler.schedule(context, 0, now + 2_000L);
        }
    }

    static void clear(Context context) {
        synchronized (AlarmScheduler.class) {
            if (ringAt(context) <= 0) return;
            prefs(context).edit().remove("awakeAsk").remove("awakeRing").apply();
            AlarmManager manager = context.getSystemService(AlarmManager.class);
            if (manager != null) {
                manager.cancel(intent(context, 41, ACTION_ASK));
                manager.cancel(intent(context, 42, ACTION_RING));
            }
            NotificationManager notes = context.getSystemService(NotificationManager.class);
            if (notes != null) notes.cancel(NOTICE_ID);
        }
    }
}
