package de.scarhand.morgenlicht;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Update-Funktion: fragt die neueste Version unter GitHub-Releases ab (Scarhand1988/Morgenlicht),
 * lädt SunriseClock.apk herunter und übergibt sie dem Android-Installer.
 * Android fragt vor dem Installieren immer selbst nach; die Einstellungen der App bleiben erhalten.
 */
final class Updater {
    private static final String LATEST = "https://api.github.com/repos/Scarhand1988/Morgenlicht/releases/latest";
    /** Ohne API: github.com leitet auf das neueste Release weiter (kein Abfrage-Limit wie bei der API). */
    private static final String LATEST_PAGE = "https://github.com/Scarhand1988/Morgenlicht/releases/latest";
    private static final String DOWNLOAD = "https://github.com/Scarhand1988/Morgenlicht/releases/download/";
    private static final String APK_NAME = "SunriseClock.apk";
    private static final long AUTO_INTERVAL = 12 * 3600_000L;
    static final String ACTION_INSTALLED = "de.scarhand.morgenlicht.UPDATE_STATUS";

    private static final ExecutorService worker = Executors.newSingleThreadExecutor();
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static boolean busy;

    private Updater() {
    }

    /** Beim App-Start: höchstens alle 12 Stunden still nachsehen, nur bei neuer Version nachfragen. */
    static void autoCheck(Activity activity) {
        if (AlarmScheduler.protectWake(activity)) return;
        SharedPreferences p = activity.getSharedPreferences("update", Context.MODE_PRIVATE);
        long now = System.currentTimeMillis();
        if (now - p.getLong("lastCheck", 0) < AUTO_INTERVAL) return;
        p.edit().putLong("lastCheck", now).apply();
        check(activity, false);
    }

    /** "Nach Updates suchen": meldet auch, wenn alles aktuell ist oder keine Verbindung besteht. */
    static void check(Activity activity, boolean manual) {
        if (AlarmScheduler.protectWake(activity)) {
            if (manual) toast(activity, german() ? "Update nach dem Wecken möglich" : "Update after your alarm");
            return;
        }
        if (busy) return;
        busy = true;
        boolean german = german();
        if (manual) toast(activity, german ? "Suche nach Updates …" : "Checking for updates …");
        worker.execute(() -> {
            Release release = null;
            String reason = null;
            try {
                release = fetchLatest();
            } catch (Exception e) {
                reason = why(e);
            }
            if (release == null) {
                // Die GitHub-API erlaubt ohne Anmeldung nur 60 Abfragen pro Stunde und Internet-Adresse.
                // Im Mobilfunk teilen sich viele Handys eine Adresse, dann antwortet sie mit 403.
                // Darum zweiter Weg über die normale Release-Seite.
                try {
                    release = fetchLatestPage();
                } catch (Exception e) {
                    reason = (reason == null ? "" : reason + " / ") + why(e);
                }
            }
            final Release found = release;
            final String why = reason;
            main.post(() -> {
                busy = false;
                if (AlarmScheduler.protectWake(activity) || activity.isFinishing() || activity.isDestroyed()) return;
                long installed = installedVersion(activity);
                if (found == null) {
                    if (manual) toast(activity, (german ? "Keine Verbindung zu GitHub. Bitte später erneut versuchen."
                            : "Could not reach GitHub. Please try again later.") + (why == null ? "" : " (" + why + ")"));
                } else if (found.version > installed && !AlarmService.running()) {
                    offer(activity, found);
                } else if (manual && !AlarmService.running()) {
                    toast(activity, german ? "Du hast schon die neueste Version (1.0." + installed + ")."
                            : "You already have the latest version (1.0." + installed + ").");
                }
            });
        });
    }

    private static void offer(Activity activity, Release release) {
        boolean german = german();
        new AlertDialog.Builder(activity)
                .setTitle(german ? "Update verfügbar" : "Update available")
                .setMessage(german
                        ? "Sunrise Clock 1.0." + release.version + " ist da (du hast 1.0." + installedVersion(activity) + ").\n\n"
                          + "Dein gestellter Wecker und deine Einstellungen bleiben erhalten."
                        : "Sunrise Clock 1.0." + release.version + " is available (you have 1.0." + installedVersion(activity) + ").\n\n"
                          + "Your alarm and settings are kept.")
                .setPositiveButton(german ? "Jetzt installieren" : "Install now", (d, w) -> install(activity, release))
                .setNegativeButton(german ? "Später" : "Later", null)
                .show();
    }

    static void history(Activity activity) {
        boolean de = german();
        new AlertDialog.Builder(activity)
            .setTitle((de ? "Installiert · " : "Installed · ") + "1.0." + installedVersion(activity))
            .setMessage(de ? "Diese Fassung · Gerätecheck, Nachtuhr, Klangspuren und Updatefortschritt\n\n1.0.32 · Kaminfeuer am Regenfenster\n\n1.0.25 · Wecktests für Android 14 und 16"
                    : "This build · Device check, night clock, audio layers and update progress\n\n1.0.32 · Fireplace by the rainy window\n\n1.0.25 · Alarm tests for Android 14 and 16")
            .setPositiveButton("OK",null).show();
    }

    // Nur einen tatsächlich installierten Versionswechsel melden, nie den Download.
    static void reportInstall(Activity activity) {
        SharedPreferences p = activity.getSharedPreferences("update", Context.MODE_PRIVATE);
        long version = installedVersion(activity);
        long before = p.getLong("installed",0);
        long target = p.getLong("target",0);
        p.edit().putLong("installed",version).apply();
        if (version <= 0 || (version != target && version != p.getLong("replaced",0)
                && (before == 0 || version <= before))) return;
        boolean de = german();
        String message = "Sunrise Clock 1.0." + version + (de ? " installiert." : " installed.");
        if (target == version) {
            String weekly = AlarmScheduler.ringPrefs(activity).getString("weekly","");
            long expected = p.getLong("expected",0);
            boolean same = weekly.equals(p.getString("weeklyBefore", ""))
                    && (expected == AlarmScheduler.plannedEnd(activity)
                        || (expected > 0 && expected <= System.currentTimeMillis() && AlarmScheduler.hasWeekly(activity)
                            && AlarmScheduler.plannedEnd(activity) > System.currentTimeMillis()));
            if (!same) message += de ? " Weckzeiten bitte prüfen." : " Check alarm times.";
            else if (expected > 0) message += de ? " Weckplan erhalten." : " Schedule retained.";
        }
        p.edit().remove("replaced").remove("target").remove("expected").remove("weeklyBefore").apply();
        toast(activity,message);
    }

    private static void install(Activity activity, Release release) {
        if (AlarmScheduler.protectWake(activity)) {
            toast(activity, german() ? "Wecker aktiv" : "Alarm active");
            return;
        }
        boolean german = german();
        // Einmalig nötig: Android muss der App erlauben, Updates zu installieren
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.getPackageManager().canRequestPackageInstalls()) {
            new AlertDialog.Builder(activity)
                    .setTitle(german ? "Erlaubnis nötig" : "Permission needed")
                    .setMessage(german
                            ? "Erlaube im nächsten Schritt „Aus dieser Quelle zulassen“. Danach zurück zur App und „Nach Updates suchen“ antippen."
                            : "In the next step, turn on “Allow from this source”. Then come back and tap “Check for updates”.")
                    .setPositiveButton(german ? "Weiter" : "Continue", (d, w) -> {
                        try {
                            activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                    Uri.parse("package:" + activity.getPackageName())));
                        } catch (RuntimeException ignored) {
                        }
                    })
                    .setNegativeButton(german ? "Abbrechen" : "Cancel", null)
                    .show();
            return;
        }
        if (busy) return;
        busy = true;
        android.widget.ProgressBar bar = new android.widget.ProgressBar(activity,null,android.R.attr.progressBarStyleHorizontal);
        bar.setIndeterminate(true);
        bar.setMax(100);
        String title = german ? "Update wird geladen" : "Downloading update";
        AlertDialog dialog = new AlertDialog.Builder(activity).setTitle(title).setView(bar)
                .setPositiveButton(german ? "Ausblenden" : "Hide",null).show();
        Context app = activity.getApplicationContext();
        worker.execute(() -> {
            String error = null;
            try {
                downloadAndInstall(app, release, percent -> main.post(() -> {
                    if (activity.isDestroyed() || activity.isFinishing() || !dialog.isShowing()) return;
                    bar.setIndeterminate(false);
                    bar.setProgress(percent);
                    dialog.setTitle(title + " · " + percent + " %");
                }));
            } catch (Exception e) {
                error = why(e);
            }
            final String failed = error;
            main.post(() -> {
                busy = false;
                if (activity.isDestroyed() || activity.isFinishing()) return;
                dialog.dismiss();
                if (failed == null) {
                    toast(app, german ? "Download fertig. Installation in Android bestätigen." : "Downloaded. Confirm installation in Android.");
                } else if (!AlarmScheduler.protectWake(activity)) {
                    new AlertDialog.Builder(activity).setTitle(german ? "Download fehlgeschlagen" : "Download failed")
                            .setMessage(failed)
                            .setPositiveButton(german ? "Erneut versuchen" : "Retry", (d,w) -> install(activity,release))
                            .setNegativeButton(german ? "Abbrechen" : "Cancel",null).show();
                }
            });
        });
    }

    /** Lädt die APK direkt in eine Installations-Sitzung; Android zeigt danach seinen Bestätigungsdialog. */
    private static void downloadAndInstall(Context context, Release release, java.util.function.IntConsumer progress) throws Exception {
        PackageInstaller installer = context.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(context.getPackageName());
        int id = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            HttpURLConnection connection = open(release.apkUrl);
            try (InputStream in = connection.getInputStream();
                 OutputStream out = session.openWrite(APK_NAME, 0, connection.getContentLengthLong())) {
                byte[] buffer = new byte[65536];
                int n;
                long size = connection.getContentLengthLong(), written = 0;
                int previous = -1;
                while ((n = in.read(buffer)) > 0) {
                    if (AlarmScheduler.protectWake(context)) throw new IllegalStateException(german() ? "Wecker aktiv" : "Alarm active");
                    out.write(buffer, 0, n);
                    written += n;
                    if (size > 0) {
                        int percent = (int)Math.min(100, written * 100 / size);
                        if (percent > previous) progress.accept(percent);
                        previous = percent;
                    }
                }
                if (written == 0 || (size > 0 && written != size)) throw new java.io.EOFException("APK");
                if (AlarmScheduler.protectWake(context)) throw new IllegalStateException(german() ? "Wecker aktiv" : "Alarm active");
                session.fsync(out);
            } finally {
                connection.disconnect();
            }
            Intent status = new Intent(context, UpdateReceiver.class).setAction(ACTION_INSTALLED);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT
                    | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
            PendingIntent pending = PendingIntent.getBroadcast(context, 41, status, flags);
            SharedPreferences p = context.getSharedPreferences("update", Context.MODE_PRIVATE);
            p.edit().putLong("target",release.version)
                    .putLong("expected",AlarmScheduler.plannedEnd(context))
                    .putString("weeklyBefore",AlarmScheduler.ringPrefs(context).getString("weekly","")).commit();
            if (AlarmScheduler.protectWake(context)) throw new IllegalStateException(german() ? "Wecker aktiv" : "Alarm active");
            session.commit(pending.getIntentSender());
        } catch (Exception e) {
            installer.abandonSession(id);
            throw e;
        }
    }

    private static Release fetchLatest() throws Exception {
        HttpURLConnection connection = open(LATEST);
        connection.setRequestProperty("Accept", "application/vnd.github+json");
        String body;
        try (InputStream in = connection.getInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int n;
            while ((n = in.read(buffer)) > 0) out.write(buffer, 0, n);
            body = out.toString("UTF-8");
        } finally {
            connection.disconnect();
        }
        JSONObject json = new JSONObject(body);
        // Tag "apk-1.0.13": die letzte Zahl ist die Versionsnummer (versionCode) der APK
        String tag = json.optString("tag_name", "");
        long version = Long.parseLong(tag.substring(tag.lastIndexOf('.') + 1));
        JSONArray assets = json.getJSONArray("assets");
        for (int i = 0; i < assets.length(); i++) {
            JSONObject asset = assets.getJSONObject(i);
            if (APK_NAME.equals(asset.optString("name"))) {
                return new Release(version, asset.getString("browser_download_url"));
            }
        }
        throw new IllegalStateException("no apk");
    }

    /** Neueste Version über die Weiterleitung von github.com (…/releases/tag/apk-1.0.N), ohne API. */
    private static Release fetchLatestPage() throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(LATEST_PAGE).openConnection();
        connection.setConnectTimeout(15_000);
        connection.setReadTimeout(30_000);
        connection.setInstanceFollowRedirects(false);
        connection.setRequestProperty("User-Agent", "SunriseClock-Android");
        String location;
        try {
            int code = connection.getResponseCode();
            location = connection.getHeaderField("Location");
            if (code < 300 || code >= 400 || location == null) throw new IllegalStateException("HTTP " + code);
        } finally {
            connection.disconnect();
        }
        String tag = location.substring(location.lastIndexOf('/') + 1);
        if (!tag.matches("apk-1\\.0\\.\\d+")) throw new IllegalStateException("Tag " + tag);
        long version = Long.parseLong(tag.substring(tag.lastIndexOf('.') + 1));
        return new Release(version, DOWNLOAD + tag + "/" + APK_NAME);
    }

    private static HttpURLConnection open(String url) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(15_000);
        connection.setReadTimeout(30_000);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("User-Agent", "SunriseClock-Android");
        int code = connection.getResponseCode();
        if (code != HttpURLConnection.HTTP_OK) {
            connection.disconnect();
            throw new IllegalStateException("HTTP " + code);
        }
        return connection;
    }

    @SuppressWarnings("deprecation")
    static long installedVersion(Context context) {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode;
        } catch (PackageManager.NameNotFoundException e) {
            return 0;
        }
    }

    private static String why(Exception e) {
        return e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
    }

    static boolean german() {
        return "de".equals(Locale.getDefault().getLanguage());
    }

    static void toast(Context context, String text) {
        Toast.makeText(context, text, Toast.LENGTH_LONG).show();
    }

    private static final class Release {
        final long version;
        final String apkUrl;

        Release(long version, String apkUrl) {
            this.version = version;
            this.apkUrl = apkUrl;
        }
    }
}
