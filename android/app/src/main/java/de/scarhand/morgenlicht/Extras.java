package de.scarhand.morgenlicht;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Freiwillige Extras rund um den Wecker: Aufsteh-Kontrolle, Abend-Check, Termine, Frost, Lampen, Widget.
 * Alles ist ab Werk aus. Ein Fehler hier darf das Wecken nie stören: Aufrufe aus dem Weckablauf fangen alles ab.
 */
final class Extras {
    private static final String FILE = "sunrise-extras.json";
    /** Netz und Lampen laufen nie auf dem Haupt-Thread und nie im Weg des Weckers. */
    static final ExecutorService IO = Executors.newCachedThreadPool();
    static final Handler MAIN = new Handler(Looper.getMainLooper());

    private Extras() {
    }

    /** Hintergrundarbeit eines Receivers. Android wird spätestens nach 8 Sekunden freigegeben, sonst gälte die App als hängend. */
    static void async(BroadcastReceiver.PendingResult result, Runnable work) {
        AtomicBoolean done = new AtomicBoolean();
        Runnable finish = () -> { if (done.compareAndSet(false, true)) result.finish(); };
        MAIN.postDelayed(finish, 8_000L);
        IO.execute(() -> {
            try { work.run(); } finally { finish.run(); }
        });
    }

    static boolean german() {
        return "de".equals(Locale.getDefault().getLanguage());
    }

    /** Einstellungen, außerhalb des Backups (enthält den Schlüssel der Hue Bridge). Vor dem ersten Entsperren leer. */
    static synchronized JSONObject read(Context context) {
        return AlarmScheduler.unlocked(context) ? IntelligenceStore.read(context, FILE) : new JSONObject();
    }

    static synchronized boolean write(Context context, JSONObject data) {
        return AlarmScheduler.unlocked(context) && IntelligenceStore.write(context, FILE, data);
    }

    interface Change {
        void apply(JSONObject data) throws JSONException;
    }

    /** Lesen, ändern und schreiben in einem Schritt, damit sich Hintergrundarbeit und Oberfläche nicht überschreiben. */
    static synchronized boolean edit(Context context, Change change) {
        JSONObject data = read(context);
        try {
            change.apply(data);
            return write(context, data);
        } catch (JSONException | RuntimeException error) {
            return false;
        }
    }

    /** Schalter und Auswahl aus der Oberfläche. Unbekannte oder ungültige Werte werden nicht übernommen. */
    static boolean save(Context context, JSONObject in) {
        boolean ok = edit(context, data -> {
            if (in.has("awake")) data.put("awake", oneOf(in.getInt("awake"), 0, 3, 5, 10, 15));
            if (in.has("evening")) {
                String time = in.getString("evening");
                data.put("evening", AlarmScheduler.minuteOf(time, -1) < 0 ? "" : time);
                // Die Vorhersage wird nur beim Abend-Check geholt
                if (data.getString("evening").isEmpty()) data.put("frost", 0);
            }
            if (in.has("first")) data.put("first", in.getBoolean("first"));
            if (in.has("morning")) data.put("morning", in.getBoolean("morning"));
            if (in.has("prep")) data.put("prep", Math.max(15, Math.min(240, in.getInt("prep"))));
            if (in.has("frost")) data.put("frost", oneOf(in.getInt("frost"), 0, 10, 15, 20, 30));
            if (in.has("calendars")) {
                JSONArray ids = in.getJSONArray("calendars"), safe = new JSONArray();
                for (int i = 0; i < ids.length() && i < 50; i++) if (ids.getString(i).matches("[0-9]{1,18}")) safe.put(ids.getString(i));
                data.put("calendars", safe);
            }
            JSONObject lamps = data.optJSONObject("hue");
            if (lamps != null) {
                if (in.has("lampsOn")) lamps.put("on", in.getBoolean("lampsOn") && !lamps.optString("group").isEmpty());
                if (in.has("lampsLevel")) lamps.put("level", Math.max(10, Math.min(100, in.getInt("lampsLevel"))));
                if (in.has("lampsAfter")) lamps.put("after", in.getBoolean("lampsAfter"));
            }
        });
        if (ok) apply(context);
        return ok;
    }

    private static int oneOf(int value, int fallback, int... allowed) {
        for (int a : allowed) if (a == value) return value;
        return fallback;
    }

    /** Gespeicherte Einstellungen in Kraft setzen; auch nach Neustart, App-Update und Zeitänderung. */
    static void apply(Context context) {
        try {
            if (AlarmScheduler.unlocked(context)) AwakeCheck.setMinutes(context, read(context).optInt("awake"));
            EveningCheck.register(context);
            AlarmWidget.update(context);
        } catch (RuntimeException error) {
            AlarmLog.add(context, "Extras nicht bereit: " + error, "Extras not ready: " + error);
        }
    }

    static void restore(Context context) {
        try {
            AwakeCheck.restore(context);
        } catch (RuntimeException error) {
            AlarmLog.add(context, "Aufsteh-Kontrolle nicht wiederhergestellt: " + error, "Wake check not restored: " + error);
        }
        apply(context);
    }
}
