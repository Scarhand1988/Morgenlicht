package de.scarhand.morgenlicht;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Plant den gestellten Wecker nach Neustart, Zeitänderung oder App-Update neu.
 * LOCKED_BOOT_COMPLETED kommt schon vor dem ersten Entsperren – wichtig nach nächtlichen System-Updates.
 */
public class BootReceiver extends BroadcastReceiver {
    /** Nur diese Systemmeldungen (wie im Manifest). Andere Apps können den Empfänger sonst direkt auslösen. */
    private static final java.util.Set<String> ACTIONS = new java.util.HashSet<>(java.util.Arrays.asList(
            Intent.ACTION_LOCKED_BOOT_COMPLETED, Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED,
            Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED));

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (!ACTIONS.contains(action)) return;
        String name = action == null ? "?" : action.substring(action.lastIndexOf('.') + 1);
        AlarmLog.add(context, "System: " + name, "System: " + name);
        AlarmScheduler.restore(context);
        Extras.restore(context);
        if (Intent.ACTION_MY_PACKAGE_REPLACED.equals(action) && AlarmScheduler.unlocked(context)) {
            context.getSharedPreferences("update", Context.MODE_PRIVATE).edit()
                    .putLong("replaced",Updater.installedVersion(context)).apply();
        }
    }
}
