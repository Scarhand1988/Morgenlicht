package de.scarhand.morgenlicht;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ContentUris;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.BatteryManager;
import android.provider.CalendarContract;
import android.text.format.DateFormat;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * Abend-Check: Wann klingelt es, wie lange ist das noch, lädt das Handy, was ist der erste Termin, gibt es Frost?
 * Er schlägt höchstens eine frühere Weckzeit vor. Gestellt wird sie erst, wenn der Nutzer sie in der App bestätigt.
 */
final class EveningCheck {
    static final String ACTION = "de.scarhand.morgenlicht.EVENING";
    static final String EXTRA_OPEN = "open_extras";
    private static final String CHANNEL = "abend";
    /** Vor 03:00 schlägt die App nichts vor: Solche Nächte plant man selbst. */
    private static final int EARLIEST = 180;
    private static final double FROST_BELOW = 1.0;

    private EveningCheck() {
    }

    static void register(Context context) {
        AlarmManager manager = context.getSystemService(AlarmManager.class);
        if (manager == null) return;
        PendingIntent intent = PendingIntent.getBroadcast(context, 45, new Intent(context, ExtrasReceiver.class).setAction(ACTION),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        // Vor dem ersten Entsperren sind die Einstellungen nicht lesbar; danach meldet BOOT_COMPLETED erneut
        if (!AlarmScheduler.unlocked(context)) return;
        int minute = AlarmScheduler.minuteOf(Extras.read(context).optString("evening"), -1);
        if (minute < 0) {
            manager.cancel(intent);
            return;
        }
        ZonedDateTime now = ZonedDateTime.now(), at = now.toLocalDate().atTime(minute / 60, minute % 60).atZone(now.getZone());
        if (!at.isAfter(now)) at = now.toLocalDate().plusDays(1).atTime(minute / 60, minute % 60).atZone(now.getZone());
        manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at.toInstant().toEpochMilli(), intent);
    }

    /** Nacht, um die es geht: bis 04:00 Uhr früh der laufende Tag, sonst morgen. */
    static LocalDate target() {
        return LocalTime.now().getHour() < 4 ? LocalDate.now() : LocalDate.now().plusDays(1);
    }

    /** Alles für Hinweis und Oberfläche. Liest nur, stellt nichts. */
    static JSONObject outlook(Context context) throws JSONException {
        JSONObject config = Extras.read(context), out = new JSONObject();
        ZoneId zone = ZoneId.systemDefault();
        LocalDate date = target();
        long now = System.currentTimeMillis(), end = AlarmScheduler.plannedEnd(context);
        boolean set = end > now && Instant.ofEpochMilli(end).atZone(zone).toLocalDate().equals(date);
        int alarm = set ? minute(end, zone) : -1, wanted = -1;
        String reason = "";
        out.put("date", date.toString()).put("alarm", set ? clock(alarm) : "").put("alarmAt", set ? end : 0);

        boolean first = config.optBoolean("first");
        if (first) {
            out.put("calendar", FamilyCalendar.allowed(context));
            JSONObject event = firstEvent(context, config, date, date.atStartOfDay(zone).toInstant().toEpochMilli());
            if (event != null) {
                out.put("event", event);
                int begin = minute(event.getLong("begin"), zone), need = begin - config.optInt("prep", 90);
                // Ohne gestellten Wecker nur bei Terminen am Vormittag vorschlagen
                if (set ? need < alarm : begin < 12 * 60) {
                    wanted = need;
                    reason = "first";
                }
            }
        }
        int earlier = config.optInt("frost");
        JSONObject weather = config.optJSONObject("weather");
        if (earlier > 0 && weather != null && date.toString().equals(weather.optString("date"))
                && now - weather.optLong("at") < 18 * 3600_000L) {
            double min = weather.optDouble("min", 99);
            out.put("temperature", min);
            if (min <= FROST_BELOW) {
                out.put("frost", true);
                int base = wanted >= 0 ? wanted : alarm;
                if (base >= 0) {
                    wanted = base - earlier;
                    reason = reason.isEmpty() ? "frost" : "both";
                }
            }
        }
        // Eine eigene Weckzeit oder Pause für diesen Tag ist schon eine Entscheidung
        JSONObject rules = AlarmScheduler.weeklyRules(context);
        boolean own = date.toString().equals(rules.optString("onceDate")) || date.toString().compareTo(rules.optString("pause")) <= 0;
        if (wanted >= 0 && !own) {
            int rounded = wanted / 5 * 5;
            long at = date.atTime(rounded / 60, rounded % 60).atZone(zone).toInstant().toEpochMilli();
            if (rounded >= EARLIEST && at > now + 30 * 60_000L) out.put("suggest", clock(rounded)).put("reason", reason);
            else out.put("tooEarly", true);
        }
        return out;
    }

    /** Nächster Termin mit Uhrzeit heute (für den Weckbildschirm) oder null. */
    static JSONObject upcomingToday(Context context) throws JSONException {
        JSONObject config = Extras.read(context);
        if (!config.optBoolean("morning")) return null;
        return firstEvent(context, config, LocalDate.now(), System.currentTimeMillis() - 5 * 60_000L);
    }

    /** Nur lesend, nur gewählte Kalender (ohne Auswahl: alle sichtbaren). Ganztägige, abgelehnte und abgesagte zählen nicht. */
    private static JSONObject firstEvent(Context context, JSONObject config, LocalDate date, long notBefore) throws JSONException {
        if (!FamilyCalendar.allowed(context)) return null;
        ZoneId zone = ZoneId.systemDefault();
        long from = Math.max(notBefore, date.atStartOfDay(zone).toInstant().toEpochMilli());
        long to = date.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli();
        Uri.Builder uri = CalendarContract.Instances.CONTENT_URI.buildUpon();
        ContentUris.appendId(uri, from);
        ContentUris.appendId(uri, to);
        JSONArray chosen = config.optJSONArray("calendars");
        List<String> ids = new ArrayList<>();
        for (int i = 0; chosen != null && i < chosen.length(); i++) ids.add(chosen.getString(i));
        String where = CalendarContract.Instances.ALL_DAY + "=0 AND " + (ids.isEmpty() ? CalendarContract.Instances.VISIBLE + "=1"
                : CalendarContract.Instances.CALENDAR_ID + " IN (" + String.join(",", Collections.nCopies(ids.size(), "?")) + ")");
        try (Cursor c = context.getContentResolver().query(uri.build(), new String[]{CalendarContract.Instances.TITLE,
                        CalendarContract.Instances.BEGIN, CalendarContract.Instances.SELF_ATTENDEE_STATUS, CalendarContract.Instances.STATUS},
                where, ids.isEmpty() ? null : ids.toArray(new String[0]), CalendarContract.Instances.BEGIN + " ASC")) {
            while (c != null && c.moveToNext()) {
                long begin = c.getLong(1);
                if (begin < from || begin >= to || c.getInt(2) == CalendarContract.Attendees.ATTENDEE_STATUS_DECLINED
                        || (!c.isNull(3) && c.getInt(3) == CalendarContract.Events.STATUS_CANCELED)) continue;
                String title = c.getString(0) == null ? "" : c.getString(0).trim();
                return new JSONObject().put("title", title.length() > 80 ? title.substring(0, 80) : title).put("begin", begin);
            }
        } catch (RuntimeException ignored) {
            // Kalender nicht lesbar: kein Termin statt eines falschen
        }
        return null;
    }

    private static int minute(long ms, ZoneId zone) {
        LocalTime time = Instant.ofEpochMilli(ms).atZone(zone).toLocalTime();
        return time.getHour() * 60 + time.getMinute();
    }

    private static String clock(int minute) {
        return String.format(Locale.ROOT, "%02d:%02d", minute / 60, minute % 60);
    }

    /** Abends im Hintergrund. Ohne Netz gibt es einfach keine Frostangabe. */
    static void run(Context context) {
        if (!AlarmScheduler.unlocked(context) || AlarmScheduler.protectWake(context)) return;
        Weather.refresh(context, target());
        JSONObject x;
        try {
            x = outlook(context);
        } catch (JSONException error) {
            return;
        }
        // Inzwischen klingelt es oder wird gerade nachgefragt: nichts überdecken
        if (AlarmScheduler.protectWake(context)) return;
        JSONObject event = x.optJSONObject("event");
        long end = x.optLong("alarmAt");
        if (end == 0 && event == null) return;
        boolean german = Extras.german();
        java.text.DateFormat time = DateFormat.getTimeFormat(context);
        List<String> lines = new ArrayList<>(), open = new ArrayList<>();
        if (end > 0) {
            long left = (end - System.currentTimeMillis()) / 60_000L;
            lines.add((german ? "Noch " : "In ") + left / 60 + (german ? " Std. " : " h ") + left % 60 + " min");
        }
        BatteryManager battery = context.getSystemService(BatteryManager.class);
        if (battery != null && !battery.isCharging()) {
            lines.add((german ? "Handy lädt nicht" : "Phone is not charging") + " ("
                    + battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) + " %)");
        }
        if (x.optBoolean("frost")) lines.add((german ? "Frost möglich: " : "Frost possible: ") + Math.round(x.optDouble("temperature")) + " °C");
        open.addAll(lines);
        if (event != null) {
            String at = time.format(new Date(event.optLong("begin")));
            lines.add((german ? "Erster Termin " : "First event ") + at + " " + event.optString("title"));
            open.add((german ? "Erster Termin " : "First event ") + at);
        }
        String suggest = x.optString("suggest");
        if (!suggest.isEmpty()) lines.add((german ? "Vorschlag: " : "Suggestion: ") + suggest);
        notify(context, end, end > 0 ? (german ? "Wecker um " : "Alarm at ") + time.format(new Date(end))
                : german ? "Es ist kein Wecker gestellt" : "No alarm is set", lines, open, suggest, german);
        AlarmLog.add(context, "Abend-Check gezeigt", "Evening check shown");
    }

    /**
     * Ersetzt den Hinweis „Wecker gestellt“ (gleiche Nummer), damit nie zwei Hinweise nebeneinander stehen.
     * Auf dem Sperrbildschirm steht der Termin ohne Titel, wenn Android private Inhalte verbirgt.
     */
    private static void notify(Context context, long end, String title, List<String> lines, List<String> open, String suggest, boolean german) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL, german ? "Abend-Check" : "Evening check", NotificationManager.IMPORTANCE_DEFAULT);
        channel.setDescription(german ? "Abends: nächster Wecker, erster Termin, Ladestand" : "In the evening: next alarm, first event, charging");
        manager.createNotificationChannel(channel);
        PendingIntent show = PendingIntent.getActivity(context, 46, new Intent(context, MainActivity.class)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra(EXTRA_OPEN, true),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder hidden = new Notification.Builder(context, CHANNEL).setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle(title).setContentText(String.join(" · ", open));
        Notification.Builder builder = new Notification.Builder(context, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm).setContentTitle(title)
                .setContentText(String.join(" · ", lines))
                .setStyle(new Notification.BigTextStyle().bigText(String.join("\n", lines)))
                .setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(hidden.build())
                .setOngoing(end > 0).setAutoCancel(end == 0).setContentIntent(show);
        if (!suggest.isEmpty()) builder.addAction(new Notification.Action.Builder(null, suggest + (german ? " ansehen" : " review"), show).build());
        if (end > 0) builder.addAction(AlarmScheduler.offAction(context));
        AlarmScheduler.clearNotices(context);
        try {
            manager.notify(AlarmScheduler.STATUS_ID, builder.build());
        } catch (RuntimeException ignored) {
        }
    }
}
