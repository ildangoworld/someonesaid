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

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;

public final class WakeReminder extends BroadcastReceiver {
    private static final String CHANNEL = "haru.morning.wake";
    private static final String FIRE = "app.haru.quote.WAKE_REMINDER";
    private static final int NOTIFICATION_ID = 2482;
    private static final String CLOCK = "clock";
    private static final String GOAL = "goal";
    private static final String AT = "at";

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(CHANNEL, Context.MODE_PRIVATE);
    }

    private static PendingIntent alarmIntent(Context context, long at) {
        Intent fire = new Intent(context, WakeReminder.class).setAction(FIRE).putExtra(AT, at);
        return PendingIntent.getBroadcast(context, 0, fire, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void cancel(Context context) {
        preferences(context).edit().clear().apply();
        context.getSystemService(AlarmManager.class).cancel(alarmIntent(context, 0));
        context.getSystemService(NotificationManager.class).cancel(NOTIFICATION_ID);
    }

    static String schedule(Context context, String clock, String goal) {
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        notifications.createNotificationChannel(new NotificationChannel(
                CHANNEL, "기상 알림", NotificationManager.IMPORTANCE_DEFAULT));
        if (!notifications.areNotificationsEnabled()
                || notifications.getNotificationChannel(CHANNEL).getImportance() == NotificationManager.IMPORTANCE_NONE) {
            cancel(context);
            return "denied";
        }
        SharedPreferences saved = preferences(context);
        long armed = saved.getLong(AT, 0);
        if (clock.equals(saved.getString(CLOCK, null)) && goal.equals(saved.getString(GOAL, ""))
                && armed > System.currentTimeMillis()) return "scheduled";
        saved.edit().putString(CLOCK, clock).putString(GOAL, goal).apply();
        return armNext(context, LocalTime.parse(clock)) ? "scheduled" : "error";
    }

    private static boolean armNext(Context context, LocalTime time) {
        ZoneId zone = ZoneId.systemDefault();
        LocalDate today = LocalDate.now(zone);
        Instant candidate = today.atTime(time).atZone(zone).toInstant();
        if (!candidate.isAfter(Instant.now())) candidate = today.plusDays(1).atTime(time).atZone(zone).toInstant();
        long at = candidate.toEpochMilli();
        preferences(context).edit().putLong(AT, at).apply();
        try {
            MorningReminder.setAlarm(context, at, alarmIntent(context, at));
            return true;
        } catch (SecurityException error) {
            preferences(context).edit().remove(AT).apply();
            return false;
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        SharedPreferences saved = preferences(context);
        String clock = saved.getString(CLOCK, null);
        if (clock == null) return;
        LocalTime time = LocalTime.parse(clock);
        if (!FIRE.equals(intent.getAction())) {
            armNext(context, time);
            return;
        }
        long at = intent.getLongExtra(AT, 0);
        if (at == 0 || at != saved.getLong(AT, 0)) return;
        armNext(context, time);
        if (!Instant.ofEpochMilli(at).atZone(ZoneId.systemDefault()).toLocalDate().equals(LocalDate.now())) return;
        String goal = saved.getString(GOAL, "");
        if (!goal.isEmpty()) {
            show(context, "나의 목표", goal);
            return;
        }

        PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                Quotes quotes = new Quotes(context);
                String origin = quotes.server();
                LocalDate day = Quotes.today();
                quotes.refresh(origin, day);
                var daily = quotes.forDate(origin, day);
                if (clock.equals(saved.getString(CLOCK, null)) && saved.getString(GOAL, "").isEmpty()
                        && saved.getLong(AT, 0) > at) {
                    show(context, "오늘의 문장", daily.isEmpty()
                            ? "오늘, 문장과 함께 잠시 쉬어 가요." : daily.get(0).text());
                }
            } finally {
                pending.finish();
            }
        }, "haru-wake-quote").start();
    }

    private static void show(Context context, String title, String body) {
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        if (!notifications.areNotificationsEnabled()) return;
        Intent destination = new Intent(context, MainActivity.class).setAction(MorningReminder.OPEN)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent open = PendingIntent.getActivity(context, 0, destination, PendingIntent.FLAG_IMMUTABLE);
        Notification notification = new Notification.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_quote)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setContentIntent(open)
                .setAutoCancel(true)
                .build();
        notifications.notify(NOTIFICATION_ID, notification);
    }
}
