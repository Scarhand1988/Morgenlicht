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
    private static final Handler handler = new Handler(Looper.getMainLooper());
    private static Runnable ramp;

    private AlarmSound() {
    }

    /**
     * @param asset   Pfad unter assets/www (z. B. "sounds/meer.wav") oder "custom" für den eigenen Ton
     * @param target  Ziel-Lautstärke 0..1 (Regler in der App)
     * @param from    Start-Lautstärke 0..1
     * @param repeat  nach dem Schlummern schneller laut werden
     * @param preview Test: in 2 Sekunden auf 60 %
     */
    static synchronized boolean start(Context context, String asset, double target, double from, boolean repeat, boolean preview) {
        stop();
        MediaPlayer mp = new MediaPlayer();
        try {
            mp.setAudioAttributes(ALARM);
            File custom = customFile(context);
            if ("custom".equals(asset) && custom.exists()) {
                mp.setDataSource(custom.getAbsolutePath());
            } else {
                String path = "custom".equals(asset) ? "sounds/meer.wav" : asset;
                try (AssetFileDescriptor fd = context.getAssets().openFd("www/" + path)) {
                    mp.setDataSource(fd.getFileDescriptor(), fd.getStartOffset(), fd.getLength());
                }
            }
            mp.setLooping(true);
            mp.prepare();
        } catch (Exception e) {
            mp.release();
            return false;
        }
        player = mp;
        final float max = (float) Math.max(0.05, Math.min(1, target));
        final float start = (float) Math.max(0.01, Math.min(max, from));
        final long begin = System.currentTimeMillis();
        mp.setVolume(start, start);
        mp.start();

        // Leise beginnen und langsam lauter werden (wie in der Web-App)
        ramp = new Runnable() {
            @Override
            public void run() {
                if (player == null) return;
                double s = (System.currentTimeMillis() - begin) / 1000.0;
                double v;
                if (preview) v = s >= 2 ? max * 0.6 : start + (max * 0.6 - start) * s / 2;
                else if (repeat) v = s < 10 ? start + (max * 0.5 - start) * s / 10
                        : s < 60 ? max * 0.5 + max * 0.5 * (s - 10) / 50 : max;
                else v = s < 45 ? start + (max * 0.35 - start) * s / 45
                        : s < 180 ? max * 0.35 + max * 0.65 * (s - 45) / 135 : max;
                float f = (float) Math.max(0.01, Math.min(1, v));
                try {
                    player.setVolume(f, f);
                } catch (IllegalStateException ignored) {
                    return;
                }
                if (s < 181) handler.postDelayed(this, STEP_MS);
            }
        };
        handler.postDelayed(ramp, STEP_MS);
        return true;
    }

    static synchronized void stop() {
        if (ramp != null) handler.removeCallbacks(ramp);
        ramp = null;
        if (player != null) {
            try {
                player.stop();
            } catch (IllegalStateException ignored) {
            }
            player.release();
            player = null;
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

    static File customFile(Context context) {
        return new File(context.getFilesDir(), "eigener-ton");
    }
}
