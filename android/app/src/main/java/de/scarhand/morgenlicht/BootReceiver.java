package de.scarhand.morgenlicht;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Plant den gestellten Wecker nach Neustart, Zeitänderung oder App-Update neu.
 * LOCKED_BOOT_COMPLETED kommt schon vor dem ersten Entsperren – wichtig nach nächtlichen System-Updates.
 */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        String name = action == null ? "?" : action.substring(action.lastIndexOf('.') + 1);
        AlarmLog.add(context, "System: " + name, "System: " + name);
        AlarmScheduler.restore(context);
    }
}
