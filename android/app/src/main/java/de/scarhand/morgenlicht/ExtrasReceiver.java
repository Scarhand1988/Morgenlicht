package de.scarhand.morgenlicht;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Alarme und Knöpfe der Extras. Klingeln startet hier nie direkt, das macht nur der AlarmReceiver. */
public class ExtrasReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction() == null ? "" : intent.getAction();
        switch (action) {
            case AwakeCheck.ACTION_ASK:
                AwakeCheck.ask(context);
                break;
            case AwakeCheck.ACTION_RING:
                AwakeCheck.ring(context);
                break;
            case AwakeCheck.ACTION_YES:
                AwakeCheck.confirm(context);
                break;
            case EveningCheck.ACTION: {
                EveningCheck.register(context);
                Extras.async(goAsync(), () -> {
                    try {
                        EveningCheck.run(context);
                    } catch (RuntimeException error) {
                        AlarmLog.add(context, "Abend-Check gescheitert: " + error, "Evening check failed: " + error);
                    }
                });
                break;
            }
            case AlarmWidget.ACTION_SKIP: {
                // Der erste Tipp fragt nach, erst der zweite überspringt. Danach verfällt die Nachfrage von selbst.
                // Kein goAsync: Android stellt einer App Meldungen nacheinander zu, der zweite Tipp käme erst nach Ablauf an.
                if (AlarmWidget.skip(context)) {
                    Context app = context.getApplicationContext();
                    Extras.MAIN.postDelayed(() -> AlarmWidget.update(app), AlarmWidget.CONFIRM_MS + 200L);
                }
                break;
            }
            default:
        }
    }
}
