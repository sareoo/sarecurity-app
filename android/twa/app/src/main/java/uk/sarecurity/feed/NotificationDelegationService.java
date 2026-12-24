package uk.sarecurity.feed;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import androidx.core.app.RemoteInput;

import com.google.androidbrowserhelper.trusted.DelegationService;

/**
 * Notification delegation: the browser hands Web Push notifications to this service so they are
 * posted by Sarecurity (its name, icon and "Security alerts" channel) rather than by the browser.
 *
 * When the phone is connected to Android Auto, notifications are rebuilt as Android
 * Auto-compatible MessagingStyle notifications (category MESSAGE, with Reply and Mark as read
 * actions). Android Auto only surfaces notifications from apps that declare the "notification"
 * car app capability and use this shape, so this is what makes alerts appear and be read aloud
 * in the car while the phone's own notification shade is suppressed in driving mode.
 */
public class NotificationDelegationService extends DelegationService {
    private static final String CHANNEL_ID = "sarecurity_alerts";
    private static final String CHANNEL_NAME = "Security alerts";
    private static final String REMOTE_INPUT_KEY = "sf_car_reply";

    private NotificationManager manager() {
        return (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
    }

    private NotificationChannel ensureChannel(NotificationManager nm) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null;
        NotificationChannel channel = nm.getNotificationChannel(CHANNEL_ID);
        if (channel == null) {
            channel = new NotificationChannel(CHANNEL_ID, CHANNEL_NAME, NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("New articles that match your alert rules");
            nm.createNotificationChannel(channel);
        }
        return channel;
    }

    @Override
    public boolean onNotifyNotificationWithChannel(@NonNull String platformTag, int platformId,
            @NonNull Notification notification, @NonNull String channelName) {
        if (!NotificationManagerCompat.from(this).areNotificationsEnabled()) return false;
        NotificationManager nm = manager();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = ensureChannel(nm);
            if (channel != null && channel.getImportance() == NotificationManager.IMPORTANCE_NONE) return false;
        }

        // Connected to Android Auto: post a car-compatible notification instead of the plain one.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && CarConnection.isCarConnected(this)) {
            Notification carNotification = buildCarNotification(platformTag, platformId, notification);
            if (carNotification != null) {
                nm.notify(platformTag, platformId, carNotification);
                return true;
            }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder builder = Notification.Builder.recoverBuilder(this, notification);
            builder.setChannelId(CHANNEL_ID);
            builder.setSmallIcon(AppIcons.notificationIconRes(this));
            Bitmap largeIcon = AppIcons.notificationLargeIcon(this);
            if (largeIcon != null) builder.setLargeIcon(largeIcon);
            if (notification.getGroupAlertBehavior() == Notification.GROUP_ALERT_SUMMARY) {
                builder.setGroupAlertBehavior(Notification.GROUP_ALERT_ALL);
            }
            notification = builder.build();
        }
        nm.notify(platformTag, platformId, notification);
        return true;
    }

    private Notification buildCarNotification(String platformTag, int platformId, Notification original) {
        if ((original.flags & Notification.FLAG_ONGOING_EVENT) != 0) return null;
        Bundle extras = original.extras;
        CharSequence rawTitle = extras != null ? extras.getCharSequence(Notification.EXTRA_TITLE) : null;
        CharSequence rawBig = extras != null ? extras.getCharSequence(Notification.EXTRA_BIG_TEXT) : null;
        CharSequence rawText = extras != null ? extras.getCharSequence(Notification.EXTRA_TEXT) : null;
        String appName = getString(R.string.app_name);
        String title = rawTitle != null && rawTitle.toString().trim().length() > 0
                ? rawTitle.toString().trim() : appName;
        String body = rawBig != null && rawBig.toString().trim().length() > 0
                ? rawBig.toString().trim()
                : (rawText != null ? rawText.toString().trim() : "");
        if (body.isEmpty()) body = title;
        long when = original.when != 0 ? original.when : System.currentTimeMillis();

        Person self = new Person.Builder().setName("You").setKey("self").build();
        Person sender = new Person.Builder().setName(appName).setKey("sarecurity").setImportant(true).build();
        NotificationCompat.MessagingStyle style = new NotificationCompat.MessagingStyle(self);
        style.setGroupConversation(false);
        style.setConversationTitle(title);
        style.addMessage(body, when, sender);

        // Android Auto needs both a reply action (with RemoteInput) and a mark-as-read action
        // before it will show and read out a MessagingStyle notification.
        PendingIntent originalMarkRead = findMarkReadAction(original);
        // A spoken reply cannot go anywhere; acknowledge the alert by also running the web
        // app's Mark read action when it exists.
        PendingIntent replyIntent = actionIntent(
                CarAlertActionReceiver.ACTION_REPLY, platformTag, platformId, true, originalMarkRead);
        RemoteInput remoteInput = new RemoteInput.Builder(REMOTE_INPUT_KEY)
                .setLabel(getString(R.string.car_reply))
                .build();
        NotificationCompat.Action replyAction = new NotificationCompat.Action.Builder(
                R.drawable.ic_car_reply, getString(R.string.car_reply), replyIntent)
                .addRemoteInput(remoteInput)
                .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
                .setShowsUserInterface(false)
                .setAllowGeneratedReplies(true)
                .build();

        PendingIntent markReadIntent = originalMarkRead != null
                ? originalMarkRead
                : actionIntent(CarAlertActionReceiver.ACTION_DISMISS, platformTag, platformId, false, null);
        NotificationCompat.Action markReadAction = new NotificationCompat.Action.Builder(
                R.drawable.ic_car_check, getString(R.string.car_mark_read), markReadIntent)
                .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ)
                .setShowsUserInterface(false)
                .build();

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(AppIcons.notificationIconRes(this))
                .setStyle(style)
                .setContentTitle(title)
                .setContentText(body)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setShowWhen(true)
                .setWhen(when)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .addAction(replyAction)
                .addAction(markReadAction);
        if (original.contentIntent != null) builder.setContentIntent(original.contentIntent);
        Bitmap largeIcon = AppIcons.notificationLargeIcon(this);
        if (largeIcon != null) builder.setLargeIcon(largeIcon);
        return builder.build();
    }

    private PendingIntent findMarkReadAction(Notification original) {
        Notification.Action[] actions = original.actions;
        if (actions == null) return null;
        for (Notification.Action action : actions) {
            if (action == null || action.actionIntent == null) continue;
            String label = action.title == null ? "" : action.title.toString().trim().toLowerCase();
            if (label.equals("mark read") || label.equals("mark as read")) return action.actionIntent;
        }
        return null;
    }

    private PendingIntent actionIntent(String action, String tag, int id, boolean mutable, PendingIntent followup) {
        String safeTag = tag == null ? "" : tag;
        Intent intent = new Intent(this, CarAlertActionReceiver.class)
                .setAction(action)
                .setData(Uri.parse("sarecurity://car/" + action + "/" + Uri.encode(safeTag) + "/" + id))
                .putExtra(CarAlertActionReceiver.EXTRA_TAG, tag)
                .putExtra(CarAlertActionReceiver.EXTRA_ID, id);
        if (followup != null) intent.putExtra(CarAlertActionReceiver.EXTRA_FOLLOWUP, followup);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT
                | (mutable ? PendingIntent.FLAG_MUTABLE : PendingIntent.FLAG_IMMUTABLE);
        return PendingIntent.getBroadcast(this, mutable ? 9101 : 9102, intent, flags);
    }

    @Override
    public boolean onAreNotificationsEnabled(@NonNull String channelName) {
        if (!NotificationManagerCompat.from(this).areNotificationsEnabled()) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = manager().getNotificationChannel(CHANNEL_ID);
            if (channel != null && channel.getImportance() == NotificationManager.IMPORTANCE_NONE) return false;
        }
        return true;
    }
}
