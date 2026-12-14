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
        AlarmScheduler.restore(context);
    }
}
