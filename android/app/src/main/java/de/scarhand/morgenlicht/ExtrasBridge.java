package de.scarhand.morgenlicht;

import android.Manifest;
import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.function.Consumer;

/**
 * Schnittstelle der Oberfläche zu den Extras. Alles, was Netz braucht, läuft im Hintergrund und meldet sich
 * über SunriseUI.extras(name, daten). Der Schlüssel der Hue Bridge verlässt diese Klasse nie.
 */
final class ExtrasBridge {
    private final Activity activity;
    private final Consumer<String> script;
    private volatile boolean open;

    ExtrasBridge(Activity activity, Consumer<String> script) {
        this.activity = activity;
        this.script = script;
    }

    /** Aus dem Abend-Check geöffnet: Die Seite zeigt dann den Vorschlag. */
    void openPanel() {
        open = true;
        script.accept("document.getElementById('sunrise')?.contentWindow?.SunriseUI?.openExtras?.()");
    }

    @JavascriptInterface
    public boolean consumeOpen() {
        boolean value = open;
        open = false;
        return value;
    }

    private interface Job {
        Object run() throws IOException, JSONException;
    }

    private void job(String name, Job job) {
        Extras.IO.execute(() -> {
            Object result;
            try {
                result = job.run();
            } catch (IOException | JSONException | RuntimeException error) {
                result = null;
            }
            send(name, result);
        });
    }

    private void send(String name, Object result) {
        // JSON ist gültiges JavaScript; die beiden Zeilentrenner werden für alte WebViews ersetzt
        String json = result == null ? "null" : result instanceof String ? JSONObject.quote((String) result) : result.toString();
        json = json.replace("\u2028", " ").replace("\u2029", " ");
        script.accept("document.getElementById('sunrise')?.contentWindow?.SunriseUI?.extras?.('" + name + "'," + json + ")");
    }

    @JavascriptInterface
    public String config() {
        JSONObject data = Extras.read(activity), out = new JSONObject(), hue = data.optJSONObject("hue");
        try {
            out.put("awake", data.optInt("awake")).put("evening", data.optString("evening")).put("first", data.optBoolean("first"))
                    .put("morning", data.optBoolean("morning")).put("prep", data.optInt("prep", 90)).put("frost", data.optInt("frost"))
                    .put("calendars", data.optJSONArray("calendars") == null ? new JSONArray() : data.optJSONArray("calendars"))
                    .put("calendarPermission", FamilyCalendar.allowed(activity))
                    .put("sleepSupported", SleepData.supported(activity)).put("sleepPermission", SleepData.allowed(activity));
            if (data.optJSONObject("place") != null) out.put("place", data.getJSONObject("place").optString("name"));
            if (hue != null) out.put("hue", new JSONObject().put("ip", hue.optString("ip")).put("room", hue.optString("room"))
                    .put("on", hue.optBoolean("on")).put("level", hue.optInt("level", 80)).put("after", hue.optBoolean("after")));
        } catch (JSONException ignored) {
        }
        return out.toString();
    }

    @JavascriptInterface
    public boolean save(String json) {
        try {
            return json != null && json.length() < 4000 && Extras.save(activity, new JSONObject(json));
        } catch (JSONException error) {
            return false;
        }
    }

    @JavascriptInterface
    public void requestCalendar() {
        if (!FamilyCalendar.allowed(activity)) activity.runOnUiThread(() ->
                activity.requestPermissions(new String[]{Manifest.permission.READ_CALENDAR}, 2));
    }

    /* ---------- Morgen ---------- */

    @JavascriptInterface
    public String outlook() {
        try { return EveningCheck.outlook(activity).toString(); }
        catch (JSONException | RuntimeException error) { return "{}"; }
    }

    @JavascriptInterface
    public String upcoming() {
        try {
            JSONObject event = EveningCheck.upcomingToday(activity);
            return event == null ? "{}" : event.toString();
        } catch (JSONException | RuntimeException error) { return "{}"; }
    }

    /* ---------- Aufsteh-Kontrolle ---------- */

    /** Die Seite hat den Wecker mit „Aufstehen“ beendet und den Folgetermin schon gestellt. */
    @JavascriptInterface
    public void gotUp() {
        AwakeCheck.start(activity);
        HueLamps.dismissed(activity);
    }

    /** Im Sonnenaufgang für heute ausgeschaltet. */
    @JavascriptInterface
    public void dawnOff() {
        HueLamps.cancelDawn(activity);
    }

    @JavascriptInterface
    public String awakeState() {
        return "{\"ask\":" + AwakeCheck.askAt(activity) + ",\"ring\":" + AwakeCheck.ringAt(activity) + "}";
    }

    @JavascriptInterface
    public void awakeYes() {
        AwakeCheck.confirm(activity);
    }

    /* ---------- Frost ---------- */

    @JavascriptInterface
    public void findPlace(String name) {
        String query = name == null ? "" : name.trim();
        if (query.length() < 2 || query.length() > 60) { send("places", new JSONArray()); return; }
        job("places", () -> Weather.places(query));
    }

    @JavascriptInterface
    public boolean setPlace(String name, double lat, double lon) {
        if (name == null || name.length() > 80 || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) return false;
        boolean ok = Extras.edit(activity, data -> {
            data.remove("weather");
            data.put("place", new JSONObject().put("name", name).put("lat", Weather.round(lat)).put("lon", Weather.round(lon)));
        });
        if (ok) job("weather", () -> { Weather.refresh(activity, EveningCheck.target()); return EveningCheck.outlook(activity); });
        return ok;
    }

    /* ---------- Widget ---------- */

    /** Android fragt selbst nach, ob das Widget auf den Startbildschirm soll. false: Startbildschirm kann das nicht. */
    @JavascriptInterface
    public boolean addWidget() {
        AppWidgetManager manager = activity.getSystemService(AppWidgetManager.class);
        return manager != null && manager.isRequestPinAppWidgetSupported()
                && manager.requestPinAppWidget(new ComponentName(activity, AlarmWidget.class), null, null);
    }

    /** Nach einer Freigabe-Frage von Android: Die offene Ansicht zeigt den neuen Stand. */
    void permissionAnswered() {
        send("permission", null);
    }

    /* ---------- Lampen ---------- */

    @JavascriptInterface public void hueSearch() { job("bridges", () -> HueLamps.search(activity)); }
    @JavascriptInterface public void huePair(String ip) { job("paired", () -> HueLamps.pair(activity, ip == null ? "" : ip.trim())); }
    @JavascriptInterface public void hueRooms() { job("rooms", () -> HueLamps.rooms(activity)); }
    @JavascriptInterface public boolean hueChoose(String id, String name) { return HueLamps.choose(activity, id, name); }
    @JavascriptInterface public void hueTest() { job("tested", () -> { HueLamps.test(activity); return "ok"; }); }
    @JavascriptInterface public boolean hueForget() { return HueLamps.forget(activity); }

    /* ---------- Schlafdaten ---------- */

    @JavascriptInterface public void sleepPermission() { activity.runOnUiThread(() -> SleepData.request(activity)); }
    @JavascriptInterface public void sleepRead() { SleepData.read(activity, result -> send("sleep", result)); }
}
