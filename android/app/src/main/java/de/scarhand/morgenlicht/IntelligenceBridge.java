package de.scarhand.morgenlicht;

import android.app.Activity;
import android.app.AppOpsManager;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.Manifest;
import android.content.Intent;
import android.database.Cursor;
import android.os.Build;
import android.os.Process;
import android.provider.CalendarContract;
import android.provider.Settings;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;

/** Opt-in read-only Android data bridge. Only aggregate history is saved, outside Android backups. */
final class IntelligenceBridge {
    private final Activity activity;
    IntelligenceBridge(Activity activity) {
        this.activity=activity;
    }
    private JSONObject read() { return IntelligenceStore.read(activity); }
    private boolean write(JSONObject data) { return IntelligenceStore.write(activity,data); }
    private boolean usageAllowed() {
        if(Build.VERSION.SDK_INT<28)return false;
        AppOpsManager manager=activity.getSystemService(AppOpsManager.class);
        return manager!=null && manager.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),activity.getPackageName())==AppOpsManager.MODE_ALLOWED;
    }
    private boolean calendarAllowed() { return FamilyCalendar.allowed(activity); }
    @JavascriptInterface public void requestUsage() {
        if(Build.VERSION.SDK_INT<28)return;
        activity.runOnUiThread(()->{
            try {activity.startActivity(new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS));}
            catch(Exception ignored){}
        });
    }
    @JavascriptInterface public void requestCalendar() {
        if(!calendarAllowed())activity.runOnUiThread(()->activity.requestPermissions(
                new String[]{Manifest.permission.READ_CALENDAR},2));
    }
    @JavascriptInterface public synchronized boolean setLearning(boolean enabled) {
        JSONObject data=read();
        try {
            if(enabled && !usageAllowed())return false;
            if(enabled && data.optLong("since",0)==0)data.put("since",System.currentTimeMillis());
            if(!enabled)forget(data);
            if(!write(data))return false;
            WakeHistory.setEnabled(activity,enabled);
            return true;
        }catch(Exception e){return false;}
    }
    /** Lernen aus: Tageswerte löschen und die Automatik abschalten. Sie braucht danach eine neue Zustimmung. */
    private static void forget(JSONObject data) throws JSONException {
        data.remove("since");data.remove("history");
        JSONObject config=data.optJSONObject("config");
        if(config!=null)config.remove("mode");
    }
    /** Alle Lerndaten löschen und ab jetzt neu lernen. Modus, Grenzen und Kalenderwahl bleiben. */
    @JavascriptInterface public synchronized boolean resetLearning() {
        JSONObject data=read();
        try {
            data.remove("history");
            if(data.optLong("since",0)>0)data.put("since",System.currentTimeMillis());
            if(!write(data))return false;
            WakeHistory.clearDays(activity);
            return true;
        }catch(Exception e){return false;}
    }
    /** Modus, Grenzen und feste Tage. Die Seite prüft die Werte bei jedem Lesen noch einmal (SunriseIntelligence.config). */
    @JavascriptInterface public synchronized boolean saveConfig(String json) {
        if(json==null||json.length()>2000)return false;
        JSONObject data=read();
        try {
            JSONObject input=new JSONObject(json),safe=new JSONObject();
            for(String key:new String[]{"mode","fixed","relax","state","work","free"})if(input.has(key))safe.put(key,input.get(key));
            String mode=safe.optString("mode");
            if(("auto".equals(mode)||"adaptive".equals(mode))&&(!usageAllowed()||data.optLong("since",0)==0))return false;
            data.put("config",safe);
            return write(data);
        }catch(Exception e){return false;}
    }
    // Calendar choice is explicit. Never infer vacations from other family members' calendars.
    @JavascriptInterface public synchronized boolean setCalendars(String idsJson,String titlesJson) {
        JSONObject data=read();
        try {
            JSONArray ids=new JSONArray(idsJson),titles=new JSONArray(titlesJson);
            JSONObject wanted=new JSONObject().put("calendars",ids).put("titles",titles);
            if(ids.length()>0){
                // Nichts still weglassen: ungültige oder zu viele Angaben lehnt die App ab.
                if(!calendarAllowed()||titles.length()==0||IntelligenceStore.calendars(wanted).size()!=ids.length()
                        ||IntelligenceStore.titles(wanted).size()!=titles.length())return false;
                data.put("calendars",new JSONArray(IntelligenceStore.calendars(wanted)));
                data.put("titles",new JSONArray(IntelligenceStore.titles(wanted)));
            } else {data.remove("calendars");data.remove("titles");}
            data.remove("calendar");data.remove("title");
            return write(data);
        }catch(Exception e){return false;}
    }
    @JavascriptInterface public String calendars() {
        JSONArray list=new JSONArray();
        if(!calendarAllowed())return list.toString();
        try(Cursor c=activity.getContentResolver().query(CalendarContract.Calendars.CONTENT_URI,
                new String[]{CalendarContract.Calendars._ID, CalendarContract.Calendars.CALENDAR_DISPLAY_NAME,
                        CalendarContract.Calendars.ACCOUNT_NAME}, null,null,null)){
            if(c!=null)while(c.moveToNext()&&list.length()<200){
                JSONObject row=new JSONObject();
                row.put("id",c.getString(0));row.put("name",c.getString(1));row.put("account",c.getString(2));list.put(row);
            }
        } catch(Exception ignored){}
        return list.toString();
    }
    /** Zustand, Tageswerte und Einstellungen ohne Nutzungsereignisse: günstig genug für jede Anzeige. */
    @JavascriptInterface public synchronized String overview() {
        JSONObject result=new JSONObject();
        try { describe(result); }
        catch(Exception ignored){try{result.put("deferred",true);}catch(Exception unavailable){}}
        return result.toString();
    }
    private long describe(JSONObject result) throws JSONException {
        JSONObject data=read();
        long since=data.optLong("since",0);
        boolean allowed=usageAllowed();
        if(since>0 && !allowed){
            data.remove("since");data.remove("history");forget(data);
            if(!write(data))result.put("saveFailed",true);
            since=0; // Never return history without current permission.
        }
        WakeHistory.setEnabled(activity,since>0);
        result.put("usage",allowed);result.put("supported",Build.VERSION.SDK_INT>=28);
        result.put("enabled",since>0);result.put("calendarPermission",calendarAllowed());
        List<String> ids=IntelligenceStore.calendars(data),titles=IntelligenceStore.titles(data);
        result.put("calendars",new JSONArray(ids));
        result.put("titles",new JSONArray(titles));
        JSONArray history=allowed&&since>0?data.optJSONArray("history"):null;
        result.put("history",history==null?new JSONArray():history);
        result.put("alarms",since>0?WakeHistory.read(activity):new JSONArray());
        JSONObject config=data.optJSONObject("config");
        result.put("config",config==null?new JSONObject():config);
        result.put("changes",AlarmScheduler.autoChanges(activity));
        return since;
    }
    @JavascriptInterface public synchronized String snapshot() {
        JSONObject result=new JSONObject();
        try {
            long since=describe(result);
            result.put("events",new JSONArray());
            boolean deferred=AlarmScheduler.protectWake(activity);
            result.put("deferred",deferred);
            if(since>0 && !deferred){
                ZoneId zone=ZoneId.systemDefault();
                LocalDate today=LocalDate.now(zone);
                long from=Math.max(since,today.minusDays(3).atStartOfDay(zone).toInstant().toEpochMilli());
                long to=today.atStartOfDay(zone).toInstant().toEpochMilli();
                result.put("from",from);result.put("to",to);
                if(from<to){
                    UsageStatsManager manager=activity.getSystemService(UsageStatsManager.class);
                    UsageEvents events=manager==null?null:manager.queryEvents(from,to);
                    JSONArray filtered=new JSONArray();
                    UsageEvents.Event event=new UsageEvents.Event();
                    boolean truncated=false;
                    int scanned=0;
                    while(events!=null && events.hasNextEvent() && events.getNextEvent(event)){
                        if(++scanned>50000){truncated=true;break;}
                        int type=event.getEventType();
                        String kind=type==UsageEvents.Event.KEYGUARD_HIDDEN?"unlock":
                                (type==UsageEvents.Event.KEYGUARD_SHOWN||type==UsageEvents.Event.SCREEN_NON_INTERACTIVE?"lock":null);
                        if(kind!=null){
                            if(filtered.length()>=10000){truncated=true;break;}
                            JSONObject item=new JSONObject();item.put("t",event.getTimeStamp());item.put("kind",kind);filtered.put(item);
                        }
                    }
                    if(!truncated&&events!=null)result.put("events",filtered);
                    else result.put("deferred",true);
                }
            }
        }catch(Exception ignored){try{result.put("deferred",true);}catch(Exception unavailable){}}
        return result.toString();
    }
    @JavascriptInterface public synchronized boolean saveHistory(String json) {
        if(json.length()>10000||!usageAllowed())return false;
        JSONObject data=read();
        if(data.optLong("since",0)==0)return false;
        try {
            JSONArray input=new JSONArray(json),out=new JSONArray();
            if(input.length()>28)return false;
            java.util.HashSet<LocalDate> unique=new java.util.HashSet<>();
            LocalDate today=LocalDate.now(),cutoff=today.minusDays(28);
            for(int i=0;i<input.length();i++){
                JSONObject row=input.getJSONObject(i);
                LocalDate date=LocalDate.parse(row.getString("date"));
                if(date.isBefore(cutoff)||!date.isBefore(today)||!unique.add(date))return false;
                JSONObject safe=new JSONObject();safe.put("date",date.toString());
                for(String key:new String[]{"wake","evening"}){
                    boolean wake="wake".equals(key);
                    if(row.isNull(key))safe.put(key,JSONObject.NULL);
                    // Abende reichen bis 04:00 des Folgetags (1680).
                    else {int v=row.getInt(key);if(wake?(v<240||v>=720):(v<0||v>1680))return false;safe.put(key,v);}
                }
                int active=row.getInt("active");if(active<0||active>1440)return false;
                safe.put("active",active);out.put(safe);
            }
            data.put("history",out);return write(data);
        }catch(Exception e){return false;}
    }
    /** Eigene Urlaubstage der letzten 28 und nächsten 14 Tage. Keine Termintitel. */
    @JavascriptInterface public synchronized String vacationDays() {
        JSONObject result=new JSONObject();
        try {
            LocalDate today=LocalDate.now();
            FamilyCalendar.Days days=IntelligenceStore.days(activity,today.minusDays(28),today.plusDays(14));
            JSONArray list=new JSONArray();
            for(LocalDate date:days.vacation)list.put(date.toString());
            result.put("known",days.known());result.put("problem",days.problem);result.put("days",list);
        }catch(Exception ignored){}
        return result.toString();
    }
    /** Tomorrow only: all-day exact title, selected calendar, not declined/cancelled. No event titles returned. */
    @JavascriptInterface public synchronized String vacationTomorrow() {
        JSONObject result=new JSONObject();
        try {
            LocalDate tomorrow=LocalDate.now().plusDays(1);
            FamilyCalendar.Days days=IntelligenceStore.days(activity,tomorrow,tomorrow);
            result.put("known",days.known());result.put("vacation",days.vacation.contains(tomorrow));
        }catch(Exception ignored){}
        return result.toString();
    }
    /** Jede Anpassung der Automatik festhalten. Nur Datum, Uhrzeiten und ein Grund-Kürzel. */
    @JavascriptInterface public void logChange(String date,String from,String to,String reason) {
        AlarmScheduler.logAuto(activity,date,from,to,reason);
    }
}
