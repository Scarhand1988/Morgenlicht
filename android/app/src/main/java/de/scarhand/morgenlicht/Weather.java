package de.scarhand.morgenlicht;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.Locale;

/**
 * Tiefste Temperatur am Morgen von Open-Meteo (ohne Konto). Übertragen werden nur die Koordinaten des eingetippten Orts,
 * nie der Standort des Handys. Aktiv nur, wenn der Nutzer Frost einschaltet und einen Ort gewählt hat.
 */
final class Weather {
    private Weather() {
    }

    /** Orte zu einem Namen: [{name,region,lat,lon}] */
    static JSONArray places(String query) throws IOException, JSONException {
        JSONObject found = get("https://geocoding-api.open-meteo.com/v1/search?count=5&language=" + (Extras.german() ? "de" : "en")
                + "&format=json&name=" + URLEncoder.encode(query, "UTF-8"));
        JSONArray list = found.optJSONArray("results"), out = new JSONArray();
        for (int i = 0; list != null && i < list.length(); i++) {
            JSONObject x = list.getJSONObject(i);
            out.put(new JSONObject().put("name", x.optString("name"))
                    .put("region", (x.optString("admin1") + " " + x.optString("country")).trim())
                    .put("lat", round(x.getDouble("latitude"))).put("lon", round(x.getDouble("longitude"))));
        }
        return out;
    }

    static double round(double value) {
        return Math.round(value * 100) / 100.0;
    }

    /** Vorhersage für den Morgen holen und merken. Jeder Fehler heißt nur: keine Frostangabe. */
    static void refresh(Context context, LocalDate date) {
        JSONObject config = Extras.read(context), place = config.optJSONObject("place");
        if (config.optInt("frost") == 0 || place == null) return;
        try {
            JSONObject hourly = get(String.format(Locale.ROOT, "https://api.open-meteo.com/v1/forecast?latitude=%.2f&longitude=%.2f"
                    + "&hourly=temperature_2m&timezone=auto&forecast_days=3", place.getDouble("lat"), place.getDouble("lon"))).getJSONObject("hourly");
            double min = minimum(hourly.getJSONArray("time"), hourly.getJSONArray("temperature_2m"), date.toString());
            if (Double.isNaN(min)) return;
            Extras.edit(context, data -> data.put("weather", new JSONObject().put("date", date.toString())
                    .put("min", min).put("at", System.currentTimeMillis())));
        } catch (IOException | JSONException | RuntimeException error) {
            AlarmLog.add(context, "Wetter nicht abrufbar", "Weather unavailable");
        }
    }

    /** Tiefster Wert zwischen 03:00 und 09:00 Uhr Ortszeit. */
    private static double minimum(JSONArray times, JSONArray values, String date) throws JSONException {
        double min = Double.NaN;
        for (int i = 0; i < times.length(); i++) {
            String time = times.getString(i);
            if (!time.startsWith(date + "T") || values.isNull(i)) continue;
            int hour = Integer.parseInt(time.substring(11, 13));
            if (hour >= 3 && hour <= 9) min = Double.isNaN(min) ? values.getDouble(i) : Math.min(min, values.getDouble(i));
        }
        return min;
    }

    private static JSONObject get(String address) throws IOException, JSONException {
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        try {
            connection.setConnectTimeout(3_000);
            connection.setReadTimeout(3_000);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("User-Agent", "SunriseClock");
            if (connection.getResponseCode() != 200) throw new IOException("HTTP " + connection.getResponseCode());
            return new JSONObject(text(connection.getInputStream()));
        } finally {
            connection.disconnect();
        }
    }

    static String text(InputStream in) throws IOException {
        if (in == null) return "";
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        for (int n; (n = in.read(buffer)) > 0; ) {
            out.write(buffer, 0, n);
            if (out.size() > 1_000_000) throw new IOException("Antwort zu groß");
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }
}
