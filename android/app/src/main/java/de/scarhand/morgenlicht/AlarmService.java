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
    /** Zur Weckzeit nie leiser als 25 %, auch wenn der Regler in der App auf 0 steht. Ein ausdrücklich lautloser Mix bleibt lautlos. */
    private static final float MIN_RING_VOLUME = 0.25f;
    /** Wächter: in den ersten Minuten alle 5 Sekunden prüfen, ob wirklich ein Ton läuft. */
    private static final long WATCH_MS = 5_000L, WATCH_SPAN_MS = 5 * 60_000L;

    private static AlarmService instance;
    /** Die Seite hat den Weckton übernommen und kümmert sich um Schlummern und Ende. */
    private static boolean pageAttached;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock wakeLock;
    private long watchUntil;
    /** Dieser Dienst hat den Weckton selbst gestartet (nicht nur den Sonnenaufgangs-Ton der Seite vorgefunden). */
    private boolean ringStarted;
    private boolean timeoutExtended;
    private final Runnable watchdog = new Runnable() {
        @Override
        public void run() {
            synchronized (AlarmService.class) {
                if (instance != AlarmService.this) return;
                // Unter der Sperre: "Ausschalten" kommt erst danach zum Zug und beendet dann auch diesen Ton
                ensureAudible();
            }
            if (System.currentTimeMillis() < watchUntil) handler.postDelayed(this, WATCH_MS);
        }
    };
    private final Runnable timeout = this::onTimeout;
    /** Häufiger als der Abstand des Sicherheits-Alarms, damit er nie auslöst, solange der Dienst lebt. */
    private static final long GUARD_STEP_MS = 4 * 60_000L;
    private final Runnable guard = new Runnable() {
        @Override
        public void run() {
            synchronized (AlarmService.class) {
                if (instance != AlarmService.this) return;
            }
            AlarmScheduler.keepGuard(AlarmService.this);
            handler.postDelayed(this, GUARD_STEP_MS);
        }
    };

    private final Runnable delayedTone = () -> {
        synchronized (AlarmService.class) {
            SharedPreferences r = AlarmScheduler.ringPrefs(this);
            if (instance == this && !muted(r) && !ringStarted) startRing(r);
        }
    };
    private final Runnable safetyTone = () -> {
        synchronized (AlarmService.class) {
            SharedPreferences r = AlarmScheduler.ringPrefs(this);
            if (instance != this || muted(r)) return;
            if (!AlarmSound.systemTone(this,Math.max(.4f,r.getFloat("volume",.8f)))) startRing(r);
        }
    };

    private void onTimeout() {
        // Die Seite schlummert nach derselben Zeit selbst. Reagiert sie nicht (eingefroren), übernimmt der Dienst.
        if (pageAttached && !timeoutExtended) {
            timeoutExtended = true;
            handler.postDelayed(timeout, 30_000L);
            return;
        }
        AlarmLog.add(this, "20 Minuten ohne Reaktion", "20 minutes without a reaction");
        SharedPreferences r = AlarmScheduler.ringPrefs(this);
        int count = r.getInt("autoSnoozes", 0);
        AlarmSound.stop();
        if (count < AUTO_SNOOZE_MAX && AlarmScheduler.canSnooze(this)) {
            r.edit().putInt("autoSnoozes", count + 1).apply();
            if (!AlarmScheduler.snooze(this)) AlarmScheduler.followUp(this);
        } else {
            WakeHistory.unanswered(this);
            r.edit().putInt("autoSnoozes", 0).apply();
            AlarmScheduler.followUp(this);
        }
    }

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
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (RuntimeException e) {
            // Den Ton trotzdem versuchen, statt abzustürzen
            AlarmLog.add(this, "Vordergrund-Dienst abgelehnt: " + e, "Foreground service refused: " + e);
        }

        PowerManager power = getSystemService(PowerManager.class);
        if (power != null && wakeLock == null) {
            wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "morgenlicht:ring");
            wakeLock.acquire(RING_MS + 60_000L);
        }

        // Den Weckton immer selbst starten, auch wenn die Seite schon den Sonnenaufgangs-Ton spielt: Hat Android
        // die Seite im Hintergrund stummgeschaltet, meldet der Player weiter "läuft", ohne dass etwas zu hören ist.

        SharedPreferences r = AlarmScheduler.ringPrefs(this);
        synchronized (AlarmService.class) {
            if (!muted(r) && instance == this && (!ringStarted || !AlarmSound.audible())) {
                if (r.getBoolean("preBuzz",false) && r.getBoolean("vibrate",false) && !AlarmSound.audible())
                    handler.postDelayed(delayedTone,3000L);
                else startRing(r);
                if (r.getBoolean("safety",false)) handler.postDelayed(safetyTone,300_000L);
            }
        }
        if (r.getBoolean("vibrate", false)) AlarmSound.vibrate(this, true);
        WakeHistory.ringing(this, AlarmScheduler.plannedEnd(this));
        handler.removeCallbacks(guard);
        handler.post(guard);
        timeoutExtended = false;
        handler.removeCallbacks(timeout);
        handler.postDelayed(timeout, RING_MS);
        watchUntil = System.currentTimeMillis() + WATCH_SPAN_MS;
        handler.removeCallbacks(watchdog);
        if (!muted(r)) handler.postDelayed(watchdog, WATCH_MS);
        return START_NOT_STICKY;
    }

    private static boolean muted(SharedPreferences r) {
        return r.getFloat("volume", 0.8f) <= 0 || AlarmSound.silentMix(r.getString("asset", ""));
    }

    private void startRing(SharedPreferences r) {
        boolean dawn = AlarmSound.audible();
        String asset = r.getString("asset", "sounds/meer.wav");
        float volume = Math.max(MIN_RING_VOLUME, r.getFloat("volume", 0.8f));
        if (dawn && !asset.contains("\"stagedNature\":true") && !asset.contains("\"sunrise/17.mp3\"")) AlarmSound.startFull(this, asset, volume);
        else AlarmSound.start(this, asset, volume, 0, false, false);
        ensureAudible();
        ringStarted = true;
        logSound();
    }

    /** Kein hörbarer Ton? Dann Notfall-Ton (Meer, sonst Android-Weckerton). */
    private void ensureAudible() {
        if (muted(AlarmScheduler.ringPrefs(this)) || AlarmSound.audible()) return;
        float volume = Math.max(MIN_RING_VOLUME, AlarmScheduler.ringPrefs(this).getFloat("volume", 0.8f));
        boolean ok = AlarmSound.startFallback(this, volume);
        AlarmLog.add(this, ok ? "Notfall-Ton gestartet" : "Kein Ton ließ sich starten",
                ok ? "Fallback sound started" : "No sound could be started");
    }

    private void logSound() {
        android.media.AudioManager audio = getSystemService(android.media.AudioManager.class);
        String level = audio == null ? "?" : audio.getStreamVolume(android.media.AudioManager.STREAM_ALARM)
                + "/" + audio.getStreamMaxVolume(android.media.AudioManager.STREAM_ALARM);
        boolean on = AlarmSound.audible();
        AlarmLog.add(this, (on ? "Weckton läuft" : "Weckton läuft NICHT") + ", Wecker-Lautstärke " + level,
                (on ? "Alarm sound playing" : "Alarm sound NOT playing") + ", alarm volume " + level);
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
                .addAction(new Notification.Action.Builder(null, german ? "Ausschalten" : "Turn off", dismiss).build());
        if (AlarmScheduler.canSnooze(this)) builder.addAction(new Notification.Action.Builder(null, german ? "Schlummern" : "Snooze", snooze).build());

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
        handler.removeCallbacks(delayedTone);
        handler.removeCallbacks(safetyTone);
        handler.post(() -> {
            handler.removeCallbacks(timeout);
            handler.removeCallbacks(watchdog);
            handler.removeCallbacks(guard);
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
        handler.removeCallbacks(delayedTone);
        handler.removeCallbacks(safetyTone);
        handler.removeCallbacks(timeout);
        handler.removeCallbacks(watchdog);
        handler.removeCallbacks(guard);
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
