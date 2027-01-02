package de.scarhand.morgenlicht;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;

/**
 * Wann der Wecker klingelte, wie oft geschlummert und wann er ausgeschaltet wurde. Nur bei eingeschaltetem Lernen,
 * nur auf dem Gerät, höchstens 28 Tage. Ein Fehler hier darf das Wecken nie stören: Jeder Aufruf fängt alles ab.
 */
final class WakeHistory {
    private static final int DAYS = 28;

    private WakeHistory() {
    }

    private static SharedPreferences prefs(Context context) {
        return context.createDeviceProtectedStorageContext().getSharedPreferences("wake_history", Context.MODE_PRIVATE);
    }

    static synchronized void setEnabled(Context context, boolean enabled) {
        SharedPreferences p = prefs(context);
        if (!enabled) p.edit().clear().commit();
        else if (!p.getBoolean("on", false)) p.edit().putBoolean("on", true).apply();
    }

    static synchronized void clearDays(Context context) {
        prefs(context).edit().remove("pending").remove("days").commit();
    }

    /** Es klingelt. Nach dem Schlummern läuft derselbe Morgen weiter. */
    static synchronized void ringing(Context context, long planned) {
        try {
            SharedPreferences p = prefs(context);
            if (!p.getBoolean("on", false) || planned <= 0) return;
            ZonedDateTime at = Instant.ofEpochMilli(planned).atZone(ZoneId.systemDefault());
            String date = at.toLocalDate().toString();
            if (date.equals(new JSONObject(p.getString("pending", "{}")).optString("date"))) return;
            // Noch einmal geklingelt, weil die Aufsteh-Kontrolle ohne Antwort blieb: derselbe Morgen mit derselben Weckzeit
            for (JSONObject day : days(p, at.toLocalDate())) {
                if (!date.equals(day.optString("date"))) continue;
                day.remove("off");
                p.edit().putString("pending", day.toString()).apply();
                return;
            }
            int alarm = at.getHour() * 60 + at.getMinute();
            JSONObject rules = AlarmScheduler.weeklyRules(context), auto = rules.optJSONObject("auto");
            boolean shifted = auto != null && date.equals(auto.optString("date"));
            boolean manual = !shifted && date.equals(rules.optString("onceDate"));
            p.edit().putString("pending", new JSONObject().put("date", date).put("alarm", alarm).put("snoozes", 0)
                    .put("kind", shifted ? "auto" : manual ? "manual" : "plan")
                    .put("base", shifted ? AlarmScheduler.minuteOf(auto.optString("base"), alarm) : alarm).toString()).apply();
        } catch (JSONException | RuntimeException ignored) {
        }
    }

    static synchronized void snoozed(Context context) {
        try {
            SharedPreferences p = prefs(context);
            if (!p.contains("pending")) return;
            JSONObject x = new JSONObject(p.getString("pending", "{}"));
            p.edit().putString("pending", x.put("snoozes", x.optInt("snoozes") + 1).toString()).apply();
        } catch (JSONException | RuntimeException ignored) {
        }
    }

    /** Ohne Reaktion verstummt: kein Beleg dafür, wann jemand aufgestanden ist. */
    static synchronized void unanswered(Context context) {
        try {
            prefs(context).edit().remove("pending").apply();
        } catch (RuntimeException ignored) {
        }
    }

    /** Ausgeschaltet: Der Morgen ist abgeschlossen. */
    static synchronized void dismissed(Context context) {
        try {
            SharedPreferences p = prefs(context);
            if (!p.contains("pending")) return;
            JSONObject x = new JSONObject(p.getString("pending", "{}"));
            SharedPreferences.Editor edit = p.edit().remove("pending");
            ZonedDateTime now = ZonedDateTime.now();
            LocalDate today = now.toLocalDate();
            if (today.toString().equals(x.optString("date"))) {
                x.put("off", now.getHour() * 60 + now.getMinute());
                JSONArray out = new JSONArray();
                for (JSONObject day : days(p, today)) if (!today.toString().equals(day.optString("date"))) out.put(day);
                edit.putString("days", out.put(x).toString());
            }
            edit.apply();
        } catch (JSONException | RuntimeException ignored) {
        }
    }

    static synchronized JSONArray read(Context context) {
        try {
            return new JSONArray(days(prefs(context), LocalDate.now()));
        } catch (RuntimeException | JSONException ignored) {
            return new JSONArray();
        }
    }

    private static java.util.List<JSONObject> days(SharedPreferences p, LocalDate today) throws JSONException {
        java.util.List<JSONObject> out = new java.util.ArrayList<>();
        JSONArray all = new JSONArray(p.getString("days", "[]"));
        String oldest = today.minusDays(DAYS).toString();
        for (int i = 0; i < all.length(); i++) {
            JSONObject day = all.getJSONObject(i);
            if (day.optString("date").compareTo(oldest) >= 0) out.add(day);
        }
        return out;
    }
}
