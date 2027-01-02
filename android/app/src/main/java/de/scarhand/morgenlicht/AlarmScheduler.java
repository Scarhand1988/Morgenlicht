package de.scarhand.morgenlicht;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.UserManager;
import android.text.format.DateFormat;

import java.io.File;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

/**
 * Plant die zwei Systemalarme der App: Lichtbeginn und Weckzeit.
 * Die Zeiten stehen zusätzlich in den Einstellungen, damit sie nach einem Neustart neu geplant werden können.
 */
final class AlarmScheduler {
    static final String ACTION = "de.scarhand.morgenlicht.ALARM";
    static final String EXTRA_PHASE = "alarm_phase";
    static final String ACTION_OFF = "de.scarhand.morgenlicht.OFF";
    // Eigener Kanal mit normaler Wichtigkeit (ohne Ton): Nur so zeigt Android das Symbol oben in der Statusleiste.
    // "Lautlose" Benachrichtigungen blendet das Pixel dort standardmäßig aus.
    private static final String STATUS_CHANNEL = "wecker_symbol";
    private static final String OLD_STATUS_CHANNEL = "wecker_status";
    static final int STATUS_ID = 8;
    private static final String PREFS = "alarm";
    /** Ton, Lautstärke, Schlummerzeit und Folgetermin für den Wecker ohne Seite (auch vor dem ersten Entsperren). */
    private static final String RING_PREFS = "ring";
    private static final int CODE_LIGHT = 11, CODE_RING = 12, CODE_SHOW = 13, CODE_OFF = 14, CODE_GUARD = 15, CODE_RECHECK = 16;
    /** Sicherheitsnetz: so lange nach der Weckzeit prüft ein zweiter Alarm, ob es wirklich klingelt. */
    static final long GUARD_DELAY_MS = 90_000L;
    static final String EXTRA_END = "alarm_end";
    /** Solange es klingelt, steht immer ein Alarm in spätestens 5 Minuten bereit, falls Android den Weck-Dienst beendet. */
    private static final long GUARD_RING_MS = 5 * 60_000L;
    /** So lange vor dem ursprünglichen Lichtbeginn wird ein wegen Urlaub verschobener Wecker noch einmal geprüft. */
    private static final long RECHECK_MS = 10 * 60_000L;

    private AlarmScheduler() {
    }

    static synchronized boolean schedule(Context context, long start, long end) {
        long now = System.currentTimeMillis();
        AlarmManager manager = context.getSystemService(AlarmManager.class);
        try {
            if (manager == null || end <= now || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                    && !manager.canScheduleExactAlarms())) {
                throw new IllegalStateException("Exact alarm unavailable");
            }
            cancelAlarms(context);
            register(context, manager, start, end, now);
            if (start > 0) {
                WakeHistory.dismissed(context);
                selectSound(context, end);
                SharedPreferences ring = ringPrefs(context);
                int day = java.time.Instant.ofEpochMilli(end).atZone(java.time.ZoneId.systemDefault()).getDayOfWeek().getValue();
                int vol = ring.getInt(day >= 6 ? "weekend" : "weekday", -1);
                if (vol >= 0) ring.edit().putFloat("volume", vol / 100f).apply();
                ring.edit().putInt("used",0).putInt("autoSnoozes",0).apply();
            }
            SharedPreferences saved = prefs(context);
            long plannedAt = saved.getLong("end", 0) == end ? saved.getLong("plannedAt", now) : now;
            SharedPreferences.Editor edit = saved.edit().putLong("plannedAt", plannedAt).remove("failed")
                    .putLong("start", start).putLong("end", end)
                    .putString("zone", java.time.ZoneId.systemDefault().getId());
            // Wer den übersprungenen Tag (oder einen früheren) wieder stellt, hebt das Überspringen auf.
            // Sonst schiebt die nächste Einstellungsänderung den Wecker erneut hinter diesen Tag.
            long skipDay = saved.getLong("skipDay", 0);
            if (skipDay != 0 && localDay(end) <= skipDay) edit.remove("skipDay");
            edit.apply();
        } catch (RuntimeException error) {
            try { cancelAlarms(context); } catch (RuntimeException ignored) {}
            prefs(context).edit().clear().putBoolean("failed", true).apply();
            try { clearNotices(context); } catch (RuntimeException ignored) {}
            AlarmLog.add(context, "Wecker nicht gestellt: " + error, "Alarm not set: " + error);
            return false;
        }
        AlarmLog.add(context, "Gestellt auf " + AlarmLog.time(end), "Set for " + AlarmLog.time(end));
        try {
            boolean dawn = start > 0 && start <= now && start < end;
            if (!dawn) clearNotices(context);
            if (!dawn || !alarmNoticeActive(context)) showStatus(context, start, end);
        } catch (RuntimeException error) {
            AlarmLog.add(context, "Hinweis fehlt", "Notification unavailable");
        }
        AlarmWidget.update(context);
        return true;
    }

    private static void register(Context context, AlarmManager manager, long start, long end, long now) {
        PendingIntent show = PendingIntent.getActivity(context, CODE_SHOW,
                new Intent(context, MainActivity.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        // Weckzeit: als Wecker beim System angemeldet (zeigt das Wecker-Symbol, funktioniert auch im Ruhezustand)
        manager.setAlarmClock(new AlarmManager.AlarmClockInfo(end, show), pending(context, CODE_RING, "ring"));

        // Sicherheitsnetz: 90 Sekunden nach der Weckzeit ein zweiter, unabhängiger Alarm. Klingelt dann nichts
        // (Dienst abgestürzt, Ton gescheitert, Alarm verschluckt), startet er den Weckton selbst.
        // Ausschalten, Schlummern und neues Stellen melden ihn wieder ab.
        PendingIntent guard = guardIntent(context, end);
        try {
            manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, end + GUARD_DELAY_MS, guard);
        } catch (SecurityException e) {
            manager.setAlarmClock(new AlarmManager.AlarmClockInfo(end + GUARD_DELAY_MS, show), guard);
        }

        // Lichtbeginn: exakt, wenn erlaubt, sonst ebenfalls als Wecker
        if (start > now && start < end) {
            PendingIntent light = pending(context, CODE_LIGHT, "light");
            boolean exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || manager.canScheduleExactAlarms();
            if (exact) manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, start, light);
            else manager.setAlarmClock(new AlarmManager.AlarmClockInfo(start, show), light);
        }
        if (start > 0) {
            try {
                registerRecheck(context, manager, end, now);
            } catch (RuntimeException | org.json.JSONException error) {
                AlarmLog.add(context, "Urlaubsprüfung nicht geplant: " + error, "Vacation check not scheduled: " + error);
            }
        }
    }

    /**
     * Die Automatik hat diesen Termin wegen eines Urlaubseintrags nach hinten gelegt: kurz vor dem ursprünglichen
     * Lichtbeginn noch einmal im Kalender nachsehen. Wurde der Urlaub gelöscht, gilt wieder die alte Weckzeit.
     */
    private static void registerRecheck(Context context, AlarmManager manager, long end, long now) throws org.json.JSONException {
        org.json.JSONObject weekly = weekly(context), auto = weeklyRules(context).optJSONObject("auto");
        if (auto == null || !auto.optBoolean("calendar")) return;
        long base = autoBase(auto);
        if (localDay(end) != localDay(base) || end <= base || now >= base - 60_000L) return;
        long at = Math.max(now + 5_000L, base - Math.max(0, weekly.optInt("lead", 0)) * 60_000L - RECHECK_MS);
        manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending(context, CODE_RECHECK, "recheck"));
    }

    /** Ursprüngliche Weckzeit eines automatisch verschobenen Termins. */
    private static long autoBase(org.json.JSONObject auto) {
        int base = minuteOf(auto.optString("base"), -1);
        if (base < 0) throw new IllegalArgumentException("base");
        return java.time.LocalDate.parse(auto.optString("date")).atTime(base / 60, base % 60)
                .atZone(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli();
    }

    /** Ergebnis der Urlaubsprüfung. Nicht lesbar (gesperrt, Berechtigung entzogen) zählt wie "kein Urlaub". */
    static synchronized void recheckAuto(Context context) {
        try {
            org.json.JSONObject auto = weeklyRules(context).optJSONObject("auto");
            if (auto == null || !auto.optBoolean("calendar")) return;
            java.time.LocalDate date = java.time.LocalDate.parse(auto.optString("date"));
            FamilyCalendar.Days days = unlocked(context) ? IntelligenceStore.days(context, date, date) : null;
            if (days != null && days.known() && days.vacation.contains(date)) {
                AlarmLog.add(context, "Urlaub bestätigt, Weckzeit bleibt", "Vacation confirmed, alarm time kept");
                return;
            }
            if (System.currentTimeMillis() < autoBase(auto)) revertAuto(context, auto);
        } catch (RuntimeException | org.json.JSONException error) {
            AlarmLog.add(context, "Urlaubsprüfung gescheitert: " + error, "Vacation check failed: " + error);
        }
    }

    private static void revertAuto(Context context, org.json.JSONObject auto) throws org.json.JSONException {
        String date = auto.optString("date"), from = auto.optString("time"), to = auto.optString("base");
        org.json.JSONObject weekly = withoutAuto(weekly(context));
        // Die Seite merkt sich den verschobenen Termin noch. autoReverted verhindert, dass sie ihn wieder einsetzt.
        ringPrefs(context).edit().putString("weekly", weekly.toString()).putString("autoReverted", date).commit();
        long[] next = nextFromWeekly(context, System.currentTimeMillis());
        if (next == null) return;
        long[] after = nextFromWeekly(context, next[1] + 60_000L);
        ringPrefs(context).edit().putLong("nextStart", after == null ? 0 : after[0])
                .putLong("nextEnd", after == null ? 0 : after[1]).apply();
        AlarmLog.add(context, "Urlaub nicht mehr bestätigt, wieder " + to, "Vacation no longer confirmed, back to " + to);
        logAuto(context, date, from, to, "reverted");
        schedule(context, next[0], next[1]);
    }

    private static org.json.JSONObject withoutAuto(org.json.JSONObject weekly) throws org.json.JSONException {
        org.json.JSONObject rules = weekly.optJSONObject("rules");
        if (rules != null) rules.remove("auto");
        return weekly;
    }

    /** Datum, dessen automatische Anpassung die App nachts zurückgenommen hat (leer: keines). */
    static String autoReverted(Context context) {
        return ringPrefs(context).getString("autoReverted", "");
    }

    /** Protokoll der Automatik: die letzten 30 Anpassungen, neueste zuletzt. */
    static synchronized void logAuto(Context context, String date, String from, String to, String reason) {
        if (date == null || !date.matches("\\d{4}-\\d{2}-\\d{2}") || parseTime(from) == null || parseTime(to) == null
                || reason == null || !reason.matches("[a-z]{1,20}")) return;
        try {
            org.json.JSONArray old = autoChanges(context), out = new org.json.JSONArray();
            for (int i = Math.max(0, old.length() - 29); i < old.length(); i++) out.put(old.get(i));
            out.put(new org.json.JSONObject().put("at", System.currentTimeMillis()).put("date", date)
                    .put("from", from).put("to", to).put("reason", reason));
            ringPrefs(context).edit().putString("autoLog", out.toString()).apply();
            AlarmLog.add(context, "Automatik " + date + ": " + from + " → " + to, "Automatic " + date + ": " + from + " → " + to);
        } catch (org.json.JSONException ignored) {
        }
    }

    static org.json.JSONArray autoChanges(Context context) {
        try {
            return new org.json.JSONArray(ringPrefs(context).getString("autoLog", "[]"));
        } catch (org.json.JSONException ignored) {
            return new org.json.JSONArray();
        }
    }

    /**
     * Während des Klingelns regelmäßig aufgerufen: Beendet Android den Weck-Dienst, klingelt dieser Alarm weiter.
     * Ausschalten und Schlummern melden ihn wie den ersten Sicherheits-Alarm ab.
     */
    static synchronized void keepGuard(Context context) {
        long end = plannedEnd(context), now = System.currentTimeMillis();
        AlarmManager manager = context.getSystemService(AlarmManager.class);
        if (manager == null || end <= 0 || end > now) return;
        try {
            manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, now + GUARD_RING_MS, guardIntent(context, end));
        } catch (RuntimeException error) {
            AlarmLog.add(context, "Sicherheits-Alarm nicht gestellt: " + error, "Safety alarm not set: " + error);
        }
    }

    // Dieselbe lokale Tagesnummer wie in SunrisePlan.resolve, auch ohne laufende WebView.
    private static void selectSound(Context context, long end) {
        SharedPreferences r = ringPrefs(context);
        try {
            org.json.JSONArray cycle = new org.json.JSONObject(r.getString("weekly", "{}")).optJSONArray("cycle");
            if (cycle == null || cycle.length() == 0) return;
            long day = java.time.Instant.ofEpochMilli(end).atZone(java.time.ZoneId.systemDefault()).toLocalDate().toEpochDay();
            r.edit().putString("asset", cycle.getString((int) Math.floorMod(day, (long) cycle.length()))).apply();
        } catch (org.json.JSONException ignored) { /* Ältere Konfiguration behält ihren Ton. */ }
    }

    /**
     * Alle Hinweise der App entfernen, bevor ein neuer kommt. Ab Android 16 fasst das System zwei Hinweise einer App
     * zu einer Gruppe zusammen und öffnet dann den Weckbildschirm bei gesperrtem Handy nicht mehr.
     * Darum steht immer nur einer da: "Wecker gestellt" oder der Wecker selbst.
     */
    static void clearNotices(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        manager.cancel(STATUS_ID);
        manager.cancel(AlarmService.NOTIFICATION_ID);
        manager.cancel(AwakeCheck.NOTICE_ID);
    }

    static Notification.Action offAction(Context context) {
        boolean german = "de".equals(Locale.getDefault().getLanguage());
        PendingIntent off = PendingIntent.getBroadcast(context, CODE_OFF,
                new Intent(context, AlarmReceiver.class).setAction(ACTION_OFF),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new Notification.Action.Builder(null, hasWeekly(context) ? (german ? "Nächsten überspringen" : "Skip next")
                : (german ? "Ausschalten" : "Turn off"), off).build();
    }

    /** „Wecker gestellt“ nach einem anderen Hinweis wieder zeigen. */
    static synchronized void refreshStatus(Context context) {
        SharedPreferences p = prefs(context);
        long end = p.getLong("end", 0);
        if (end <= System.currentTimeMillis() || AlarmService.running() || alarmNoticeActive(context)) return;
        clearNotices(context);
        showStatus(context, p.getLong("start", 0), end);
    }

    private static boolean alarmNoticeActive(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return false;
        for (android.service.notification.StatusBarNotification n : manager.getActiveNotifications()) {
            if (n.getId() == AlarmService.NOTIFICATION_ID) return true;
        }
        return false;
    }

    /**
     * Kleines Wecker-Symbol oben in der Statusleiste, solange der Wecker gestellt ist.
     * Leise Benachrichtigung ohne Ton; Antippen öffnet die App. Der Knopf lässt nur den nächsten Termin aus;
     * ohne Wiederholung meldet er den Wecker ab.
     */
    static void showStatus(Context context, long start, long end) {
        // Eine offene Frage „Bist du wirklich wach?“ geht vor und bleibt der einzige Hinweis
        if (start > 0 && AwakeCheck.asking(context)) {
            AwakeCheck.show(context);
            return;
        }
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        boolean german = "de".equals(Locale.getDefault().getLanguage());
        NotificationChannel channel = new NotificationChannel(STATUS_CHANNEL,
                german ? "Wecker gestellt" : "Alarm set", NotificationManager.IMPORTANCE_DEFAULT);
        channel.setDescription(german ? "Zeigt oben ein Symbol, solange der Wecker gestellt ist"
                : "Shows an icon at the top while the alarm is set");
        channel.setShowBadge(false);
        channel.setSound(null, null);
        channel.enableVibration(false);
        manager.createNotificationChannel(channel);
        manager.deleteNotificationChannel(OLD_STATUS_CHANNEL);

        String time = DateFormat.getTimeFormat(context).format(new Date(end));
        String text = dayWord(end, german) + " " + (german ? "um " : "at ") + time;
        if (start > 0 && start < end) {
            text += german ? " · Licht ab " : " · light from ";
            text += DateFormat.getTimeFormat(context).format(new Date(start));
        }

        org.json.JSONObject auto = weeklyRules(context).optJSONObject("auto");
        if (start > 0 && auto != null && java.time.Instant.ofEpochMilli(end).atZone(java.time.ZoneId.systemDefault())
                .toLocalDate().toString().equals(auto.optString("date"))) {
            text += (german ? " · Automatik, sonst " : " · automatic, otherwise ") + auto.optString("base");
        }

        PendingIntent open = PendingIntent.getActivity(context, CODE_SHOW,
                new Intent(context, MainActivity.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification notification = new Notification.Builder(context, STATUS_CHANNEL)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle(german ? "Wecker gestellt" : "Alarm set")
                .setContentText(text)
                .setCategory(Notification.CATEGORY_STATUS)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setContentIntent(open)
                .addAction(offAction(context))
                .build();
        try {
            manager.notify(STATUS_ID, notification);
        } catch (RuntimeException ignored) {
            // Ohne Benachrichtigungs-Erlaubnis bleibt das System-Wecker-Symbol von setAlarmClock
        }
    }

    private static String dayWord(long ms, boolean german) {
        Calendar a = Calendar.getInstance();
        Calendar b = Calendar.getInstance();
        b.setTimeInMillis(ms);
        if (a.get(Calendar.YEAR) == b.get(Calendar.YEAR) && a.get(Calendar.DAY_OF_YEAR) == b.get(Calendar.DAY_OF_YEAR))
            return german ? "Heute" : "Today";
        a.add(Calendar.DAY_OF_YEAR, 1);
        if (a.get(Calendar.YEAR) == b.get(Calendar.YEAR) && a.get(Calendar.DAY_OF_YEAR) == b.get(Calendar.DAY_OF_YEAR))
            return german ? "Morgen" : "Tomorrow";
        return new SimpleDateFormat("EEEE", german ? Locale.GERMAN : Locale.ENGLISH).format(new Date(ms));
    }

    static synchronized void cancel(Context context) {
        AwakeCheck.clear(context);
        WakeHistory.dismissed(context);
        AlarmLog.add(context, "Ausgeschaltet, kein Wecker mehr gestellt", "Turned off, no alarm set");
        cancelAlarms(context);
        clear(context);
    }

    /** Bis zu dieser Verspätung klingelt ein verpasster Wecker nach einem Neustart noch. */
    private static final long LATE_RING_MS = 15 * 60_000L;

    /**
     * Nach Neustart, App-Update oder Zeitänderung: gespeicherte Zeiten erneut planen.
     * War das Handy zur Weckzeit aus, klingelt es kurz danach noch; später wird der nächste Termin gestellt.
     */
    static synchronized void restore(Context context) {
        SharedPreferences p = prefs(context);
        long start = p.getLong("start", 0), end = p.getLong("end", 0), now = System.currentTimeMillis();
        java.time.ZoneId zone = java.time.ZoneId.systemDefault();
        String previous = p.getString("zone", "");
        if (end > 0 && !previous.isEmpty() && !previous.equals(zone.getId())) {
            SharedPreferences r = ringPrefs(context);
            r.edit().remove("nextStart").remove("nextEnd").apply();
            if (start > 0) {
                // Vor der Zeitsynchronisation kann die Uhr beim Booten vor den
                // Planungszeitpunkt zurückfallen. Dann den lokalen Termin erhalten.
                java.time.ZoneId oldZone = java.time.ZoneId.of(previous);
                long plannedAt = p.getLong("plannedAt", 0);
                if (now < plannedAt) {
                    long target = java.time.Instant.ofEpochMilli(end).atZone(oldZone)
                            .withZoneSameLocal(zone).toInstant().toEpochMilli();
                    if (target > now) {
                        if (schedule(context, target - (end - start), target)) {
                            p.edit().putLong("plannedAt", plannedAt).apply();
                        }
                        return;
                    }
                }
                long[] next = nextFromWeekly(context, Math.max(now, skipUntil(context) - 1));
                if (next != null) {
                    schedule(context, next[0], next[1]);
                    return;
                }
                long local = localDeadline(end, now, oldZone, zone);
                schedule(context, local - (end - start), local);
                return;
            }
        }
        if (end > now) schedule(context, start, end);
        else repair(context, true);
    }

    static long localDeadline(long end, long now, java.time.ZoneId previous, java.time.ZoneId zone) {
        java.time.LocalTime time = java.time.Instant.ofEpochMilli(end).atZone(previous).toLocalTime();
        java.time.LocalDate date = java.time.Instant.ofEpochMilli(now).atZone(zone).toLocalDate();
        long local = date.atTime(time).atZone(zone).toInstant().toEpochMilli();
        return local > now ? local : date.plusDays(1).atTime(time).atZone(zone).toInstant().toEpochMilli();
    }

    /** Liegt die gestellte Weckzeit in der Vergangenheit, ohne dass es klingelt: Wecker wurde verpasst. */
    static void repair(Context context, boolean ringIfRecent) {
        long end = plannedEnd(context), now = System.currentTimeMillis();
        if (end <= 0 || end > now || AlarmService.running() || AlarmSound.audible()) return;
        AlarmLog.add(context, "Verpasst: " + AlarmLog.time(end), "Missed: " + AlarmLog.time(end));
        if (ringIfRecent && now - end <= LATE_RING_MS) schedule(context, 0, now + 5_000L);
        else followUp(context);
    }

    static boolean hasWeekly(Context context) {
        return nextFromWeekly(context, System.currentTimeMillis()) != null;
    }

    /** Nur den nächsten Termin auslassen; ohne Wiederholung den Wecker ausschalten. */
    static synchronized void skipNext(Context context) {
        long skipped = plannedEnd(context);
        if (skipped <= 0) return;
        AwakeCheck.clear(context);
        long[] next = nextFromWeekly(context, Math.max(skipped, System.currentTimeMillis()));
        if (next == null) {
            cancel(context);
            return;
        }
        AlarmLog.add(context, "Nächster Termin übersprungen", "Next alarm skipped");
        long[] after = nextFromWeekly(context, next[1] + 60_000L);
        ringPrefs(context).edit().putLong("nextStart", after == null ? 0 : after[0])
                .putLong("nextEnd", after == null ? 0 : after[1]).apply();
        if (schedule(context, next[0], next[1])) {
            prefs(context).edit().putLong("skipDay", localDay(skipped)).apply();
        }
    }

    /** Lokale Tagesnummer (Tage seit 1970-01-01) eines Zeitpunkts in der aktuellen Zeitzone. */
    static long localDay(long ms) {
        return java.time.Instant.ofEpochMilli(ms).atZone(java.time.ZoneId.systemDefault()).toLocalDate().toEpochDay();
    }

    private static long skipUntil(Context context) {
        long day = prefs(context).getLong("skipDay", 0);
        return day == 0 ? 0 : java.time.LocalDate.ofEpochDay(day).plusDays(1)
                .atStartOfDay(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli();
    }

    /** {"start":ms,"end":ms} oder leer, wenn nichts geplant ist. */
    static synchronized String planJson(Context context) {
        SharedPreferences p = prefs(context);
        long end = p.getLong("end", 0);
        if (end > System.currentTimeMillis() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            AlarmManager manager = context.getSystemService(AlarmManager.class);
            if (manager == null || !manager.canScheduleExactAlarms()) {
                prefs(context).edit().clear().putBoolean("failed", true).apply();
                clearNotices(context);
                return "{\"failed\":true}";
            }
        }
        if (end <= 0) return p.getBoolean("failed", false) ? "{\"failed\":true}" : "{}";
        return "{\"start\":" + p.getLong("start", 0) + ",\"end\":" + end + ",\"skipUntil\":" + skipUntil(context) + "}";
    }

    private static void cancelAlarms(Context context) {
        AlarmManager manager = context.getSystemService(AlarmManager.class);
        if (manager == null) return;
        manager.cancel(pending(context, CODE_LIGHT, "light"));
        PendingIntent ring = pending(context, CODE_RING, "ring");
        manager.cancel(ring);
        ring.cancel();
        manager.cancel(guardIntent(context, 0));
        manager.cancel(pending(context, CODE_RECHECK, "recheck"));
    }

    private static PendingIntent guardIntent(Context context, long end) {
        Intent intent = new Intent(context, AlarmReceiver.class).setAction(ACTION)
                .putExtra(EXTRA_PHASE, "guard").putExtra(EXTRA_END, end);
        return PendingIntent.getBroadcast(context, CODE_GUARD, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    // Installation braucht einen Sicherheitsabstand; ein Dialog darf nicht erst bei Lichtbeginn erscheinen.
    static final long UPDATE_MARGIN_MS = 15 * 60_000L;

    static boolean protectWake(Context context) {
        SharedPreferences p = prefs(context);
        long now = System.currentTimeMillis(), end = p.getLong("end", 0);
        long start = p.getLong("start", 0);
        return AlarmService.running() || AwakeCheck.ringAt(context) > now || (end > 0 && now <= end + LATE_RING_MS
                && now >= (start > 0 ? Math.min(start, end) : end) - UPDATE_MARGIN_MS);
    }

    /** Prüft unseren PendingIntent separat; Android liefert global nur den frühesten Alarm. */
    static boolean hasRegisteredAlarm(Context context) {
        Intent intent = new Intent(context, AlarmReceiver.class).setAction(ACTION).putExtra(EXTRA_PHASE, "ring");
        return PendingIntent.getBroadcast(context, CODE_RING, intent,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_NO_CREATE) != null;
    }

    static long plannedEnd(Context context) {
        return prefs(context).getLong("end", 0);
    }

    private static void clear(Context context) {
        prefs(context).edit().clear().apply();
        clearNotices(context);
        AlarmWidget.update(context);
    }

    private static PendingIntent pending(Context context, int code, String phase) {
        Intent intent = new Intent(context, AlarmReceiver.class).setAction(ACTION).putExtra(EXTRA_PHASE, phase);
        return PendingIntent.getBroadcast(context, code, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /**
     * Ton-Einstellungen für das Klingeln ohne Seite und der nächste Wiederholungstermin.
     * nextEnd = 0: keine Wiederholung.
     */
    static void setRing(Context context, String asset, double volume, int snoozeMin, boolean vibrate, long nextStart, long nextEnd) {
        ringPrefs(context).edit()
                .putString("asset", asset == null || asset.isEmpty() ? "sounds/meer.wav" : asset)
                .putFloat("volume", (float) Math.max(0, Math.min(1, volume)))
                .putInt("snooze", Math.max(1, Math.min(60, snoozeMin)))
                .putBoolean("vibrate", vibrate)
                .putLong("nextStart", nextStart)
                .putLong("nextEnd", nextEnd)
                .apply();
    }

    static SharedPreferences ringPrefs(Context context) {
        return storage(context, RING_PREFS);
    }

    /** Schlummern ohne Seite: in ein paar Minuten noch einmal klingeln (ohne Licht). */
    static boolean canSnooze(Context context) {
        SharedPreferences r = ringPrefs(context);
        int limit = r.getInt("max", -1);
        return limit < 0 || r.getInt("used",0) < limit;
    }

    static synchronized boolean snoozeUntil(Context context, long until) {
        if (!canSnooze(context) || !schedule(context,0,until)) return false;
        SharedPreferences r = ringPrefs(context);
        r.edit().putInt("used",r.getInt("used",0)+1).apply();
        WakeHistory.snoozed(context);
        return true;
    }

    static boolean snooze(Context context) {
        int minutes = ringPrefs(context).getInt("snooze", 9);
        return snoozeUntil(context, System.currentTimeMillis() + minutes * 60_000L);
    }

    /** Wecker ohne Seite beendet: nächsten Wiederholungstermin anmelden, sonst alles abmelden. */
    static synchronized void followUp(Context context) {
        SharedPreferences r = ringPrefs(context);
        long nextStart = r.getLong("nextStart", 0), nextEnd = r.getLong("nextEnd", 0);
        long now = System.currentTimeMillis();
        long[] localPlan = nextFromWeekly(context, Math.max(now, plannedEnd(context)));
        if (localPlan != null) {
            nextStart = localPlan[0];
            nextEnd = localPlan[1];
        } else if (nextEnd <= now) {
            // Kein (gültiger) Folgetermin von der Seite: aus dem gespeicherten Wochenplan berechnen
            long[] p = nextFromWeekly(context, now + 60_000L);
            if (p != null) {
                nextStart = p[0];
                nextEnd = p[1];
            }
        }
        if (nextEnd > now) {
            // Gleich den übernächsten Termin vormerken, damit die Kette auch ohne geöffnete Seite nie abreißt
            long[] after = nextFromWeekly(context, nextEnd + 60_000L);
            r.edit().putLong("nextStart", after == null ? 0 : after[0]).putLong("nextEnd", after == null ? 0 : after[1]).apply();
            schedule(context, Math.max(nextStart, 0), nextEnd);
        } else {
            cancel(context);
        }
    }

    /**
     * Wochenplan der Seite für das Klingeln ohne Seite: {"wake":"06:00","days":[1,2],"times":{"1":"05:30"},"lead":20}.
     * days wie in JavaScript (0 = Sonntag). Leer oder null: einmaliger Wecker, keine Wiederholung.
     */
    static void setWeekly(Context context, String json) {
        String value = json == null ? "" : json;
        try {
            // Nachts zurückgenommene Anpassung nicht durch eine Seite mit altem Stand wieder einsetzen
            org.json.JSONObject weekly = new org.json.JSONObject(value), rules = weekly.optJSONObject("rules");
            org.json.JSONObject auto = rules == null ? null : rules.optJSONObject("auto");
            if (auto != null && autoReverted(context).equals(auto.optString("date"))) value = withoutAuto(weekly).toString();
        } catch (org.json.JSONException ignored) {
        }
        ringPrefs(context).edit().putString("weekly", value).apply();
    }

    private static org.json.JSONObject weekly(Context context) {
        try {
            return new org.json.JSONObject(ringPrefs(context).getString("weekly", "{}"));
        } catch (org.json.JSONException ignored) {
            return new org.json.JSONObject();
        }
    }

    /** Ausnahmen des Wochenplans (leer, wenn es keine gibt). */
    static org.json.JSONObject weeklyRules(Context context) {
        org.json.JSONObject rules = weekly(context).optJSONObject("rules");
        return rules == null ? new org.json.JSONObject() : rules;
    }

    static int minuteOf(String time, int fallback) {
        int[] hm = parseTime(time);
        return hm == null ? fallback : hm[0] * 60 + hm[1];
    }

    /** Nächste Weckzeit nach {@code after} aus dem Wochenplan, wie nextWake() der Seite; null ohne Wiederholung. */
    static long[] nextFromWeekly(Context context, long after) {
        String json = ringPrefs(context).getString("weekly", "");
        if (json == null || json.isEmpty()) return null;
        try {
            org.json.JSONObject w = new org.json.JSONObject(json);
            org.json.JSONArray days = w.optJSONArray("days");
            if (days == null || days.length() == 0) return null;
            boolean[] active = new boolean[7];
            for (int i = 0; i < days.length(); i++) {
                int d = days.getInt(i);
                if (d >= 0 && d < 7) active[d] = true;
            }
            org.json.JSONObject times = w.optJSONObject("times");
            String wake = w.optString("wake", "");
            int lead = Math.max(0, w.optInt("lead", 0));
            java.time.ZoneId zone = java.time.ZoneId.systemDefault();
            java.time.LocalDate first = java.time.Instant.ofEpochMilli(after).atZone(zone).toLocalDate();
            org.json.JSONObject rules = w.optJSONObject("rules");
            if (rules == null) rules = new org.json.JSONObject();
            String pause = rules.optString("pause", "");
            if (!pause.isEmpty()) {
                java.time.LocalDate resume = java.time.LocalDate.parse(pause).plusDays(1);
                if (resume.isAfter(first)) first = resume;
            }
            org.json.JSONObject auto = rules.optJSONObject("auto");
            java.util.Set<String> holidays = new java.util.HashSet<>();
            org.json.JSONArray dates = rules.optJSONArray("holidays");
            if (dates != null) for (int i = 0; i < dates.length(); i++) holidays.add(dates.getString(i));
            for (int offset = 0; offset <= 14 + 7 * holidays.size(); offset++) {
                java.time.LocalDate date = first.plusDays(offset);
                int day = date.getDayOfWeek().getValue() % 7; // 0 = Sonntag wie in JavaScript
                String key = date.toString();
                boolean once = key.equals(rules.optString("onceDate")) && parseTime(rules.optString("onceTime")) != null;
                if (key.equals(rules.optString("skip")) || (!once && (!active[day] || holidays.contains(key)))) continue;
                String value = times == null ? "" : times.optString(String.valueOf(day), "");
                // Anpassung der Automatik: nur an aktiven Tagen, nie gegen eine eigene Ausnahme (wie MorgenlichtZeit.nextWake)
                String shifted = auto != null && key.equals(auto.optString("date")) ? auto.optString("time") : "";
                int[] hm = parseTime(once ? rules.optString("onceTime") : parseTime(shifted) != null ? shifted : value);
                if (hm == null) hm = parseTime(wake);
                if (hm == null) continue;
                // Doppelte Stunde bei der Umstellung auf Winterzeit: die erste, wie die Seite (JavaScript Date).
                // Fehlende Stunde im Frühjahr: eine Stunde später, ebenfalls wie die Seite.
                long end = date.atTime(hm[0], hm[1]).atZone(zone).toInstant().toEpochMilli();
                if (end > after) return new long[]{end - lead * 60_000L, end};
            }
        } catch (org.json.JSONException | RuntimeException ignored) {
        }
        return null;
    }

    private static int[] parseTime(String value) {
        if (value == null || !value.matches("([01]\\d|2[0-3]):[0-5]\\d")) return null;
        return new int[]{Integer.parseInt(value.substring(0, 2)), Integer.parseInt(value.substring(3, 5))};
    }

    static boolean unlocked(Context context) {
        UserManager users = context.getSystemService(UserManager.class);
        return users == null || users.isUserUnlocked();
    }

    private static SharedPreferences prefs(Context context) {
        return storage(context, PREFS);
    }

    /**
     * Einstellungen im geräteverschlüsselten Speicher: Er ist schon vor dem ersten Entsperren lesbar,
     * damit der Wecker auch nach einem nächtlichen Neustart (z. B. System-Update) klingelt.
     * Alte Einstellungen aus dem normalen Speicher werden einmalig übernommen.
     */
    private static SharedPreferences storage(Context context, String name) {
        Context device = context.createDeviceProtectedStorageContext();
        // Nur die alte Weckzeit liegt evtl. noch im normalen Speicher ("ring" gab es dort nie)
        if (PREFS.equals(name) && unlocked(context)) {
            SharedPreferences moved = device.getSharedPreferences("migration", Context.MODE_PRIVATE);
            if (!moved.getBoolean(name, false)) {
                File old = new File(context.getDataDir(), "shared_prefs/" + name + ".xml");
                if (old.exists()) device.moveSharedPreferencesFrom(context, name);
                moved.edit().putBoolean(name, true).apply();
            }
        }
        return device.getSharedPreferences(name, Context.MODE_PRIVATE);
    }
}
