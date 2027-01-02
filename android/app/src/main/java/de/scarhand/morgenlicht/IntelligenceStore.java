package de.scarhand.morgenlicht;

import android.content.Context;
import android.util.AtomicFile;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

/** Einstellungen und Tageswerte von Sunrise Intelligence: nur lokal, außerhalb des Android-Backups. */
final class IntelligenceStore {
    static final int MAX_CALENDARS = 5, MAX_TITLES = 5;

    private IntelligenceStore() {
    }

    private static final String FILE = "sunrise-intelligence.json";

    private static AtomicFile file(Context context, String name) {
        return new AtomicFile(new File(context.getNoBackupFilesDir(), name));
    }

    static JSONObject read(Context context) {
        return read(context, FILE);
    }

    static boolean write(Context context, JSONObject data) {
        return write(context, FILE, data);
    }

    static synchronized JSONObject read(Context context, String name) {
        try { return new JSONObject(new String(file(context, name).readFully(), StandardCharsets.UTF_8)); }
        catch (Exception ignored) { return new JSONObject(); }
    }

    static synchronized boolean write(Context context, String name, JSONObject data) {
        AtomicFile state = file(context, name);
        FileOutputStream out = null;
        try {
            out = state.startWrite();
            out.write(data.toString().getBytes(StandardCharsets.UTF_8));
            state.finishWrite(out);
            return true;
        } catch (Exception failure) {
            if (out != null) state.failWrite(out);
            return false;
        }
    }

    /** Gewählte Kalender. Bis 1.0.35 gab es genau einen ("calendar"); diese Wahl gilt nach dem Update weiter. */
    static List<String> calendars(JSONObject data) {
        List<String> out = new ArrayList<>();
        for (String id : strings(data.optJSONArray("calendars"), data.optString("calendar"))) {
            if (id.matches("[0-9]{1,18}") && !out.contains(id) && out.size() < MAX_CALENDARS) out.add(id);
        }
        return out;
    }

    static List<String> titles(JSONObject data) {
        List<String> out = new ArrayList<>();
        for (String title : strings(data.optJSONArray("titles"), data.optString("title"))) {
            String clean = title.trim();
            if (!clean.isEmpty() && clean.length() <= 80 && !out.contains(clean) && out.size() < MAX_TITLES) out.add(clean);
        }
        return out;
    }

    private static List<String> strings(JSONArray list, String single) {
        List<String> out = new ArrayList<>();
        if (list == null) out.add(single);
        else for (int i = 0; i < list.length(); i++) out.add(list.optString(i));
        return out;
    }

    static FamilyCalendar.Days days(Context context, LocalDate from, LocalDate to) {
        JSONObject data = read(context);
        return FamilyCalendar.days(context, calendars(data), titles(data), from, to);
    }
}
