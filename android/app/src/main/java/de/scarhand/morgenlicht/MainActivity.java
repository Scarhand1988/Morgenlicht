package de.scarhand.morgenlicht;

import android.Manifest;
import android.app.Activity;
import android.app.AlarmManager;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.ContentUris;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.provider.CalendarContract;
import android.media.AudioManager;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.ServiceWorkerClientCompat;
import androidx.webkit.ServiceWorkerControllerCompat;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Calendar;
import java.util.Collections;
import java.util.TimeZone;

/**
 * App-Hülle für die Morgenlicht-Web-App. Die Web-Dateien liegen in der APK (assets/www)
 * und werden über eine https-Adresse ausgeliefert, damit Speicher, Klänge und Offline-Betrieb
 * wie im Browser funktionieren. Solange die App offen ist, bleibt das Display an.
 */
public class MainActivity extends Activity {

    private static final String HOST = "appassets.androidplatform.net";
    private static final String START = "https://" + HOST + "/assets/www/Morgenlicht.html";
    private static final int FILE_REQUEST = 1;
    private static final int CALENDAR_REQUEST = 2;
    private static final int NOTIFICATION_REQUEST = 3;
    /** Keine eigene Vorgabe des Fensters: Die Displayhelligkeit gehört dem System (auch adaptive Helligkeit). */
    private static final float BRIGHTNESS_SYSTEM = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;

    /**
     * Die App läuft im Vollbild und hält das Display nur während aktiver Weckansichten wach (FLAG_KEEP_SCREEN_ON).
     * Damit die Seite das erkennt und nicht vor fehlender Display-Sperre oder Browser-Tab warnt,
     * bekommt sie passende Schnittstellen für wakeLock, Vollbild und "als App geöffnet".
     */
    private static final String APP_BRIDGE =
            "(function(){try{"
            + "Object.defineProperty(navigator,'standalone',{configurable:true,value:true});"
            + "Element.prototype.requestFullscreen=function(){return Promise.resolve();};"
            + "class MorgenlichtSentinel extends EventTarget{"
            + "constructor(){super();this.type='screen';this.released=false;this.onrelease=null;}"
            + "async release(){if(this.released)return;this.released=true;"
            + "const e=new Event('release');if(typeof this.onrelease==='function')this.onrelease(e);this.dispatchEvent(e);}}"
            + "Object.defineProperty(navigator,'wakeLock',{configurable:true,"
            + "value:{request:async function(){return new MorgenlichtSentinel();}}});"
            + "}catch(e){}})();";

    // Privileged JS interfaces must never be exposed to a network document or script.
    // External source links are still opened in the normal browser.
    private WebResourceResponse interceptLocalOnly(Uri url) {
        WebResourceResponse local = loader.shouldInterceptRequest(url);
        if (local != null) return local;
        String scheme = url.getScheme();
        if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
            return new WebResourceResponse("text/plain", "UTF-8", 403, "Blocked",
                    Collections.emptyMap(), new java.io.ByteArrayInputStream(new byte[0]));
        }
        // Keep local file-chooser/blob functionality unchanged.
        return null;
    }

    private WebView web;
    private final android.content.BroadcastReceiver powerWatcher = new android.content.BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (web != null) web.evaluateJavascript("window.Sunrise&&document.getElementById('sunrise')?.contentWindow?.SunriseUI?.powerChanged()", null);
        }
    };
    private boolean watchingPower;


    @Override public boolean onKeyDown(int keyCode, android.view.KeyEvent event) {
        if ((keyCode == android.view.KeyEvent.KEYCODE_VOLUME_UP || keyCode == android.view.KeyEvent.KEYCODE_VOLUME_DOWN)
                && AlarmService.running() && AlarmScheduler.ringPrefs(this).getBoolean("keys",false)
                && AlarmScheduler.canSnooze(this) && web != null) {
            if (event.getRepeatCount() == 0) web.evaluateJavascript("window.snoozeAlarm?.()", null);
            return true;
        }
        return super.onKeyDown(keyCode,event);
    }
    private ExtrasBridge extras;
    private boolean backInProgress;
    private WebViewAssetLoader loader;
    private ValueCallback<Uri[]> fileCallback;
    /** Die App wurde vom Wecker geöffnet und die Seite soll Licht und Ton starten. */
    private boolean alarmLaunch;
    /**
     * Gründe, das Display wach zu halten (FLAG_KEEP_SCREEN_ON): Weckansicht oder Einschlaflicht der Seite,
     * Vorschau bzw. Einschlaflicht der V6-Oberfläche und – sofort, ohne auf die Seite zu warten – ein Start durch den Wecker.
     */
    private boolean stageAwake, previewAwake, alarmAwake;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        loader = new WebViewAssetLoader.Builder()
                .setDomain(HOST)
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        web = new WebView(this);
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
        }
        web.setBackgroundColor(0xFF101824);
        setContentView(web);
        android.content.IntentFilter powerFilter = new android.content.IntentFilter(Intent.ACTION_POWER_DISCONNECTED);
        powerFilter.addAction(Intent.ACTION_POWER_CONNECTED);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(powerWatcher, powerFilter, Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(powerWatcher, powerFilter);
        watchingPower = true;

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        // Die mitgelieferten V6-Dateien direkt aus der APK laden, nicht aus einem alten WebView-Cache.
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                // Neu geladene Seite (z. B. Sprachwechsel): Wünsche der alten Seite verfallen, der Weckerstart nicht.
                stageAwake = false;
                previewAwake = false;
                updateKeepScreenOn();
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return interceptLocalOnly(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if ("https".equals(url.getScheme()) && HOST.equals(url.getHost()) && url.getPath()!=null && url.getPath().startsWith("/assets/")) return false;
                if (!request.hasGesture()) return true;
                // Fremde Links (z. B. Quellen) im normalen Browser öffnen
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, url));
                } catch (ActivityNotFoundException ignored) {
                }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                try {
                    startActivityForResult(params.createIntent(), FILE_REQUEST);
                    return true;
                } catch (ActivityNotFoundException e) {
                    fileCallback = null;
                    return false;
                }
            }
        });

        if (WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_BASIC_USAGE)
                && WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_SHOULD_INTERCEPT_REQUEST)) {
            ServiceWorkerControllerCompat.getInstance().setServiceWorkerClient(new ServiceWorkerClientCompat() {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                    return interceptLocalOnly(request.getUrl());
                }
            });
        }

        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(web, APP_BRIDGE, Collections.singleton("https://" + HOST));
        }

        web.addJavascriptInterface(new CalendarBridge(), "MorgenlichtKalender");
        web.addJavascriptInterface(new IntelligenceBridge(this), "MorgenlichtIntelligence");
        web.addJavascriptInterface(new AlarmBridge(), "MorgenlichtAlarm");
        extras = new ExtrasBridge(this, script -> runOnUiThread(() -> {
            if (!isFinishing() && !isDestroyed()) web.evaluateJavascript(script, null);
        }));
        web.addJavascriptInterface(extras, "MorgenlichtExtras");
        Extras.restore(this);
        if (savedInstanceState == null && wantsExtras(getIntent())) extras.openPanel();
        alarmLaunch = savedInstanceState == null && getIntent().hasExtra(AlarmScheduler.EXTRA_PHASE);
        // Vom Wecker geöffnet: Display sofort wach halten, nicht erst, wenn die Seite fertig geladen hat
        alarmAwake = alarmLaunch;
        updateKeepScreenOn();
        if (!alarmLaunch) {
            if (AlarmScheduler.plannedEnd(this) > System.currentTimeMillis()) {
                // Gestellten Wecker erneut beim System anmelden: Nach "Stopp erzwingen" oder einer Datenwiederherstellung
                // kennt Android ihn sonst nicht mehr, obwohl die App ihn als gestellt anzeigt. Gleiche Zeiten: keine Änderung.
                AlarmScheduler.restore(this);
            } else {
                // Wecker verpasst (z. B. Handy war aus): nächsten Termin stellen, damit die Wiederholung weiterläuft
                AlarmScheduler.repair(this, false);
            }
        }

        hideSystemBars();

        if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) {
            web.loadUrl(START);
        }

        // Update-Suche nur bei normalem Öffnen, nie wenn der Wecker die App geöffnet hat
        if (savedInstanceState == null && !alarmLaunch && !AlarmService.running()) {
            Updater.reportInstall(this);
            Updater.autoCheck(this);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent.hasExtra(AlarmScheduler.EXTRA_PHASE)) {
            alarmLaunch = true;
            alarmAwake = true;
            updateKeepScreenOn();
            web.evaluateJavascript("window.morgenlichtAlarmLaunch&&window.morgenlichtAlarmLaunch()", null);
        } else if (wantsExtras(intent)) extras.openPanel();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_REQUEST) {
            if (fileCallback != null) {
                fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
                fileCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    /** Während Nachtansicht oder Weckbildschirm laufen, beendet die Zurück-Taste die App nicht. */
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        handleBack();
    }

    private void handleBack() {
        if (web == null || backInProgress || isFinishing()) return;
        backInProgress = true;
        web.evaluateJavascript(
                "(function(){var s=document.getElementById('stage');"
                        + "if(s&&!s.hidden)return true;"
                        + "return typeof window.morgenlichtBack==='function' && window.morgenlichtBack();})()",
                value -> {
                    backInProgress = false;
                    if (isFinishing() || isDestroyed() || "true".equals(value)) return;
                    moveTaskToBack(true);
                });
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        web.saveState(outState);
    }

    // Absichtlich kein web.onPause(): Die Seite soll weiterlaufen, auch wenn die App kurz verdeckt ist.

    @Override
    protected void onStop() {
        super.onStop();
        // Selbst verlassen (Ein/Aus-Taste, Startbildschirm): Der Weckerstart hält das Display nicht länger wach.
        // Weckansicht und Vorschau melden sich über die Seite selbst ab.
        alarmAwake = false;
        updateKeepScreenOn();
    }

    private void updateKeepScreenOn() {
        if (stageAwake || previewAwake || alarmAwake) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } else {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            // Ohne Weckansicht oder Vorschau bestimmt wieder das System die Helligkeit
            applyBrightness(BRIGHTNESS_SYSTEM);
        }
    }

    /**
     * Helligkeit nur dieses Fensters (0.01–1) oder Rückgabe an das System (negativ). Android wendet sie nur an,
     * solange die App vorn ist; die Systemeinstellung selbst bleibt unverändert. Kleine Schritte unter 1 % entfallen.
     */
    private void applyBrightness(float level) {
        WindowManager.LayoutParams attrs = getWindow().getAttributes();
        float target = level < 0 || Float.isNaN(level) ? BRIGHTNESS_SYSTEM : Math.max(0.01f, Math.min(1f, level));
        float now = attrs.screenBrightness;
        if (target == now || target >= 0 && now >= 0 && Math.abs(target - now) < 0.01f) return;
        attrs.screenBrightness = target;
        getWindow().setAttributes(attrs);
    }

    @Override
    protected void onDestroy() {
        // Aus "Zuletzt verwendet" weggewischt: Ein laufender Weckton bleibt beim Weck-Dienst. Dessen Knöpfe
        // "Ausschalten" und "Schlummern" stellen danach den nächsten Termin; sonst ginge die Wiederholung verloren.
        if (isFinishing() && !AlarmService.running()) {
            AlarmSound.stop();
            AlarmSound.vibrate(this, false);
        }
        if (fileCallback != null) {
            fileCallback.onReceiveValue(null);
            fileCallback = null;
        }
        if (watchingPower) { unregisterReceiver(powerWatcher); watchingPower = false; }
        web.destroy();
        super.onDestroy();
    }

    @SuppressWarnings("deprecation")
    private void hideSystemBars() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) {
                controller.hide(WindowInsets.Type.systemBars());
                controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                            | View.SYSTEM_UI_FLAG_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
        }
    }

    /**
     * Schnittstelle für die Seite: liest die Termine von heute aus dem Handy-Kalender.
     * Nichts davon verlässt das Gerät. Ohne Erlaubnis liefert sie eine leere Liste.
     */
    private class CalendarBridge {
        @JavascriptInterface
        public boolean hasPermission() {
            return checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED;
        }

        @JavascriptInterface
        public void requestPermission() {
            if (hasPermission()) return;
            runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.READ_CALENDAR}, CALENDAR_REQUEST));
        }

        /** JSON: {"granted":true,"events":[{"title":"..","begin":ms,"end":ms,"allDay":false}]} */
        @JavascriptInterface
        public String getToday() {
            JSONObject result = new JSONObject();
            JSONArray events = new JSONArray();
            try {
                boolean granted = hasPermission();
                result.put("granted", granted);
                if (granted) readToday(events);
                result.put("events", events);
            } catch (Exception e) {
                try {
                    result.put("granted", false);
                    result.put("events", events);
                } catch (Exception ignored) {
                }
            }
            return result.toString();
        }

        private void readToday(JSONArray out) throws Exception {
            Calendar day = Calendar.getInstance();
            int year = day.get(Calendar.YEAR), month = day.get(Calendar.MONTH), date = day.get(Calendar.DAY_OF_MONTH);
            day.set(year, month, date, 0, 0, 0);
            day.set(Calendar.MILLISECOND, 0);
            long from = day.getTimeInMillis();
            day.add(Calendar.DAY_OF_MONTH, 1);
            long to = day.getTimeInMillis();

            // Ganztägige Termine liegen in UTC: ihr Tag wird über das UTC-Datum bestimmt
            Calendar utc = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
            utc.clear();
            utc.set(year, month, date);
            long todayUtc = utc.getTimeInMillis();

            Uri.Builder builder = CalendarContract.Instances.CONTENT_URI.buildUpon();
            ContentUris.appendId(builder, from - 24L * 3600000L);
            ContentUris.appendId(builder, to + 24L * 3600000L);
            String[] columns = {
                    CalendarContract.Instances.TITLE,
                    CalendarContract.Instances.BEGIN,
                    CalendarContract.Instances.END,
                    CalendarContract.Instances.ALL_DAY,
                    CalendarContract.Instances.SELF_ATTENDEE_STATUS
            };
            try (Cursor c = getContentResolver().query(builder.build(), columns, null, null,
                    CalendarContract.Instances.ALL_DAY + " DESC, " + CalendarContract.Instances.BEGIN + " ASC")) {
                if (c == null) return;
                while (c.moveToNext() && out.length() < 20) {
                    long begin = c.getLong(1), end = c.getLong(2);
                    boolean allDay = c.getInt(3) == 1;
                    if (c.getInt(4) == CalendarContract.Attendees.ATTENDEE_STATUS_DECLINED) continue;
                    boolean today = allDay ? (begin <= todayUtc && todayUtc < end) : (begin < to && end > from);
                    if (!today) continue;
                    String title = c.getString(0);
                    JSONObject event = new JSONObject();
                    event.put("title", title == null ? "" : title.trim());
                    event.put("begin", begin);
                    event.put("end", end);
                    event.put("allDay", allDay);
                    out.put(event);
                }
            }
        }
    }

    /** Schnittstelle für die Seite: Systemalarm planen, Zustand der Freigaben melden. */
    /** Abend-Check angetippt, oder Health Connect fragt, wofür die App Schlafdaten nutzt (steht in den Extras). */
    private static boolean wantsExtras(Intent intent) {
        return intent.hasExtra(EveningCheck.EXTRA_OPEN) || "android.intent.action.VIEW_PERMISSION_USAGE".equals(intent.getAction());
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (extras != null) extras.permissionAnswered();
    }

    private class AlarmBridge {
        @JavascriptInterface
        public void keepAwake(boolean active) {
            runOnUiThread(() -> {
                stageAwake = active;
                // Weckansicht beendet: Auch der Weckerstart braucht das Display nicht mehr
                if (!active) alarmAwake = false;
                updateKeepScreenOn();
            });
        }

        /** Vorschau oder Einschlaflicht der V6-Oberfläche läuft (true) bzw. ist beendet (false). */
        @JavascriptInterface
        public void previewAwake(boolean active) {
            runOnUiThread(() -> {
                previewAwake = active;
                updateKeepScreenOn();
            });
        }

        /**
         * Helligkeit des Displays: 0–1 im Sonnenaufgang und beim Klingeln, -1 = Systemwert.
         * Wirkt nur, solange eine Weckansicht oder Vorschau das Display wach hält; sonst gilt der Systemwert.
         */
        @JavascriptInterface
        public void setBrightness(double level) {
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                boolean active = stageAwake || previewAwake || alarmAwake;
                applyBrightness(active ? (float) level : BRIGHTNESS_SYSTEM);
            });
        }

        @JavascriptInterface
        public boolean schedule(double start, double end) {
            if (start == 0) return AlarmScheduler.snoozeUntil(MainActivity.this,(long) end);
            return AlarmScheduler.schedule(MainActivity.this, (long) start, (long) end);
        }

        @JavascriptInterface
        public void cancel() {
            AlarmScheduler.cancel(MainActivity.this);
        }

        /** Weckton über den Wecker-Kanal (klingelt auch bei lautlos). false = Seite spielt selbst. */
        @JavascriptInterface
        public boolean startSound(String asset, double volume, double from, boolean repeat, boolean preview) {
            if (volume <= 0 || AlarmSound.silentMix(asset)) return true;
            boolean ok = AlarmSound.start(MainActivity.this, asset, volume, from, repeat, preview);
            // Klingeln (kein Test): ein gescheiterter Ton wird durch den Notfall-Ton ersetzt
            if (!preview && !AlarmSound.audible()) ok = AlarmSound.startFallback(MainActivity.this, Math.max(0.25, volume));
            return ok;
        }

        /**
         * Die Seite zeigt den Weckbildschirm. Klingeln lässt immer der Systemalarm (AlarmReceiver), nicht die Seite:
         * Läuft sie im Hintergrund mit, würde der Weck-Dienst sonst doppelt gestartet, und der Bildschirm bliebe dunkel.
         * Nur wenn der Systemalarm nach 3 Sekunden nicht da war, startet die Seite den Dienst.
         */
        @JavascriptInterface
        public boolean ring() {
            AlarmService.markPageAttached();
            if (AlarmService.running()) return true;
            long planned = AlarmScheduler.plannedEnd(MainActivity.this);
            new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
                // Inzwischen geklingelt, ausgeschaltet oder geschlummert: nichts zu tun
                if (AlarmService.running() || AlarmScheduler.plannedEnd(MainActivity.this) != planned) return;
                try {
                    AlarmLog.add(MainActivity.this, "Systemalarm fehlt, die Seite startet den Weckton",
                            "System alarm missing, the page starts the alarm sound");
                    AlarmService.start(MainActivity.this);
                } catch (RuntimeException e) {
                    AlarmLog.add(MainActivity.this, "Weck-Dienst abgelehnt: " + e, "Alarm service refused: " + e);
                }
            }, 3_000L);
            return true;
        }

        /** Weckprotokoll, eine Zeile je Ereignis, älteste zuerst. */
        @JavascriptInterface
        public String getLog() {
            return AlarmLog.read(MainActivity.this);
        }

        @JavascriptInterface
        public boolean startDawn(String asset, double volume, double startMs, double endMs) {
            synchronized (AlarmService.class) {
                // Ein verspäteter Sonnenaufgang darf den bereits gestarteten Weckton nicht ersetzen.
                if (AlarmService.running() || System.currentTimeMillis() >= endMs) return false;
                if (volume <= 0 || AlarmSound.silentMix(asset)) return true;
                boolean ok = AlarmSound.startDawn(MainActivity.this, asset, volume, (long) startMs, (long) endMs);
                if (ok) AlarmLog.add(MainActivity.this, "Naturton im Sonnenaufgang gestartet", "Dawn nature sound started");
                return ok;
            }
        }

        @JavascriptInterface
        public boolean isPlaying() {
            // Die Seite fragt nach dem laufenden Weckton: ab jetzt steuert sie Schlummern und Ende
            AlarmService.markPageAttached();
            return AlarmSound.playing();
        }

        /** Ton, Lautstärke, Schlummerzeit, Vibration und nächster Wiederholungstermin für das Klingeln ohne Seite. */
        @JavascriptInterface
        public boolean canSnooze() { return AlarmScheduler.canSnooze(MainActivity.this); }

        @JavascriptInterface
        public void setOptions(String data) {
            try {
                org.json.JSONObject o = new org.json.JSONObject(data);
                AlarmScheduler.ringPrefs(MainActivity.this).edit()
                    .putInt("weekday", Math.min(100,o.optInt("weekday",-1)))
                    .putInt("weekend", Math.min(100,o.optInt("weekend",-1)))
                    .putInt("max",o.optInt("max",-1))
                    .putBoolean("keys",o.optBoolean("keys"))
                    .putBoolean("preBuzz",o.optBoolean("preBuzz"))
                    .putBoolean("safety",o.optBoolean("safety")).apply();
            } catch (org.json.JSONException ignored) {}
        }

        @JavascriptInterface
        public void setRing(String asset, double volume, double snoozeMin, boolean vibrate, double nextStart, double nextEnd) {
            AlarmScheduler.setRing(MainActivity.this, asset, volume, (int) snoozeMin, vibrate, (long) nextStart, (long) nextEnd);
        }

        /** Wochenplan, damit der Wecker auch ohne geöffnete Seite jeden Tag neu gestellt wird ("" = einmalig). */
        @JavascriptInterface
        public void setWeekly(String json) {
            AlarmScheduler.setWeekly(MainActivity.this, json);
        }

        @JavascriptInterface
        public void stopSound() {
            AlarmSound.stop();
        }

        @JavascriptInterface
        public void vibrate(boolean on) {
            AlarmSound.vibrate(MainActivity.this, on);
        }

        /** Datum, dessen automatische Anpassung nachts zurückgenommen wurde. */
        @JavascriptInterface
        public String autoReverted() { return AlarmScheduler.autoReverted(MainActivity.this); }

        /** Diagnose/Test: gilt auch bei laufendem Licht und ohne Weck-Dienst. */
        @JavascriptInterface
        public boolean updateProtected() { return AlarmScheduler.protectWake(MainActivity.this); }

        /** "Nach Updates suchen" in den Einstellungen. */
        @JavascriptInterface
        public int graphicsLimit() {
            PowerManager power = getSystemService(PowerManager.class);
            if (power == null) return 0;
            if (Build.VERSION.SDK_INT >= 29) {
                int thermal = power.getCurrentThermalStatus();
                if (thermal >= PowerManager.THERMAL_STATUS_SEVERE) return 2;
                if (thermal >= PowerManager.THERMAL_STATUS_MODERATE) return 1;
            }
            return power.isPowerSaveMode() ? 1 : 0;
        }

        @JavascriptInterface
        public boolean charging() {
            android.os.BatteryManager battery = getSystemService(android.os.BatteryManager.class);
            return battery != null && battery.isCharging();
        }

        @JavascriptInterface
        public void history() {
            runOnUiThread(() -> Updater.history(MainActivity.this));
        }

        @JavascriptInterface
        public void checkUpdate() {
            runOnUiThread(() -> Updater.check(MainActivity.this, true));
        }

        /** Installierte Versionsnummer, z. B. 13 für 1.0.13. */
        @JavascriptInterface
        public double appVersion() {
            return Updater.installedVersion(MainActivity.this);
        }

        /** Name des gespeicherten eigenen Tons (leer, wenn keiner da ist). */
        @JavascriptInterface
        public String customName() {
            return getSharedPreferences("alarm_sound", MODE_PRIVATE).getString("name", "");
        }

        /** Eigenen Ton als Datei ablegen, damit der Wecker-Kanal ihn abspielen kann. */
        @JavascriptInterface
        public boolean saveCustom(String name, String base64) {
            try {
                byte[] data = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
                try (java.io.FileOutputStream out = new java.io.FileOutputStream(AlarmSound.customFile(MainActivity.this))) {
                    out.write(data);
                }
                getSharedPreferences("alarm_sound", MODE_PRIVATE).edit().putString("name", name == null ? "" : name).apply();
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        /** Gibt true zurück, wenn der Wecker die App geöffnet hat (einmalig). */
        @JavascriptInterface
        public boolean consumeLaunch() {
            boolean value = alarmLaunch;
            alarmLaunch = false;
            return value;
        }

        /** Geplante Zeiten: {"start":ms,"end":ms} oder {}. */
        @JavascriptInterface
        public String getPlan() {
            return AlarmScheduler.planJson(MainActivity.this);
        }

        @JavascriptInterface
        public void requestNotifications() {
            if (Build.VERSION.SDK_INT >= 33
                    && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATION_REQUEST));
            }
        }

        /** {"exactAlarm":b,"notifications":b,"fullScreen":b,"batteryFree":b,"mediaVolume":0-100} */
        @JavascriptInterface
        public String status() {
            try {
                AlarmManager alarms = getSystemService(AlarmManager.class);
                NotificationManager notes = getSystemService(NotificationManager.class);
                PowerManager power = getSystemService(PowerManager.class);
                AudioManager audio = getSystemService(AudioManager.class);
                boolean exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms();
                boolean enabled = notes.areNotificationsEnabled();
                boolean full = Build.VERSION.SDK_INT < 34 || notes.canUseFullScreenIntent();
                boolean battery = power.isIgnoringBatteryOptimizations(getPackageName());
                int max = Math.max(1, audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
                int volume = audio.getStreamVolume(AudioManager.STREAM_MUSIC) * 100 / max;
                int alarmMax = Math.max(1, audio.getStreamMaxVolume(AudioManager.STREAM_ALARM));
                int alarmVolume = audio.getStreamVolume(AudioManager.STREAM_ALARM) * 100 / alarmMax;
                android.app.NotificationChannel channel = notes.getNotificationChannel(AlarmService.CHANNEL);
                boolean blocked = channel != null && channel.getImportance() < NotificationManager.IMPORTANCE_HIGH;
                AlarmManager.AlarmClockInfo next = alarms.getNextAlarmClock();
                boolean earlier = next != null && next.getTriggerTime() < AlarmScheduler.plannedEnd(MainActivity.this);
                boolean ownPending = AlarmScheduler.hasRegisteredAlarm(MainActivity.this);
                boolean confirmed = next != null && next.getShowIntent() != null
                        && getPackageName().equals(next.getShowIntent().getCreatorPackage())
                        && next.getTriggerTime() == AlarmScheduler.plannedEnd(MainActivity.this);
                android.content.SharedPreferences ring = AlarmScheduler.ringPrefs(MainActivity.this);
                String asset = ring.getString("asset", "sounds/meer.wav");
                int appVolume = Math.round(ring.getFloat("volume", 0.8f) * 100);
                boolean bluetooth = false;
                for (android.media.AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
                    int type = device.getType();
                    if (type == android.media.AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
                            || type == android.media.AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                            || type == android.media.AudioDeviceInfo.TYPE_BLE_HEADSET) bluetooth = true;
                }
                // "Totale Stille" lässt auch Wecker verstummen; "eingeschränkt" bremst Alarme im Hintergrund
                boolean dndNone = notes.getCurrentInterruptionFilter() == NotificationManager.INTERRUPTION_FILTER_NONE;
                android.app.ActivityManager activities = getSystemService(android.app.ActivityManager.class);
                boolean restricted = Build.VERSION.SDK_INT >= 28 && activities != null && activities.isBackgroundRestricted();
                return "{\"dndNone\":" + dndNone + ",\"backgroundRestricted\":" + restricted + ",\"earlier\":" + earlier + ",\"ownPending\":" + ownPending + ",\"confirmed\":" + confirmed + ",\"channelBlocked\":" + blocked
                        + ",\"appVolume\":" + appVolume + ",\"silent\":" + (appVolume == 0 || AlarmSound.silentMix(asset))
                        + ",\"assetOK\":" + AlarmSound.available(MainActivity.this, asset)
                        + ",\"dnd\":" + (notes.getCurrentInterruptionFilter() != NotificationManager.INTERRUPTION_FILTER_ALL)
                        + ",\"saver\":" + power.isPowerSaveMode() + ",\"bluetooth\":" + bluetooth
                        + ",\"exactAlarm\":" + exact + ",\"notifications\":" + enabled + ",\"fullScreen\":" + full
                        + ",\"batteryFree\":" + battery + ",\"mediaVolume\":" + volume
                        + ",\"alarmVolume\":" + alarmVolume + ",\"alarmChannel\":true}";
            } catch (RuntimeException e) {
                return "{}";
            }
        }

        /** Öffnet die passende Android-Einstellung: exact, fullscreen, notifications oder battery. */
        @JavascriptInterface
        public void openSettings(String kind) {
            runOnUiThread(() -> {
                Uri pkg = Uri.parse("package:" + getPackageName());
                Intent intent;
                switch (kind) {
                    case "exact":
                        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return;
                        intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, pkg);
                        break;
                    case "fullscreen":
                        if (Build.VERSION.SDK_INT < 34) return;
                        intent = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, pkg);
                        break;
                    case "sound":
                        intent = new Intent(Settings.ACTION_SOUND_SETTINGS);
                        break;
                    case "dnd":
                        intent = new Intent(Settings.ACTION_ZEN_MODE_PRIORITY_SETTINGS);
                        break;
                    case "app":
                        intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg);
                        break;
                    case "notifications":
                        intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                                .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
                        break;
                    default:
                        // Direkt fragen „Akku-Optimierung ausschalten?“, wie es Wecker-Apps tun
                        intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkg);
                        if (intent.resolveActivity(getPackageManager()) == null) {
                            intent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                        }
                }
                try {
                    startActivity(intent);
                } catch (ActivityNotFoundException ignored) {
                }
            });
        }
    }
}
