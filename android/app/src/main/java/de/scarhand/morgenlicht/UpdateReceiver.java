package de.scarhand.morgenlicht;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

/** Rückmeldung des Android-Installers: Bestätigungsdialog anzeigen oder Fehler melden. */
public class UpdateReceiver extends BroadcastReceiver {
    @Override
    @SuppressWarnings("deprecation")
    public void onReceive(Context context, Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        boolean german = Updater.german();
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm != null) {
                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                try {
                    context.startActivity(confirm);
                } catch (RuntimeException e) {
                    Updater.toast(context, german ? "Installation konnte nicht gestartet werden." : "Could not start the installation.");
                }
            }
        } else if (status != PackageInstaller.STATUS_SUCCESS) {
            String message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
            if (status == PackageInstaller.STATUS_FAILURE_ABORTED) return; // Abgebrochen: nichts zu melden
            Updater.toast(context, (german ? "Update nicht installiert" : "Update not installed")
                    + (message == null ? "" : ": " + message));
        }
        // STATUS_SUCCESS: Android startet die App nach dem Update neu (MY_PACKAGE_REPLACED plant den Wecker neu)
    }
}
