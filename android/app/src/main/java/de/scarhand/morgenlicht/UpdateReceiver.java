package de.scarhand.morgenlicht;

import android.app.*;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

/** Rückmeldung des Android-Installers: Bestätigungsdialog anzeigen oder Fehler melden. */
public class UpdateReceiver extends BroadcastReceiver {
    private static final String CHANNEL = "update_confirmation";
    private static final int NOTICE = 42;

    private boolean notifyInstaller(Context context, Intent confirm, boolean german) {
        try {
            NotificationManager m = context.getSystemService(NotificationManager.class);
            if (m == null || !m.areNotificationsEnabled()) return false;
            NotificationChannel channel = new NotificationChannel(CHANNEL,
                    german ? "Updates bestätigen" : "Confirm updates", NotificationManager.IMPORTANCE_DEFAULT);
            channel.setSound(null, null);
            m.createNotificationChannel(channel);
            if (m.getNotificationChannel(CHANNEL).getImportance() == NotificationManager.IMPORTANCE_NONE) return false;
            PendingIntent open = PendingIntent.getActivity(context, NOTICE, confirm,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            m.notify(NOTICE, new Notification.Builder(context, CHANNEL)
                    .setSmallIcon(android.R.drawable.stat_sys_download_done)
                    .setContentTitle(german ? "Sunrise Clock aktualisieren" : "Update Sunrise Clock")
                    .setContentText(german ? "Tippen und Installation bestätigen" : "Tap to confirm installation")
                    .setContentIntent(open).setAutoCancel(true).setTimeoutAfter(60_000L).build());
            return true;
        } catch (RuntimeException ignored) { return false; }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onReceive(Context context, Intent intent) {
        if (!Updater.ACTION_INSTALLED.equals(intent.getAction())) return;
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        boolean german = Updater.german();
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (AlarmScheduler.protectWake(context)) {
                // Kein neuer Bestätigungsdialog oder später antippbarer Hinweis während des Weckfensters.
                NotificationManager m = context.getSystemService(NotificationManager.class);
                if (m != null) m.cancel(NOTICE);
                int sessionId = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1);
                if (sessionId >= 0) {
                    try { context.getPackageManager().getPackageInstaller().abandonSession(sessionId); }
                    catch (RuntimeException ignored) { }
                }
                Updater.toast(context, german ? "Update nach dem Wecken erneut starten." : "Retry the update after your alarm.");
                return;
            }
            if (confirm != null) {
                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                boolean posted = notifyInstaller(context, confirm, german);
                try {
                    context.startActivity(confirm);
                } catch (RuntimeException e) {
                    if (!posted) Updater.toast(context, german ? "Installation konnte nicht gestartet werden." : "Could not start the installation.");
                }
            } else {
                Updater.toast(context, german ? "Installationsdialog fehlt." : "Installer unavailable.");
            }
        } else {
            NotificationManager m = context.getSystemService(NotificationManager.class);
            if (m != null) m.cancel(NOTICE);
            if (status == PackageInstaller.STATUS_SUCCESS) return;
            String message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
            if (status == PackageInstaller.STATUS_FAILURE_ABORTED) return; // Abgebrochen: nichts zu melden
            Updater.toast(context, (german ? "Update nicht installiert" : "Update not installed")
                    + (message == null ? "" : ": " + message));
        }
        // STATUS_SUCCESS: Android startet die App nach dem Update neu (MY_PACKAGE_REPLACED plant den Wecker neu)
    }
}
