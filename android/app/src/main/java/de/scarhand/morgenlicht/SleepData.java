package de.scarhand.morgenlicht;

import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageManager;
import android.health.connect.HealthConnectException;
import android.health.connect.HealthConnectManager;
import android.health.connect.HealthPermissions;
import android.health.connect.ReadRecordsRequestUsingFilters;
import android.health.connect.ReadRecordsResponse;
import android.health.connect.TimeInstantRangeFilter;
import android.health.connect.datatypes.SleepSessionRecord;
import android.os.Build;
import android.os.OutcomeReceiver;

import androidx.annotation.RequiresApi;

import org.json.JSONException;
import org.json.JSONObject;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Map;
import java.util.TreeMap;
import java.util.function.Consumer;

/**
 * Schlafdauer aus Health Connect (ab Android 14), gemessen von einer Uhr oder Schlaf-App. Nur lesen, nur anzeigen:
 * Nichts davon wird gespeichert, und es verändert keine Weckzeit.
 */
final class SleepData {
    private SleepData() {
    }

    static boolean supported(Context context) {
        return Build.VERSION.SDK_INT >= 34 && context.getSystemService(Context.HEALTHCONNECT_SERVICE) != null;
    }

    static boolean allowed(Context context) {
        return supported(context) && context.checkSelfPermission("android.permission.health.READ_SLEEP") == PackageManager.PERMISSION_GRANTED;
    }

    static void request(Activity activity) {
        if (supported(activity)) activity.requestPermissions(new String[]{"android.permission.health.READ_SLEEP"}, 4);
    }

    /** {"last":Minuten,"average":Minuten,"nights":n} – ohne Daten nights = 0, bei Fehler {"problem":true} */
    static void read(Context context, Consumer<JSONObject> done) {
        if (!allowed(context)) return;
        load(context, done);
    }

    @RequiresApi(34)
    private static void load(Context context, Consumer<JSONObject> done) {
        ZoneId zone = ZoneId.systemDefault();
        LocalDate today = LocalDate.now(zone);
        Instant from = today.minusDays(7).atStartOfDay(zone).toInstant();
        HealthConnectManager manager = context.getSystemService(HealthConnectManager.class);
        manager.readRecords(new ReadRecordsRequestUsingFilters.Builder<>(SleepSessionRecord.class)
                .setTimeRangeFilter(new TimeInstantRangeFilter.Builder().setStartTime(from).setEndTime(Instant.now()).build()).build(),
                Extras.IO, new OutcomeReceiver<ReadRecordsResponse<SleepSessionRecord>, HealthConnectException>() {
            @Override public void onResult(ReadRecordsResponse<SleepSessionRecord> response) {
                // Je Tag des Aufwachens die längste Sitzung: Mehrere Quellen für dieselbe Nacht zählen nicht doppelt
                Map<LocalDate, Long> nights = new TreeMap<>();
                for (SleepSessionRecord r : response.getRecords()) {
                    nights.merge(r.getEndTime().atZone(zone).toLocalDate(), Duration.between(r.getStartTime(), r.getEndTime()).toMinutes(), Math::max);
                }
                long sum = 0;
                for (long minutes : nights.values()) sum += minutes;
                try {
                    Long last = nights.get(today);
                    done.accept(new JSONObject().put("nights", nights.size()).put("last", last == null ? 0 : last)
                            .put("average", nights.isEmpty() ? 0 : sum / nights.size()));
                } catch (JSONException ignored) {
                }
            }
            @Override public void onError(HealthConnectException error) {
                try { done.accept(new JSONObject().put("problem", true)); } catch (JSONException ignored) { }
            }
        });
    }
}
