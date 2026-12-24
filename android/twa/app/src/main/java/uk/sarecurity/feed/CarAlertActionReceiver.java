package uk.sarecurity.feed;

import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.core.app.RemoteInput;

/**
 * Handles the actions on the Android Auto version of an alert notification:
 *  - ACTION_REPLY: Android Auto only surfaces a MessagingStyle notification when it has a
 *    reply action. Spoken replies cannot be sent anywhere, so the reply is treated as an
 *    acknowledgement: the notification is dismissed and the existing Mark read action (if
 *    the web app provided one) is triggered.
 *  - ACTION_DISMISS: fallback Mark as read action when the web notification had no native
 *    Mark read action; simply dismisses the notification.
 */
public class CarAlertActionReceiver extends BroadcastReceiver {
    public static final String ACTION_REPLY = "uk.sarecurity.feed.action.CAR_REPLY";
    public static final String ACTION_DISMISS = "uk.sarecurity.feed.action.CAR_DISMISS";
    public static final String EXTRA_TAG = "tag";
    public static final String EXTRA_ID = "id";
    public static final String EXTRA_FOLLOWUP = "followup";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (!ACTION_REPLY.equals(action) && !ACTION_DISMISS.equals(action)) return;
        String tag = intent.getStringExtra(EXTRA_TAG);
        int id = intent.getIntExtra(EXTRA_ID, 0);
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) nm.cancel(tag, id);
            else nm.cancel(id);
        }
        if (ACTION_REPLY.equals(action)) {
            // Consume the dictated text; it is not sent anywhere.
            RemoteInput.getResultsFromIntent(intent);
            // Run the web app's own Mark read action so the alert is marked read as well.
            PendingIntent followup = intent.getParcelableExtra(EXTRA_FOLLOWUP);
            if (followup != null) {
                try { followup.send(context, 0, null); } catch (Exception ignored) {}
            }
        }
    }
}
