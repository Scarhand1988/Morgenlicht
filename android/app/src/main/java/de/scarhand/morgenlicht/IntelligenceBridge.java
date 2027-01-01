package de.scarhand.morgenlicht;

import android.Manifest;
import android.app.AppOpsManager;
import android.app.Activity;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.ContentUris;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Process;
import android.provider.CalendarContract;
import android.provider.Settings;
import android.util.AtomicFile;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;

/** Opt-in read-only Android data bridge. Only aggregate history is saved, outside Android backups. */
final class IntelligenceBridge {
    private final Activity activity;
    private final AtomicFile state;
    IntelligenceBridge(Activity activity) {
        this.activity=activity;
        this.state=new AtomicFile(new File(activity.getNoBackupFilesDir(),"sunrise-intelligence.json"));
    }
    private JSONObject read() {
        try { return new JSONObject(new String(state.readFully(), StandardCharsets.UTF_8)); }
        catch(Exception ignored) { return new JSONObject(); }
    }
    private boolean write(JSONObject data) {
        FileOutputStream out=null;
        try {
            out=state.startWrite();
            out.write(data.toString().getBytes(StandardCharsets.UTF_8));
            state.finishWrite(out);
            return true;
        } catch(Exception failure) {
            if(out!=null)state.failWrite(out);
            return false;
        }
    }
    private boolean usageAllowed() {
        if(Build.VERSION.SDK_INT<28)return false;
        AppOpsManager manager=activity.getSystemService(AppOpsManager.class);
        return manager!=null && manager.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),activity.getPackageName())==AppOpsManager.MODE_ALLOWED;
    }
    private boolean calendarAllowed() {
        return activity.checkSelfPermission(Manifest.permission.READ_CALENDAR)==PackageManager.PERMISSION_GRANTED;
    }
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
            if(!enabled){data.remove("since");data.remove("history");}
            return write(data);
        }catch(Exception e){return false;}
    }
    // Calendar choice is explicit. Never infer vacations from other family members' calendars.
    @JavascriptInterface public synchronized boolean setCalendar(String id,String title) {
        JSONObject data=read();
        try {
            if(id.isEmpty()){data.remove("calendar");data.remove("title");return write(data);}
            if(!calendarAllowed()||!id.matches("[0-9]{1,18}")||title.trim().isEmpty()||title.length()>80)return false;
            data.put("calendar",id);data.put("title",title.trim());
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
    @JavascriptInterface public synchronized String snapshot() {
        JSONObject data=read(), result=new JSONObject();
        try {
            long since=data.optLong("since",0);
            boolean allowed=usageAllowed();
            if(since>0 && !allowed){
                data.remove("since");data.remove("history");
                if(!write(data))result.put("saveFailed",true);
                since=0; // Never return history without current permission.
            }
            result.put("usage",allowed);result.put("supported",Build.VERSION.SDK_INT>=28);
            result.put("enabled",since>0);result.put("calendarPermission",calendarAllowed());
            result.put("calendar",data.optString("calendar",""));result.put("title",data.optString("title","Urlaub"));
            result.put("history",allowed&&since>0?data.optJSONArray("history"):new JSONArray());
            result.put("events",new JSONArray());
            boolean deferred=AlarmScheduler.protectWake(activity);
            result.put("deferred",deferred);
            if(since>0 && allowed && !deferred){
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
                    if(row.isNull(key))safe.put(key,JSONObject.NULL);
                    else {int v=row.getInt(key);if(v<0||v>=1440||("wake".equals(key)&&(v<240||v>=720)))return false;safe.put(key,v);}
                }
                int active=row.getInt("active");if(active<0||active>1440)return false;
                safe.put("active",active);out.put(safe);
            }
            data.put("history",out);return write(data);
        }catch(Exception e){return false;}
    }
    /** Tomorrow only: all-day exact title, selected calendar, not declined/cancelled. No event titles returned. */
    @JavascriptInterface public synchronized String vacationTomorrow() {
        JSONObject result=new JSONObject();
        try {
            result.put("known",false);result.put("vacation",false);
            JSONObject data=read();
            String id=data.optString("calendar"), title=data.optString("title");
            if(!calendarAllowed()||!id.matches("[0-9]{1,18}")||title.isEmpty())return result.toString();
            try(Cursor calendar=activity.getContentResolver().query(CalendarContract.Calendars.CONTENT_URI,
                    new String[]{CalendarContract.Calendars._ID},
                    CalendarContract.Calendars._ID+"=?",new String[]{id},null)){
                if(calendar==null||!calendar.moveToFirst())return result.toString();
            }
            LocalDate tomorrow=LocalDate.now().plusDays(1);
            long start=tomorrow.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli();
            long end=tomorrow.plusDays(1).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli();
            Uri.Builder uri=CalendarContract.Instances.CONTENT_URI.buildUpon();
            ContentUris.appendId(uri,start-86400000L);ContentUris.appendId(uri,end+86400000L);
            String[] columns={CalendarContract.Instances.TITLE,CalendarContract.Instances.BEGIN,
                    CalendarContract.Instances.END,CalendarContract.Instances.ALL_DAY,
                    CalendarContract.Instances.SELF_ATTENDEE_STATUS,CalendarContract.Instances.STATUS};
            try(Cursor c=activity.getContentResolver().query(uri.build(),columns,
                    CalendarContract.Instances.CALENDAR_ID+"=?",new String[]{id},null)){
                if(c==null)return result.toString();
                boolean vacation=false;
                while(c.moveToNext()){
                    if(c.getInt(3)==1 && c.getLong(1)<=start && c.getLong(2)>=end &&
                            c.getInt(4)!=CalendarContract.Attendees.ATTENDEE_STATUS_DECLINED &&
                            c.getInt(5)!=CalendarContract.Events.STATUS_CANCELED &&
                            title.equalsIgnoreCase(c.getString(0)==null?"":c.getString(0).trim()))vacation=true;
                }
                result.put("known",true);result.put("vacation",vacation);
            }
        }catch(Exception ignored){}
        return result.toString();
    }
}
