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
import android.net.Uri;
import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONException;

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

    private static final String TASK_FIRE = "app.haru.quote.TASK_REMINDER";
    private static final String TASKS = "individual.tasks";

    private static PendingIntent taskIntent(Context context, String id, long at) {
        Intent intent = new Intent(context, MorningReminder.class).setAction(TASK_FIRE)
                .setData(Uri.fromParts("haru-task", id, null)).putExtra(TIME, at);
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static boolean updateTasks(Context context, String payload) {
        if (payload == null || payload.length() > 48_000) return true;
        SharedPreferences prefs = preferences(context);
        JSONObject previous;
        JSONObject next = new JSONObject();
        try {
            previous = new JSONObject(prefs.getString(TASKS, "{}"));
            JSONArray items = new JSONArray(payload);
            if (items.length() > 32) return true;
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.getJSONObject(i);
                String id = item.getString("id");
                String label = item.getString("label");
                if (id.matches("[A-Za-z0-9_.-]{1,100}") && !label.trim().isEmpty() && label.length() <= 120
                        && item.getLong("at") > System.currentTimeMillis()) next.put(id, item);
            }
        } catch (JSONException error) { return true; }
        if (!prefs.edit().putString(TASKS, next.toString()).commit()) return true;
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        previous.keys().forEachRemaining(id -> {
            if (!next.has(id)) alarms.cancel(taskIntent(context, id, 0));
        });
        NotificationManager manager = notifications(context);
        manager.createNotificationChannel(new NotificationChannel(ID, "오늘 할 일 알림", NotificationManager.IMPORTANCE_DEFAULT));
        if (next.length() > 0 && (!manager.areNotificationsEnabled()
                || manager.getNotificationChannel(ID).getImportance() == NotificationManager.IMPORTANCE_NONE)) return false;
        scheduleTasks(context, next);
        return true;
    }

    static void rescheduleTasks(Context context) {
        try {
            scheduleTasks(context, new JSONObject(preferences(context).getString(TASKS, "{}")));
        } catch (JSONException ignored) {}
    }

    private static void scheduleTasks(Context context, JSONObject tasks) {
        tasks.keys().forEachRemaining(id -> {
            long at = tasks.optJSONObject(id).optLong("at");
            if (at > System.currentTimeMillis()) setAlarm(context, at, taskIntent(context, id, at));
        });
    }

    private static void deliverTask(Context context, Intent intent, JSONObject tasks) {
        if (intent.getData() == null) return;
        String id = intent.getData().getSchemeSpecificPart();
        JSONObject item = tasks.optJSONObject(id);
        if (item == null || item.optLong("at") != intent.getLongExtra(TIME, 0)) return;
        tasks.remove(id);
        if (!preferences(context).edit().putString(TASKS, tasks.toString()).commit()) return;
        NotificationManager manager = notifications(context);
        if (!manager.areNotificationsEnabled()) return;
        Intent destination = new Intent(context, MainActivity.class).setAction(OPEN)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent open = PendingIntent.getActivity(context, 0, destination, PendingIntent.FLAG_IMMUTABLE);
        manager.notify(id, NOTIFICATION_ID, new Notification.Builder(context, ID)
                .setSmallIcon(R.drawable.ic_quote).setContentTitle("할 일 알림")
                .setContentText(item.optString("label")).setContentIntent(open)
                .setVisibility(Notification.VISIBILITY_PRIVATE).setAutoCancel(true).build());
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        try {
            JSONObject tasks = new JSONObject(preferences(context).getString(TASKS, "{}"));
            if (TASK_FIRE.equals(intent.getAction())) {
                deliverTask(context, intent, tasks);
                return;
            }
            if (!FIRE.equals(intent.getAction())) scheduleTasks(context, tasks);
        } catch (JSONException ignored) {
            if (TASK_FIRE.equals(intent.getAction())) return;
        }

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
