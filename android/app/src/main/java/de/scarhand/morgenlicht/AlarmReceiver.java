package de.scarhand.morgenlicht;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.PowerManager;

import java.util.Locale;

/**
 * Kommt zum Lichtbeginn und zur Weckzeit an. Öffnet die App über dem Sperrbildschirm
 * (Vollbild-Benachrichtigung); die Seite startet dann Licht und Ton von selbst.
 */
public class AlarmReceiver extends BroadcastReceiver {
    private static final String CHANNEL = AlarmService.CHANNEL;
    private static final int NOTIFICATION_ID = AlarmService.NOTIFICATION_ID;

    @Override
    public void onReceive(Context context, Intent intent) {
        // Knopf in der Statusleiste: nur den nächsten Termin auslassen (ohne Wiederholung: Wecker aus)
        if (AlarmScheduler.ACTION_OFF.equals(intent.getAction())) {
            AlarmSound.stop();
            HueLamps.cancelDawn(context);
            AlarmScheduler.skipNext(context);
            return;
        }
        // Knöpfe in der Wecker-Benachrichtigung (funktionieren auch vor dem ersten Entsperren)
        if (AlarmService.ACTION_DISMISS.equals(intent.getAction())) {
            AlarmScheduler.ringPrefs(context).edit().putInt("autoSnoozes", 0).apply();
            AlarmLog.add(context, "Beendet über die Benachrichtigung", "Dismissed from the notification");
            AlarmSound.stop();
            AlarmScheduler.followUp(context);
            AwakeCheck.start(context);
            HueLamps.dismissed(context);
            return;
        }
        if (AlarmService.ACTION_SNOOZE.equals(intent.getAction())) {
            AlarmScheduler.ringPrefs(context).edit().putInt("autoSnoozes", 0).apply();
            AlarmLog.add(context, "Schlummern über die Benachrichtigung", "Snoozed from the notification");
            if (AlarmScheduler.snooze(context)) AlarmSound.stop();
            return;
        }
        long planned = AlarmScheduler.plannedEnd(context);
        if (planned <= 0) return;
        String phase = intent.getStringExtra(AlarmScheduler.EXTRA_PHASE);
        if (phase == null) phase = "ring";
        if ("recheck".equals(phase)) {
            // Nachts, ohne Licht und Ton: gilt der Urlaub noch, wegen dem dieser Termin später liegt?
            AlarmScheduler.recheckAuto(context);
            return;
        }
        if ("ring".equals(phase) && planned > System.currentTimeMillis() + 1000L) return;
        AlarmLog.add(context, "Android hat ausgelöst: " + name(phase, true), "Triggered by Android: " + name(phase, false));
        if ("guard".equals(phase)) {
            // Sicherheitsnetz 90 s nach der Weckzeit. Ausschalten, Schlummern und neues Stellen hätten
            // diesen Alarm abgemeldet – er kommt also nur an, wenn der Wecker nicht erledigt ist.
            long end = intent.getLongExtra(AlarmScheduler.EXTRA_END, 0);
            if (end != AlarmScheduler.plannedEnd(context)) return;
            if (AlarmService.running() || AlarmSound.audible()) return;
            phase = "ring";
        }
        if ("ring".equals(phase) && AlarmService.running()) {
            // Klingelt schon: kein zweiter Start, er würde das Öffnen des Weckbildschirms abbrechen
            if (AlarmScheduler.unlocked(context)) openApp(context, phase);
            return;
        }
        // Das Symbol "Wecker gestellt" muss weg, sonst öffnet Android 16 den Weckbildschirm nicht
        AlarmScheduler.clearNotices(context);
        if ("ring".equals(phase)) {
            // Weckton direkt über Android, unabhängig davon, ob sich die App öffnen kann
            boolean started = false;
            try {
                AlarmService.start(context);
                started = true;
                HueLamps.ring(context);
            } catch (RuntimeException e) {
                // Falls Android den Dienst nicht erlaubt: wie bisher über die App
                AlarmLog.add(context, "Weck-Dienst abgelehnt: " + e, "Alarm service refused: " + e);
            }
            if (started) {
                if (AlarmScheduler.unlocked(context)) openApp(context, phase);
                return;
            }
        }
        // Vor dem ersten Entsperren gibt es die App noch nicht (Licht startet erst danach)
        if (!AlarmScheduler.unlocked(context)) return;
        if ("light".equals(phase)) HueLamps.dawn(context, planned, this::goAsync);

        // Kurz wach bleiben, bis die App im Vordergrund ist
        PowerManager power = context.getSystemService(PowerManager.class);
        if (power != null) {
            power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "morgenlicht:alarm").acquire(60_000L);
        }

        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        boolean german = "de".equals(Locale.getDefault().getLanguage());
        NotificationChannel channel = new NotificationChannel(CHANNEL, german ? "Wecker" : "Alarm", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription(german ? "Startet Sonnenaufgang und Weckton" : "Starts the sunrise and the alarm sound");
        channel.setSound(null, null);
        channel.enableVibration(false);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(channel);

        Intent open = new Intent(context, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra(AlarmScheduler.EXTRA_PHASE, phase);
        PendingIntent pending = PendingIntent.getActivity(context, "ring".equals(phase) ? 22 : 21, open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        Notification notification = new Notification.Builder(context, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle("Sunrise Clock")
                .setContentText("ring".equals(phase)
                        ? (german ? "Zeit aufzuwachen" : "Time to wake up")
                        : (german ? "Der Sonnenaufgang beginnt" : "The sunrise is starting"))
                .setCategory(Notification.CATEGORY_ALARM)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setAutoCancel(true)
                .setContentIntent(pending)
                .setFullScreenIntent(pending, true)
                .build();
        manager.notify(NOTIFICATION_ID, notification);

        // Ist die App schon sichtbar oder darf sie starten, geht es ohne Umweg
        openApp(context, phase);
    }

    private static String name(String phase, boolean german) {
        if ("light".equals(phase)) return german ? "Lichtbeginn" : "light start";
        if ("guard".equals(phase)) return german ? "Sicherheits-Alarm" : "safety alarm";
        return german ? "Weckzeit" : "alarm time";
    }

    private static void openApp(Context context, String phase) {
        Intent open = new Intent(context, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra(AlarmScheduler.EXTRA_PHASE, phase);
        try {
            context.startActivity(open);
        } catch (RuntimeException ignored) {
        }
    }
}
