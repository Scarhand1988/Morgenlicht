package de.scarhand.morgenlicht;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.net.InetAddress;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * Philips Hue als Sonnenaufgang: direkt im WLAN mit der Bridge, ohne Cloud und ohne Hue-Konto.
 * Alles läuft im Hintergrund. Fällt WLAN, Bridge oder Lampe aus, steht das im Weckprotokoll, und der Wecker klingelt normal.
 */
final class HueLamps {
    /** Warmes Abendrot zu Beginn, helles Morgenlicht am Ende (Mirek: je kleiner, desto kühler). */
    private static final int WARM = 500, BRIGHT = 250;
    /** Längste Überblendung, die die Bridge annimmt. */
    private static final long MAX_FADE_MS = 6_000_000L;

    private HueLamps() {
    }

    private static JSONObject config(Context context) {
        JSONObject hue = Extras.read(context).optJSONObject("hue");
        return hue == null ? new JSONObject() : hue;
    }

    private static boolean ready(JSONObject hue) {
        return hue.optBoolean("on") && !hue.optString("group").isEmpty() && !hue.optString("key").isEmpty();
    }

    /* ---------- Weckablauf ---------- */

    /** Lichtbeginn: gedimmt und warm einschalten; die Bridge blendet dann selbst bis zur Weckzeit auf. */
    static void dawn(Context context, long end, Supplier<BroadcastReceiver.PendingResult> async) {
        // Solange der Receiver offen ist, wartet jede weitere Meldung an die App: nur mit Lampen, nie kurz vor der Weckzeit
        if (!ready(config(context)) || end - System.currentTimeMillis() < 60_000L) return;
        Extras.async(async.get(), () -> run(context, hue -> {
            long left = end - System.currentTimeMillis();
            AlarmScheduler.ringPrefs(context).edit().putLong("lampsDawn", end).apply();
            sunrise(context, hue, left);
            // Während des Aufblendens ausgeschaltet oder übersprungen? Dann nicht weiter hell werden.
            if (AlarmScheduler.ringPrefs(context).getLong("lampsDawn", 0) != end) switchOff(context, hue);
            else AlarmLog.add(context, "Lampen: Sonnenaufgang läuft", "Lamps: sunrise running");
        }));
    }

    /** Weckzeit: volle Helligkeit, auch wenn der Lichtbeginn verpasst wurde. */
    static void ring(Context context) {
        later(context, hue -> put(context, hue, light(hue.optInt("level", 80), BRIGHT, 2_000L)));
    }

    /** Aufgestanden: Lampen bleiben an, außer der Nutzer möchte sie dann aus haben. */
    static void dismissed(Context context) {
        AlarmScheduler.ringPrefs(context).edit().remove("lampsDawn").apply();
        later(context, hue -> { if (hue.optBoolean("after")) switchOff(context, hue); });
    }

    /** Im Sonnenaufgang „für heute aus“: das Licht geht wieder aus. */
    static void cancelDawn(Context context) {
        long end = AlarmScheduler.ringPrefs(context).getLong("lampsDawn", 0);
        AlarmScheduler.ringPrefs(context).edit().remove("lampsDawn").apply();
        if (end > System.currentTimeMillis()) later(context, hue -> switchOff(context, hue));
    }

    private interface Task {
        void run(JSONObject hue) throws IOException, JSONException;
    }

    private static void later(Context context, Task task) {
        Context app = context.getApplicationContext() == null ? context : context.getApplicationContext();
        Extras.IO.execute(() -> run(app, task));
    }

    private static void run(Context context, Task task) {
        try {
            JSONObject hue = config(context);
            if (ready(hue)) task.run(hue);
        } catch (IOException | JSONException | RuntimeException error) {
            AlarmLog.add(context, "Lampen nicht erreichbar", "Lamps not reachable");
        }
    }

    private static void switchOff(Context context, JSONObject hue) throws IOException, JSONException {
        put(context, hue, new JSONObject().put("on", new JSONObject().put("on", false)));
    }

    private static void sunrise(Context context, JSONObject hue, long fade) throws IOException, JSONException {
        JSONObject group = request(context, hue, "GET", path(hue), null);
        JSONArray data = group.optJSONArray("data");
        JSONObject state = data == null || data.length() == 0 ? null : data.getJSONObject(0).optJSONObject("on");
        // Brennt das Licht schon, nicht erst dunkel schalten
        if (state == null || !state.optBoolean("on")) {
            put(context, hue, light(1, WARM, 0));
            try { Thread.sleep(1_500L); } catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
        }
        put(context, hue, light(hue.optInt("level", 80), BRIGHT, Math.min(MAX_FADE_MS, fade)));
    }

    /** Kurze Probe aus den Einstellungen: zehn Sekunden Sonnenaufgang. */
    static void test(Context context) throws IOException, JSONException {
        JSONObject hue = config(context);
        if (hue.optString("group").isEmpty()) throw new IOException("room");
        sunrise(context, hue, 10_000L);
    }

    private static String path(JSONObject hue) {
        return "/clip/v2/resource/grouped_light/" + hue.optString("group");
    }

    private static JSONObject light(int level, int mirek, long fade) throws JSONException {
        JSONObject body = new JSONObject().put("on", new JSONObject().put("on", true))
                .put("dimming", new JSONObject().put("brightness", level))
                .put("color_temperature", new JSONObject().put("mirek", mirek));
        return fade > 0 ? body.put("dynamics", new JSONObject().put("duration", fade)) : body;
    }

    private static void put(Context context, JSONObject hue, JSONObject body) throws IOException, JSONException {
        try {
            request(context, hue, "PUT", path(hue), body);
        } catch (Refused error) {
            // Lampen ohne Farbtemperatur: nur Helligkeit
            if (!body.has("color_temperature")) throw error;
            body.remove("color_temperature");
            request(context, hue, "PUT", path(hue), body);
        }
    }

    /* ---------- Einrichten ---------- */

    /** Bridges im WLAN suchen (mDNS). Dauert höchstens 6 Sekunden. */
    static JSONArray search(Context context) {
        NsdManager manager = context.getSystemService(NsdManager.class);
        Set<String> found = ConcurrentHashMap.newKeySet();
        if (manager == null) return new JSONArray();
        CountDownLatch done = new CountDownLatch(1);
        NsdManager.DiscoveryListener listener = new NsdManager.DiscoveryListener() {
            @Override public void onServiceFound(NsdServiceInfo info) {
                try {
                    manager.resolveService(info, new NsdManager.ResolveListener() {
                        @Override public void onResolveFailed(NsdServiceInfo i, int code) { }
                        @Override public void onServiceResolved(NsdServiceInfo i) {
                            InetAddress host = i.getHost();
                            if (host != null && local(host.getHostAddress())) { found.add(host.getHostAddress()); done.countDown(); }
                        }
                    });
                } catch (RuntimeException ignored) {
                }
            }
            @Override public void onServiceLost(NsdServiceInfo info) { }
            @Override public void onDiscoveryStarted(String type) { }
            @Override public void onDiscoveryStopped(String type) { }
            @Override public void onStartDiscoveryFailed(String type, int code) { done.countDown(); }
            @Override public void onStopDiscoveryFailed(String type, int code) { }
        };
        try {
            manager.discoverServices("_hue._tcp", NsdManager.PROTOCOL_DNS_SD, listener);
            done.await(6, TimeUnit.SECONDS);
            manager.stopServiceDiscovery(listener);
        } catch (InterruptedException stop) {
            Thread.currentThread().interrupt();
        } catch (RuntimeException ignored) {
        }
        return new JSONArray(found);
    }

    /** Nur Adressen im eigenen Netz: Die App soll über diesen Weg nie ins Internet sprechen. */
    static boolean local(String ip) {
        if (ip == null || !ip.matches("((25[0-5]|2[0-4]\\d|1?\\d?\\d)\\.){3}(25[0-5]|2[0-4]\\d|1?\\d?\\d)")) return false;
        try {
            InetAddress address = InetAddress.getByName(ip);
            return address.isSiteLocalAddress() || address.isLinkLocalAddress();
        } catch (IOException error) {
            return false;
        }
    }

    /** Nach dem Druck auf den Knopf der Bridge: Schlüssel holen und das Zertifikat der Bridge merken. "" = verbunden. */
    static String pair(Context context, String ip) {
        if (!local(ip)) return "address";
        try {
            JSONObject hue = new JSONObject().put("ip", ip);
            String answer = call(hue, "POST", "/api", new JSONObject().put("devicetype", "sunrise_clock#android").put("generateclientkey", true));
            JSONObject first = new JSONArray(answer).getJSONObject(0), success = first.optJSONObject("success");
            if (success == null) return first.optJSONObject("error") != null && first.getJSONObject("error").optInt("type") == 101 ? "button" : "refused";
            hue.put("key", success.getString("username")).put("level", 80);
            return Extras.edit(context, data -> data.put("hue", hue)) ? "" : "save";
        } catch (IOException | JSONException | RuntimeException error) {
            return "offline";
        }
    }

    /** Räume und Zonen, die sich als Gruppe schalten lassen: [{id,name}] */
    static JSONArray rooms(Context context) throws IOException, JSONException {
        JSONArray out = new JSONArray();
        for (String type : new String[]{"room", "zone"}) {
            JSONArray list = request(context, config(context), "GET", "/clip/v2/resource/" + type, null).optJSONArray("data");
            for (int i = 0; list != null && i < list.length(); i++) {
                JSONObject room = list.getJSONObject(i), meta = room.optJSONObject("metadata");
                JSONArray services = room.optJSONArray("services");
                for (int j = 0; services != null && j < services.length(); j++) {
                    JSONObject service = services.getJSONObject(j);
                    if ("grouped_light".equals(service.optString("rtype"))) {
                        out.put(new JSONObject().put("id", service.getString("rid")).put("name", meta == null ? "?" : meta.optString("name", "?")));
                    }
                }
            }
        }
        return out;
    }

    static boolean choose(Context context, String id, String name) {
        return id != null && id.matches("[0-9a-fA-F-]{36}") && Extras.edit(context, data -> {
            JSONObject hue = data.getJSONObject("hue");
            hue.put("group", id).put("room", name == null ? "" : name).put("on", true);
        });
    }

    static boolean forget(Context context) {
        return Extras.edit(context, data -> data.remove("hue"));
    }

    /* ---------- Verbindung ---------- */

    /** Die Bridge hat geantwortet, den Befehl aber abgelehnt. */
    private static final class Refused extends IOException {
        Refused(String message) { super(message); }
    }

    /** Hat die Bridge eine neue Adresse bekommen, einmal neu suchen. Das gemerkte Zertifikat verhindert Verwechslungen. */
    private static JSONObject request(Context context, JSONObject hue, String method, String path, JSONObject body) throws IOException, JSONException {
        try {
            return new JSONObject(call(hue, method, path, body));
        } catch (Refused error) {
            throw error;
        } catch (IOException error) {
            JSONArray found = search(context);
            for (int i = 0; i < found.length(); i++) {
                String ip = found.getString(i);
                if (ip.equals(hue.optString("ip"))) continue;
                JSONObject moved = new JSONObject(hue.toString()).put("ip", ip);
                try {
                    String answer = call(moved, method, path, body);
                    hue.put("ip", ip);
                    Extras.edit(context, data -> { if (data.has("hue")) data.getJSONObject("hue").put("ip", ip); });
                    return new JSONObject(answer);
                } catch (IOException other) {
                    // andere Bridge
                }
            }
            throw error;
        }
    }

    private static String call(JSONObject hue, String method, String path, JSONObject body) throws IOException, JSONException {
        String ip = hue.optString("ip"), pin = hue.optString("pin");
        if (!local(ip)) throw new IOException("address");
        String[] seen = {""};
        HttpsURLConnection connection = (HttpsURLConnection) new URL("https://" + ip + path).openConnection();
        try {
            SSLContext tls = SSLContext.getInstance("TLS");
            tls.init(null, new TrustManager[]{pinned(pin, seen)}, null);
            connection.setSSLSocketFactory(tls.getSocketFactory());
            // Der Name im Zertifikat ist die Nummer der Bridge, nicht ihre Adresse. Geprüft wird der Fingerabdruck.
            connection.setHostnameVerifier((name, session) -> ip.equals(name));
            connection.setConnectTimeout(3_000);
            connection.setReadTimeout(5_000);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestMethod(method);
            if (!hue.optString("key").isEmpty()) connection.setRequestProperty("hue-application-key", hue.optString("key"));
            if (body != null) {
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                connection.getOutputStream().write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            int code = connection.getResponseCode();
            if (code != 200) throw new Refused("HTTP " + code);
            String answer = Weather.text(connection.getInputStream());
            if (pin.isEmpty()) hue.put("pin", seen[0]);
            return answer;
        } catch (GeneralSecurityException error) {
            throw new IOException(error);
        } finally {
            connection.disconnect();
        }
    }

    /**
     * Die Bridge hat kein Zertifikat einer öffentlichen Stelle. Beim Verbinden (Knopf an der Bridge gedrückt) merkt sich die App
     * den Fingerabdruck; danach gilt nur noch genau dieses Zertifikat.
     */
    private static X509TrustManager pinned(String pin, String[] seen) {
        return new X509TrustManager() {
            @Override public void checkClientTrusted(X509Certificate[] chain, String type) throws CertificateException {
                throw new CertificateException();
            }
            @Override public void checkServerTrusted(X509Certificate[] chain, String type) throws CertificateException {
                try {
                    StringBuilder hex = new StringBuilder();
                    for (byte b : MessageDigest.getInstance("SHA-256").digest(chain[0].getEncoded())) hex.append(String.format("%02x", b));
                    seen[0] = hex.toString();
                } catch (GeneralSecurityException error) {
                    throw new CertificateException(error);
                }
                if (!pin.isEmpty() && !pin.equals(seen[0])) throw new CertificateException("Andere Bridge");
            }
            @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
        };
    }
}
