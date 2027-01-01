package app.haru.quote;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;

public final class MorningReminder extends BroadcastReceiver {
    static final String ID = "haru.morning.task";
    static final String OPEN = "app.haru.quote.OPEN_MORNING";
    private static final String FIRE = "app.haru.quote.MORNING_REMINDER";
    private static final int NOTIFICATION_ID = 2481;
    private static final String TIME = "time";
    private static final String COUNT = "count";
    private static final String DAILY = "daily";

    static String schedule(Context context, long at, int count, boolean daily) {
        NotificationManager notifications = notifications(context);
        notifications.createNotificationChannel(new NotificationChannel(
                ID, "오늘 할 일 알림", NotificationManager.IMPORTANCE_DEFAULT));
        if (!notifications.areNotificationsEnabled()
                || notifications.getNotificationChannel(ID).getImportance() == NotificationManager.IMPORTANCE_NONE) {
            cancel(context);
            return "denied";
        }
        if (at <= System.currentTimeMillis()) return "error";
        if (!preferences(context).edit().putLong(TIME, at).putInt(COUNT, count).putBoolean(DAILY, daily).commit()) return "error";
        try {
            setAlarm(context, at);
            notifications.cancel(NOTIFICATION_ID);
            return "scheduled";
        } catch (SecurityException error) {
            cancel(context);
            return "error";
        }
    }

    static void cancel(Context context) {
        preferences(context).edit().remove(TIME).remove(COUNT).remove(DAILY).commit();
        context.getSystemService(AlarmManager.class).cancel(alarmIntent(context, 0));
        notifications(context).cancel(NOTIFICATION_ID);
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(ID, Context.MODE_PRIVATE);
    }

    private static NotificationManager notifications(Context context) {
        return context.getSystemService(NotificationManager.class);
    }

    private static PendingIntent alarmIntent(Context context, long at) {
        Intent fire = new Intent(context, MorningReminder.class).setAction(FIRE).putExtra(TIME, at);
        return PendingIntent.getBroadcast(context, 0, fire, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void setAlarm(Context context, long at) {
        setAlarm(context, at, alarmIntent(context, at));
    }

    static void setAlarm(Context context, long at, PendingIntent reminder) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()) {
            try {
                alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, reminder);
                return;
            } catch (SecurityException ignored) {
                // Exact-alarm access can change after the check.
            }
        }
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, reminder);
    }

    private static void scheduleTomorrow(Context context, long at, ZoneId zone) {
        var time = Instant.ofEpochMilli(at).atZone(zone).toLocalTime();
        var next = LocalDate.now(zone).plusDays(1).atTime(time).atZone(zone).toInstant();
        long millis = next.toEpochMilli();
        preferences(context).edit().putLong(TIME, millis).apply();
        setAlarm(context, millis);
    }

    static void clearLegacyTasks(Context context) {
        SharedPreferences prefs = preferences(context);
        String saved = prefs.getString("individual.tasks", null);
        if (saved == null) return;
        try {
            var ids = new org.json.JSONObject(saved).keys();
            AlarmManager alarms = context.getSystemService(AlarmManager.class);
            while (ids.hasNext()) {
                String id = ids.next();
                Intent fire = new Intent(context, MorningReminder.class)
                        .setAction("app.haru.quote.TASK_REMINDER")
                        .setData(android.net.Uri.fromParts("haru-task", id, null));
                PendingIntent pending = PendingIntent.getBroadcast(context, 0, fire,
                        PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
                if (pending != null) alarms.cancel(pending);
            }
        } catch (org.json.JSONException ignored) {
            // A corrupt legacy schedule cannot be restored.
        }
        prefs.edit().remove("individual.tasks").apply();
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        clearLegacyTasks(context);
        if ("app.haru.quote.TASK_REMINDER".equals(intent.getAction())) return;
        long at = preferences(context).getLong(TIME, 0);
        if (at == 0) return;
        boolean daily = preferences(context).getBoolean(DAILY, false);
        ZoneId zone = ZoneId.systemDefault();
        if (!FIRE.equals(intent.getAction())) {
            if (at > System.currentTimeMillis()) setAlarm(context, at);
            else if (daily) scheduleTomorrow(context, at, zone);
            else preferences(context).edit().remove(TIME).remove(COUNT).apply();
            return;
        }
        if (at != intent.getLongExtra(TIME, 0)) return;
        int count = preferences(context).getInt(COUNT, 0);
        NotificationManager notifications = notifications(context);
        if (!notifications.areNotificationsEnabled()) {
            cancel(context);
            return;
        }
        if (daily) scheduleTomorrow(context, at, zone);
        else preferences(context).edit().remove(TIME).remove(COUNT).apply();
        if (!Instant.ofEpochMilli(at).atZone(zone).toLocalDate().equals(LocalDate.now(zone))) return;
        Intent destination = new Intent(context, MainActivity.class).setAction(OPEN)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent open = PendingIntent.getActivity(context, 0, destination, PendingIntent.FLAG_IMMUTABLE);
        Notification notification = new Notification.Builder(context, ID)
                .setSmallIcon(R.drawable.ic_quote)
                .setContentTitle("오늘 할 일 알림")
                .setContentText(count > 0 ? "오늘 할 일이 " + count + "개 있어요." : "오늘 할 일을 확인할 시간이에요.")
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setContentIntent(open)
                .setAutoCancel(true)
                .build();
        notifications.notify(NOTIFICATION_ID, notification);
    }
}
