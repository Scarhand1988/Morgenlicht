package de.scarhand.morgenlicht;

import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;

import java.io.File;

/**
 * Spielt den Weckton über den Wecker-Kanal von Android (USAGE_ALARM).
 * Anders als Medientöne klingelt er auch, wenn das Handy auf lautlos oder "Bitte nicht stören" steht.
 * Die Lautstärke richtet sich nach der Wecker-Lautstärke des Handys und dem Regler in der App.
 */
final class AlarmSound {
    private static final AudioAttributes ALARM = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
    private static final long STEP_MS = 500;

    private static MediaPlayer player;
    private static final java.util.List<MediaPlayer> tracks = new java.util.ArrayList<>();
    private static final java.util.List<Float> weights = new java.util.ArrayList<>();
    private static Runnable backup;
    private static boolean silent;
    private static final Handler handler = new Handler(Looper.getMainLooper());
    private static Runnable ramp;
    private static Runnable ambience;

    // Nur die optionale zweite Spur bewegt sich. Die Hauptspur bleibt immer hörbar.
    private static void varyAmbience(long start, long end, boolean birds) {
        ambience = new Runnable() {
            private double factor = 0.1, goal = 0.1;
            private long change;
            @Override public void run() {
                synchronized (AlarmSound.class) {
                    if (ambience != this || tracks.size() < 2) return;
                    long now = System.currentTimeMillis();
                    if (now >= change) {
                        change = now + 4500 + (long)(Math.random() * 11000);
                        goal = birds && Math.random() < 0.4 ? 0 : 0.45 + Math.random() * 0.55;
                    }
                    factor += (goal - factor) * 0.13;
                    double progress = Math.max(0, Math.min(1, (now-start)/(double)Math.max(1,end-start)));
                    float weight = (float)(0.18 * factor * (birds ? progress*progress : 0.5+progress/2));
                    weights.set(1, weight);
                    try { tracks.get(1).setVolume(lastLevel * weight, lastLevel * weight); }
                    catch (IllegalStateException ignored) { return; }
                    handler.postDelayed(this, 250);
                }
            }
        };
        handler.post(ambience);
    }
    private static float lastLevel;
    private static android.media.AudioManager audio;
    private static android.media.AudioFocusRequest focus;

    private AlarmSound() {
    }

    /** Lautstärke am Anfang des Sonnenaufgangs: 1 % der Ziel-Lautstärke (−40 dB), kaum hörbar. */
    static final double DAWN_FLOOR = 0.01;
    /** Anfang des Wecktons ohne Sonnenaufgangs-Ton: 30 % der Ziel-Lautstärke, sofort deutlich hörbar. */
    static final double RING_FLOOR = 0.3;

    /**
     * Gehörgerechte Kurve: Die Lautstärke steigt gleichmäßig in Dezibel, nicht in Rohwerten.
     * Ein linearer Anstieg klingt am Anfang wie ein Sprung („auf einmal laut“) und danach kaum noch lauter.
     *
     * @param p     Fortschritt 0..1
     * @param floor Anteil der Ziel-Lautstärke bei p = 0 (z. B. 0.01 = −40 dB)
     */
    static double curve(double p, double floor) {
        p = Math.max(0, Math.min(1, p));
        floor = Math.max(0.001, Math.min(1, floor));
        return Math.pow(floor, 1 - p);
    }

    /**
     * Weckton beim Klingeln.
     *
     * @param asset   Pfad unter assets/www (z. B. "sounds/meer.wav") oder "custom" für den eigenen Ton
     * @param target  Ziel-Lautstärke 0..1 (Regler in der App)
     * @param from    wird nicht mehr genutzt (früher Start-Lautstärke), bleibt für ältere Seiten
     * @param repeat  nach dem Schlummern: gleich lauter beginnen
     * @param preview Test: in 2 Sekunden auf 60 %
     */
    static synchronized boolean start(Context context, String asset, double target, double from, boolean repeat, boolean preview) {
        long now = System.currentTimeMillis();
        if (preview) return play(context, asset, target * 0.6, now, now + 2_000, 0.2);
        // Sofort deutlich hörbar, nach 30 Sekunden volle Lautstärke
        return play(context, asset, target, now, now + 30_000, repeat ? 0.5 : RING_FLOOR);
    }

    /** Weckton sofort in voller Lautstärke: löst den Sonnenaufgangs-Ton ab, der zur Weckzeit dort angekommen ist. */
    static synchronized boolean startFull(Context context, String asset, double target) {
        long now = System.currentTimeMillis();
        return play(context, asset, target, now - 1_000, now, 1);
    }

    /**
     * Sonnenaufgang: Der Ton setzt mit dem Licht kaum hörbar ein und erreicht zur Weckzeit die Ziel-Lautstärke.
     * Die Lautstärke hängt an der Uhrzeit, daher passt sie auch, wenn die Seite mitten im Sonnenaufgang neu startet.
     */
    static synchronized boolean startDawn(Context context, String asset, double target, long startMs, long endMs) {
        return play(context, asset, target, startMs, Math.max(startMs + 1_000, endMs), DAWN_FLOOR);
    }

    /** Klingt gerade wirklich ein Ton (nicht der ausdrücklich lautlose Mix)? */
    static boolean silentMix(String asset) {
        if (asset == null || !asset.startsWith("mix:")) return false;
        try {
            return new org.json.JSONObject(asset.substring(4)).getJSONArray("tracks").length() == 0;
        } catch (org.json.JSONException ignored) { return false; }
    }

    // Nur lesend prüfen. Ein laufender Weckton darf dabei nie unterbrochen werden.
    static boolean available(Context context, String asset) {
        try {
            if ("custom".equals(asset)) return customFile(context).length() > 0;
            if (asset.startsWith("mix:")) {
                org.json.JSONArray list = new org.json.JSONObject(asset.substring(4)).getJSONArray("tracks");
                for (int i = 0; i < list.length(); i++) {
                    if (!hasAsset(context, list.getJSONArray(i).getString(0))) return false;
                }
                return list.length() > 0;
            }
            return hasAsset(context, asset);
        } catch (Exception ignored) { return false; }
    }

    private static boolean hasAsset(Context context, String name) throws java.io.IOException {
        try (AssetFileDescriptor fd = context.getAssets().openFd("www/" + name)) {
            return fd.getLength() > 0;
        }
    }

    static synchronized boolean audible() {
        try {
            return !silent && player != null && player.isPlaying();
        } catch (IllegalStateException e) {
            return false;
        }
    }

    /**
     * Notfall-Weckton, wenn der gewählte Ton lautlos ist oder nicht startet: erst Meer aus der App,
     * dann der Standard-Weckerton von Android. Wird in 30 Sekunden laut.
     */
    static synchronized boolean startFallback(Context context, double target) {
        long now = System.currentTimeMillis();
        double level = Math.max(0.4, Math.min(1, target));
        for (String path : new String[]{"sounds/meer.wav", "sounds/regen.wav", "sounds/wald.wav"}) {
            if (play(context, path, level, now, now + 30_000, 0.1) && audible()) return true;
        }
        return systemTone(context,level);
    }

    static synchronized boolean systemTone(Context context, double level) {
        stopPlayer();
        try {
            android.net.Uri uri = android.media.RingtoneManager.getActualDefaultRingtoneUri(context, android.media.RingtoneManager.TYPE_ALARM);
            if (uri == null) uri = android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_ALARM);
            if (uri == null) uri = android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_RINGTONE);
            MediaPlayer mp = new MediaPlayer();
            tracks.add(mp);
            weights.add(1f);
            mp.setAudioAttributes(ALARM);
            mp.setDataSource(context, uri);
            mp.setLooping(true);
            mp.prepare();
            player = mp;
            mp.setVolume((float) level, (float) level);
            mp.start();
            requestFocus(context);
            return true;
        } catch (Exception e) {
            stopPlayer();
            return false;
        }
    }

    static synchronized boolean playing() {
        try {
            return silent || (player != null && player.isPlaying());
        } catch (IllegalStateException e) {
            return false;
        }
    }

    private static boolean play(Context context, String asset, double target, long rampStart, long rampEnd, double floor) {
        stopPlayer();
        try {
            if (asset != null && asset.startsWith("mix:")) {
                org.json.JSONObject mix = new org.json.JSONObject(asset.substring(4));
                org.json.JSONArray list = mix.getJSONArray("tracks");
                if (list.length() > 3) return false;
                for (int i = 0; i < list.length(); i++) {
                    org.json.JSONArray track = list.getJSONArray(i);
                    String path = track.getString(0);
                    if (!path.matches("sounds/[a-z]+[.]wav|sunrise/(8|1[0-5]|17|18|19|20)[.]mp3")) {
                        throw new IllegalArgumentException("Unbekannte Tondatei");
                    }
                    prepare(context, path, (float) Math.min(1, Math.max(0, track.getDouble(1))));
                }
                if (list.length()==2 && mix.optBoolean("layers",false)) {
                    weights.set(1,0f);
                    varyAmbience(rampStart, rampEnd, list.getJSONArray(1).getString(0).endsWith("nachtigall.wav"));
                }
                // Ein leerer Mix ist ausdrücklich lautlos. Der Dienst darf ihn nicht durch Meer ersetzen.
                silent = list.length() == 0;
                int minutes = mix.optInt("backup", 0);
                if (minutes > 0 && minutes <= 15) {
                    long due = (floor == DAWN_FLOOR ? rampEnd : rampStart) + minutes * 60000L;
                    backup = new Runnable() {
                        public void run() {
                            synchronized (AlarmSound.class) {
                                if (backup != this) return;
                                // Gleicher Naturklang, statt der bisherigen Zusatzmelodie.
                                if (silent) {
                                    play(context, "sounds/meer.wav", target, System.currentTimeMillis(), System.currentTimeMillis() + 30_000, 0.3);
                                } else {
                                    boost((float) Math.min(1, target * 1.25));
                                }
                                AlarmLog.add(context, "Naturton verstärkt", "Nature sound boosted");
                            }
                        }
                    };
                    handler.postDelayed(backup, Math.max(0, due - System.currentTimeMillis()));
                }
                if (silent) return true;
            } else {
                prepare(context, asset, 1f);
            }
            player = tracks.get(0);
        } catch (Exception e) {
            stopPlayer();
            return false;
        }
        final double max = Math.max(0.05, Math.min(1, target));
        final double span = Math.max(1, rampEnd - rampStart);
        final float first = level(max, (System.currentTimeMillis() - rampStart) / span, floor);
        try {
            setLevels(first);
            for (MediaPlayer track : tracks) track.start();
            if (!tracks.isEmpty()) requestFocus(context);
        } catch (IllegalStateException e) {
            stopPlayer();
            return false;
        }

        // Leise beginnen und gleichmäßig (in Dezibel) lauter werden, bis rampEnd erreicht ist
        ramp = new Runnable() {
            @Override
            public void run() {
                if (player == null || ramp != this) return;
                double p = (System.currentTimeMillis() - rampStart) / span;
                float f = level(max, p, floor);
                try {
                    setLevels(f);
                } catch (IllegalStateException ignored) {
                    return;
                }
                if (p < 1) handler.postDelayed(this, span > 120_000 && p < .8 ? 1_000L : STEP_MS);
            }
        };
        handler.postDelayed(ramp, STEP_MS);
        return true;
    }

    // Sanft vom aktuellen Pegel aus verstärken. stopPlayer entfernt auch diese Rampe.
    private static void boost(float target) {
        if (ramp != null) handler.removeCallbacks(ramp);
        final float initial = lastLevel;
        final long start = android.os.SystemClock.uptimeMillis();
        ramp = new Runnable() {
            @Override public void run() {
                synchronized (AlarmSound.class) {
                    if (player == null || ramp != this) return;
                    float p = Math.min(1f,(android.os.SystemClock.uptimeMillis()-start)/3000f);
                    try { setLevels(initial + (target-initial)*p*p*(3-2*p)); }
                    catch (IllegalStateException ignored) { return; }
                    if (p < 1) handler.postDelayed(this,80);
                }
            }
        };
        handler.post(ramp);
    }

    private static float level(double max, double p, double floor) {
        return (float) Math.max(0.0005, Math.min(1, max * curve(p, floor)));
    }

    /** Ton aus; klingelt gerade der Wecker ohne Seite, endet auch dieser Dienst. */
    static void stop() {
        // Erst den Dienst abmelden, dann den Ton beenden: Sonst hält dessen Wächter die Stille für einen Ausfall
        // und startet den Ton neu.
        AlarmService.soundStopped();
        stopPlayer();
        abandonFocus();
    }

    /**
     * Musik oder Podcast pausieren, solange der Ton läuft. Der Weckton spielt auch ohne Fokus (etwa im Telefonat)
     * und wird bei Fokusverlust nicht leiser. Freigabe erst in stop(), damit ein Tonwechsel keine Musik kurz anspielt.
     */
    private static synchronized void requestFocus(Context context) {
        if (focus != null) return;
        try {
            audio = context.getApplicationContext().getSystemService(android.media.AudioManager.class);
            if (audio == null) return;
            focus = new android.media.AudioFocusRequest.Builder(android.media.AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                    .setAudioAttributes(ALARM)
                    .setOnAudioFocusChangeListener(change -> { })
                    .build();
            audio.requestAudioFocus(focus);
        } catch (RuntimeException ignored) {
            focus = null;
        }
    }

    private static synchronized void abandonFocus() {
        if (focus == null) return;
        try {
            if (audio != null) audio.abandonAudioFocusRequest(focus);
        } catch (RuntimeException ignored) {
        }
        focus = null;
    }

    private static synchronized void stopPlayer() {
        if (ambience != null) handler.removeCallbacks(ambience);
        ambience = null;
        if (ramp != null) handler.removeCallbacks(ramp);
        ramp = null;
        if (backup != null) handler.removeCallbacks(backup);
        backup = null;
        silent = false;
        for (MediaPlayer track : tracks) track.release();
        tracks.clear();
        weights.clear();
        player = null;
    }

    private static void prepare(Context context, String asset, float weight) throws java.io.IOException {
        // Kompatibilität mit bereits gestellten Weckern aus 1.0.20, die noch den entfernten Ton referenzieren.
        if ("sunrise/17.mp3".equals(asset)) asset = "sunrise/10.mp3";
        if ("sunrise/backup.mp3".equals(asset)) asset = "sounds/meer.wav";
        MediaPlayer mp = new MediaPlayer();
        tracks.add(mp);
        weights.add(weight);
        mp.setAudioAttributes(ALARM);
        if ("custom".equals(asset) && customFile(context).exists()) {
            mp.setDataSource(customFile(context).getAbsolutePath());
        } else {
            String path = "custom".equals(asset) ? "sounds/meer.wav" : asset;
            try (AssetFileDescriptor fd = context.getAssets().openFd("www/" + path)) {
                mp.setDataSource(fd.getFileDescriptor(), fd.getStartOffset(), fd.getLength());
            }
        }
        mp.setLooping(true);
        mp.prepare();
    }

    private static synchronized void setLevels(float volume) {
        lastLevel = volume;
        for (int i = 0; i < tracks.size(); i++) {
            float gain = volume * weights.get(i);
            tracks.get(i).setVolume(gain, gain);
        }
    }

    /** Vibration als Wecker, damit sie auch bei lautlos durchkommt. */
    @SuppressWarnings("deprecation")
    static void vibrate(Context context, boolean on) {
        Vibrator vibrator;
        if (Build.VERSION.SDK_INT >= 31) {
            VibratorManager manager = context.getSystemService(VibratorManager.class);
            vibrator = manager == null ? null : manager.getDefaultVibrator();
        } else {
            vibrator = context.getSystemService(Vibrator.class);
        }
        if (vibrator == null || !vibrator.hasVibrator()) return;
        if (!on) {
            vibrator.cancel();
            return;
        }
        VibrationEffect effect = VibrationEffect.createWaveform(new long[]{0, 700, 500, 700, 1600}, 0);
        if (Build.VERSION.SDK_INT >= 33) {
            vibrator.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM));
        } else {
            vibrator.vibrate(effect, ALARM);
        }
    }

    /**
     * Eigener Ton im geräteverschlüsselten Speicher, damit er auch vor dem ersten Entsperren klingeln kann.
     * Eine Datei aus älteren Versionen wird beim ersten Zugriff nach dem Entsperren übernommen.
     */
    static File customFile(Context context) {
        File file = new File(context.createDeviceProtectedStorageContext().getFilesDir(), "eigener-ton");
        if (!file.exists() && AlarmScheduler.unlocked(context)) {
            File old = new File(context.getFilesDir(), "eigener-ton");
            if (old.exists() && !old.renameTo(file)) {
                try (java.io.FileInputStream in = new java.io.FileInputStream(old);
                     java.io.FileOutputStream out = new java.io.FileOutputStream(file)) {
                    byte[] buffer = new byte[65536];
                    int n;
                    while ((n = in.read(buffer)) > 0) out.write(buffer, 0, n);
                } catch (java.io.IOException ignored) {
                }
            }
        }
        return file;
    }
}
