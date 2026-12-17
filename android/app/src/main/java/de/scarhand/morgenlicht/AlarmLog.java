package de.scarhand.morgenlicht;

import android.content.Context;
import android.content.SharedPreferences;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * Weckprotokoll: die letzten Ereignisse rund um den Wecker mit Uhrzeit, nur auf dem Gerät gespeichert.
 * Damit lässt sich nachsehen, ob Android den Wecker ausgelöst hat und ob der Ton lief.
 */
final class AlarmLog {
    private static final int MAX_LINES = 60;

    private AlarmLog() {
    }

    static synchronized void add(Context context, String german, String english) {
        try {
            String text = "de".equals(Locale.getDefault().getLanguage()) ? german : english;
            String line = new SimpleDateFormat("dd.MM. HH:mm:ss", Locale.ROOT).format(new Date()) + "  " + text.replace('\n', ' ');
            SharedPreferences p = prefs(context);
            String[] old = p.getString("lines", "").split("\n");
            int end = old.length;
            // Gleiches Ereignis direkt hintereinander (z. B. mehrfach gestellt) nur einmal aufheben
            if (end > 0 && old[end - 1].endsWith("  " + text)) end--;
            StringBuilder out = new StringBuilder();
            for (int i = Math.max(0, end - (MAX_LINES - 1)); i < end; i++) {
                if (!old[i].isEmpty()) out.append(old[i]).append('\n');
            }
            // commit: Der Eintrag soll auch dann da sein, wenn Android die App gleich danach beendet
            p.edit().putString("lines", out + line).commit();
        } catch (RuntimeException ignored) {
            // Das Protokoll darf den Wecker nie stören
        }
    }

    static String read(Context context) {
        return prefs(context).getString("lines", "");
    }

    static String time(long ms) {
        return new SimpleDateFormat("dd.MM. HH:mm", Locale.ROOT).format(new Date(ms));
    }

    private static SharedPreferences prefs(Context context) {
        return context.createDeviceProtectedStorageContext().getSharedPreferences("alarm_log", Context.MODE_PRIVATE);
    }
}
