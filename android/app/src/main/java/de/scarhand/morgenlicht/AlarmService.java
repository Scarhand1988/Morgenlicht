package de.scarhand.morgenlicht;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

import java.util.Locale;

/**
 * Klingelt zur Weckzeit ohne die Seite: Der Weckton läuft direkt über Android (Wecker-Kanal).
 * Funktioniert auch, wenn sich die App nicht öffnen kann – bei entsperrtem Handy (nur Banner),
 * fehlender Vollbild-Erlaubnis oder nach einem nächtlichen Neustart vor dem ersten Entsperren.
 * Öffnet sich die Seite, übernimmt sie den laufenden Ton und beendet ihn selbst.
 */
public class AlarmService extends Service {
    static final String ACTION_DISMISS = "de.scarhand.morgenlicht.DISMISS";
    static final String ACTION_SNOOZE = "de.scarhand.morgenlicht.SNOOZE";
    static final String CHANNEL = "wecker";
    static final int NOTIFICATION_ID = 7;
    /** Wie auf der Seite: nach 20 Min. ohne Reaktion schlummern, höchstens 3-mal, dann Ende. */
    private static final long RING_MS = 20 * 60_000L;
    private static final int AUTO_SNOOZE_MAX = 3;
    /** Zur Weckzeit nie leiser als 25 % (auch wenn in der App 0 oder ein lautloser Mix gewählt ist). */
    private static final float MIN_RING_VOLUME = 0.25f;
    /** Wächter: in den ersten Minuten alle 5 Sekunden prüfen, ob wirklich ein Ton läuft. */
    private static final long WATCH_MS = 5_000L, WATCH_SPAN_MS = 5 * 60_000L;

    private static AlarmService instance;
    /** Die Seite hat den Weckton übernommen und kümmert sich um Schlummern und Ende. */
    private static boolean pageAttached;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock wakeLock;
    private long watchUntil;
    private final Runnable watchdog = new Runnable() {
        @Override
        public void run() {
            synchronized (AlarmService.class) {
                if (instance != AlarmService.this) return;
            }
            ensureAudible();
            if (System.currentTimeMillis() < watchUntil) handler.postDelayed(this, WATCH_MS);
        }
    };
    private final Runnable timeout = () -> {
        if (pageAttached) return;
        SharedPreferences r = AlarmScheduler.ringPrefs(this);
        int count = r.getInt("autoSnoozes", 0);
        AlarmSound.stop();
        if (count < AUTO_SNOOZE_MAX) {
            r.edit().putInt("autoSnoozes", count + 1).apply();
            AlarmScheduler.snooze(this);
        } else {
            r.edit().putInt("autoSnoozes", 0).apply();
            AlarmScheduler.followUp(this);
        }
    };

    static void start(Context context) {
        Intent intent = new Intent(context, AlarmService.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent);
        else context.startService(intent);
    }

    static synchronized void markPageAttached() {
        pageAttached = true;
    }

    static synchronized boolean running() {
        return instance != null;
    }

    /** Wird von AlarmSound.stop() aufgerufen: Ton ist aus, also Dienst und Benachrichtigung beenden. */
    static synchronized void soundStopped() {
        AlarmService service = instance;
        instance = null;
        pageAttached = false;
        if (service != null) service.shutdown();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        synchronized (AlarmService.class) {
            instance = this;
        }
        Notification notification = buildNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }

        PowerManager power = getSystemService(PowerManager.class);
        if (power != null && wakeLock == null) {
            wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "morgenlicht:ring");
            wakeLock.acquire(RING_MS + 60_000L);
        }

        // Läuft schon ein hörbarer Ton (Sonnenaufgang der Seite), weiterlaufen lassen.
        // Ein lautloser Mix zählt zur Weckzeit nicht: Dann klingelt der gewählte Ton bzw. der Notfall-Ton.
        SharedPreferences r = AlarmScheduler.ringPrefs(this);
        if (!AlarmSound.audible()) {
            String asset = r.getString("asset", "sounds/meer.wav");
            float volume = Math.max(MIN_RING_VOLUME, r.getFloat("volume", 0.8f));
            boolean repeat = r.getInt("autoSnoozes", 0) > 0;
            AlarmSound.start(this, asset, volume, 0, repeat, false);
            ensureAudible();
        }
        if (r.getBoolean("vibrate", false)) AlarmSound.vibrate(this, true);
        handler.removeCallbacks(timeout);
        handler.postDelayed(timeout, RING_MS);
        watchUntil = System.currentTimeMillis() + WATCH_SPAN_MS;
        handler.removeCallbacks(watchdog);
        handler.postDelayed(watchdog, WATCH_MS);
        return START_NOT_STICKY;
    }

    /** Kein hörbarer Ton? Dann Notfall-Ton (Meer, sonst Android-Weckerton). */
    private void ensureAudible() {
        if (AlarmSound.audible()) return;
        float volume = Math.max(MIN_RING_VOLUME, AlarmScheduler.ringPrefs(this).getFloat("volume", 0.8f));
        AlarmSound.startFallback(this, volume);
    }

    private Notification buildNotification() {
        NotificationManager manager = getSystemService(NotificationManager.class);
        boolean german = "de".equals(Locale.getDefault().getLanguage());
        if (manager != null) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, german ? "Wecker" : "Alarm", NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription(german ? "Startet Sonnenaufgang und Weckton" : "Starts the sunrise and the alarm sound");
            channel.setSound(null, null);
            channel.enableVibration(false);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            manager.createNotificationChannel(channel);
        }

        PendingIntent dismiss = PendingIntent.getBroadcast(this, 31,
                new Intent(this, AlarmReceiver.class).setAction(ACTION_DISMISS),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        PendingIntent snooze = PendingIntent.getBroadcast(this, 32,
                new Intent(this, AlarmReceiver.class).setAction(ACTION_SNOOZE),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        Notification.Builder builder = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle("Sunrise Clock")
                .setContentText(german ? "Zeit aufzuwachen" : "Time to wake up")
                .setCategory(Notification.CATEGORY_ALARM)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .addAction(new Notification.Action.Builder(null, german ? "Ausschalten" : "Turn off", dismiss).build())
                .addAction(new Notification.Action.Builder(null, german ? "Schlummern" : "Snooze", snooze).build());

        // Die App (Licht, Weckbildschirm) gibt es erst nach dem ersten Entsperren
        if (AlarmScheduler.unlocked(this)) {
            Intent open = new Intent(this, MainActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                    .putExtra(AlarmScheduler.EXTRA_PHASE, "ring");
            PendingIntent pending = PendingIntent.getActivity(this, 22, open,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            builder.setContentIntent(pending).setFullScreenIntent(pending, true);
        }
        return builder.build();
    }

    private void shutdown() {
        handler.post(() -> {
            handler.removeCallbacks(timeout);
            handler.removeCallbacks(watchdog);
            AlarmSound.vibrate(this, false);
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
            wakeLock = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE);
            else stopForeground(true);
            stopSelf();
        });
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(timeout);
        handler.removeCallbacks(watchdog);
        synchronized (AlarmService.class) {
            if (instance == this) {
                instance = null;
                pageAttached = false;
            }
        }
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
