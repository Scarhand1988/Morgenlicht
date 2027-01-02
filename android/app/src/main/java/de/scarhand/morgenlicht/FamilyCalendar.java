package de.scarhand.morgenlicht;

import android.Manifest;
import android.content.ContentUris;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.provider.CalendarContract;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.TreeSet;

/**
 * Liest eigene Urlaubstage aus den ausdrücklich gewählten Android-Kalendern (z. B. FamilyWall). Nur lesend.
 * Gezählt werden ausschließlich ganztägige Einträge mit genau einem der gewählten Titel.
 * Mehrtägige und wiederkehrende Einträge, Änderungen und Löschungen löst Android über "Instances" selbst auf.
 */
final class FamilyCalendar {
    /** Ergebnis einer Abfrage. {@code problem} ist leer, wenn die Angaben verlässlich sind. */
    static final class Days {
        final TreeSet<LocalDate> vacation = new TreeSet<>();
        String problem = "";
        boolean known() { return problem.isEmpty(); }
    }

    private FamilyCalendar() {
    }

    static boolean allowed(Context context) {
        return context.checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED;
    }

    /** Urlaubstage von {@code from} bis einschließlich {@code to}. Im Zweifel ein Problem melden, nie "kein Urlaub" raten. */
    static Days days(Context context, List<String> ids, List<String> titles, LocalDate from, LocalDate to) {
        Days result = new Days();
        if (ids.isEmpty() || titles.isEmpty()) {
            result.problem = "none";
            return result;
        }
        if (!allowed(context)) {
            result.problem = "permission";
            return result;
        }
        try {
            String marks = String.join(",", java.util.Collections.nCopies(ids.size(), "?"));
            String[] args = ids.toArray(new String[0]);
            int found = 0;
            try (Cursor c = context.getContentResolver().query(CalendarContract.Calendars.CONTENT_URI,
                    new String[]{CalendarContract.Calendars.SYNC_EVENTS, CalendarContract.Calendars.ACCOUNT_TYPE},
                    CalendarContract.Calendars._ID + " IN (" + marks + ")", args, null)) {
                while (c != null && c.moveToNext()) {
                    found++;
                    // Ausgeschaltete Synchronisierung: Der Kalender kann beliebig alt sein. Lokale Kalender brauchen keine.
                    if (c.getInt(0) == 0 && !CalendarContract.ACCOUNT_TYPE_LOCAL.equals(c.getString(1))) result.problem = "sync";
                }
            }
            if (found != ids.size()) result.problem = "missing";
            if (!result.known()) return result;

            // Ganztägige Einträge liegen in UTC: Ihr Datum gilt unverändert in jeder Zeitzone.
            long start = from.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli();
            long end = to.plusDays(1).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli();
            Uri.Builder uri = CalendarContract.Instances.CONTENT_URI.buildUpon();
            ContentUris.appendId(uri, start - 86_400_000L);
            ContentUris.appendId(uri, end + 86_400_000L);
            String[] columns = {CalendarContract.Instances.TITLE, CalendarContract.Instances.BEGIN, CalendarContract.Instances.END,
                    CalendarContract.Instances.SELF_ATTENDEE_STATUS, CalendarContract.Instances.STATUS};
            try (Cursor c = context.getContentResolver().query(uri.build(), columns,
                    CalendarContract.Instances.ALL_DAY + "=1 AND " + CalendarContract.Instances.CALENDAR_ID + " IN (" + marks + ")", args, null)) {
                if (c == null) {
                    result.problem = "read";
                    return result;
                }
                while (c.moveToNext()) {
                    String title = c.getString(0) == null ? "" : c.getString(0).trim();
                    if (titles.stream().noneMatch(title::equalsIgnoreCase)
                            || c.getInt(3) == CalendarContract.Attendees.ATTENDEE_STATUS_DECLINED
                            || (!c.isNull(4) && c.getInt(4) == CalendarContract.Events.STATUS_CANCELED)) continue;
                    LocalDate first = Instant.ofEpochMilli(c.getLong(1)).atZone(ZoneOffset.UTC).toLocalDate();
                    LocalDate after = Instant.ofEpochMilli(c.getLong(2)).atZone(ZoneOffset.UTC).toLocalDate();
                    for (LocalDate d = first.isBefore(from) ? from : first; d.isBefore(after) && !d.isAfter(to); d = d.plusDays(1)) {
                        result.vacation.add(d);
                    }
                }
            }
        } catch (RuntimeException error) {
            result.problem = "read";
            result.vacation.clear();
        }
        return result;
    }
}
