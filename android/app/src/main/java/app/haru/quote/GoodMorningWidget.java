package app.haru.quote;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.time.format.FormatStyle;
import java.util.ArrayList;
import java.util.HashMap;

public final class GoodMorningWidget extends AppWidgetProvider {
    private static final String PREFS = "morning_widget";
    private static final String SNAPSHOT = "snapshot";
    private static final int[] ROWS = {
        R.id.morning_task_1, R.id.morning_task_2, R.id.morning_task_3, R.id.morning_task_4
    };

    static void save(Context context, String payload) {
        if (payload.length() > 12_000) return;
        try {
            JSONObject data = new JSONObject(payload);
            if (data.getString("goal").length() > 120 || data.getJSONArray("tasks").length() > 6
                    || data.getJSONArray("wakes").length() > 7) return;
        } catch (JSONException error) {
            return;
        }
        var preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (payload.equals(preferences.getString(SNAPSHOT, ""))) return;
        preferences.edit().putString(SNAPSHOT, payload).apply();
        refresh(context);
    }

    private static void refresh(Context context) {
        var manager = AppWidgetManager.getInstance(context);
        var provider = new ComponentName(context, GoodMorningWidget.class);
        for (int id : manager.getAppWidgetIds(provider)) render(context, manager, id, manager.getAppWidgetOptions(id));
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) render(context, manager, id, manager.getAppWidgetOptions(id));
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
                || Intent.ACTION_DATE_CHANGED.equals(action) || Intent.ACTION_TIME_CHANGED.equals(action)
                || Intent.ACTION_TIMEZONE_CHANGED.equals(action)) refresh(context);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        render(context, manager, id, options);
    }

    private static void render(Context context, AppWidgetManager manager, int id, Bundle options) {
        JSONObject snapshot;
        try {
            snapshot = new JSONObject(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                    .getString(SNAPSHOT, "{}"));
        } catch (JSONException error) {
            snapshot = new JSONObject();
        }

        var views = new RemoteViews(context.getPackageName(), R.layout.good_morning_widget);
        var today = LocalDate.now();
        String day = today.toString();
        boolean landscape = context.getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
        int height = options.getInt(landscape ? AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT
                : AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT));
        int width = options.getInt(landscape ? AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH
                : AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH));
        boolean large = height >= 260 && width >= 210;
        String goal = snapshot.optString("goal");
        views.setTextViewText(R.id.morning_widget_goal, goal.trim().isEmpty() ? context.getString(R.string.morning_widget_no_goal) : goal);
        views.setViewVisibility(R.id.morning_widget_brief, large ? View.VISIBLE : View.GONE);
        if (large) {
            views.setTextViewText(R.id.morning_widget_date, today.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM)));
            var weather = snapshot.optJSONObject("weather");
            boolean hasWeather = weather != null && day.equals(weather.optString("day"));
            views.setViewVisibility(R.id.morning_widget_weather, hasWeather ? View.VISIBLE : View.GONE);
            if (hasWeather) {
                views.setTextViewText(R.id.morning_widget_weather, context.getString(R.string.morning_widget_weather,
                        weather.optString("label"), weather.optString("condition"), weather.optInt("low"), weather.optInt("high")));
            }
            drawWakeChart(context, views, snapshot.optJSONArray("wakes"), today, width);
        }

        var tasks = new ArrayList<JSONObject>();
        var source = snapshot.optJSONArray("tasks");
        if (source != null) for (int index = 0; index < source.length(); index++) {
            var task = source.optJSONObject(index);
            if (task != null && (task.isNull("doneOn") || day.equals(task.optString("doneOn")))) tasks.add(task);
        }
        int limit = large ? 4 : 2;
        int shown = Math.min(tasks.size(), limit);
        for (int index = 0; index < ROWS.length; index++) {
            int row = ROWS[index];
            if (index < shown) {
                var task = tasks.get(index);
                String label = task.optString("label");
                boolean done = !task.isNull("doneOn");
                views.setTextViewText(row, (done ? "✓  " : "○  ") + label);
                views.setContentDescription(row, context.getString(done ? R.string.morning_widget_completed
                        : R.string.morning_widget_pending, label));
            }
            views.setViewVisibility(row, index < shown ? View.VISIBLE : View.GONE);
        }
        views.setViewVisibility(R.id.morning_widget_empty, shown == 0 ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.morning_widget_more, tasks.size() > limit ? View.VISIBLE : View.GONE);
        var intent = new Intent(context, MainActivity.class).setAction(MorningReminder.OPEN)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP);
        views.setOnClickPendingIntent(R.id.morning_widget_card, PendingIntent.getActivity(
                context, 4, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        manager.updateAppWidget(id, views);
    }

    private static void drawWakeChart(Context context, RemoteViews views, JSONArray wakes, LocalDate today, int widgetWidth) {
        var times = new HashMap<String, LocalTime>();
        if (wakes != null) for (int i = 0; i < wakes.length(); i++) {
            var wake = wakes.optJSONObject(i);
            if (wake == null) continue;
            try {
                times.put(wake.getString("day"), LocalTime.parse(wake.getString("time")));
            } catch (RuntimeException | JSONException ignored) {
                // Skip unreadable records without losing the other days.
            }
        }
        int low = times.values().stream().mapToInt(t -> t.toSecondOfDay() / 60).min().orElse(0) - 15;
        int high = Math.max(low + 60, times.values().stream().mapToInt(t -> t.toSecondOfDay() / 60).max().orElse(0) + 15);
        // The card and briefing panel together inset the chart by 38 dp.
        int chartWidth = Math.max(1, widgetWidth - 38) * 2;
        int chartHeight = 84; // 42 dp at the same 2x drawing scale.
        var chart = Bitmap.createBitmap(chartWidth, chartHeight, Bitmap.Config.ARGB_8888);
        var canvas = new Canvas(chart);
        var paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setTextAlign(Paint.Align.CENTER);
        paint.setTextSize(Math.min(20f, chartWidth / 21f));
        var description = new StringBuilder(context.getString(R.string.morning_widget_wake_chart));
        var clock = DateTimeFormatter.ofPattern("HH:mm");
        for (int index = 0; index < 7; index++) {
            var date = today.minusDays(6 - index);
            var time = times.get(date.toString());
            float x = (index + .5f) * chartWidth / 7;
            paint.setColor(context.getColor(R.color.morning_widget_muted));
            canvas.drawText(Integer.toString(date.getDayOfMonth()), x, 55, paint);
            if (time != null) {
                paint.setColor(context.getColor(R.color.morning_widget_accent));
                float y = 7 + 28f * (high - time.toSecondOfDay() / 60) / (high - low);
                canvas.drawCircle(x, y, 4f, paint);
            }
            paint.setColor(context.getColor(R.color.morning_widget_ink));
            canvas.drawText(time == null ? "—" : time.format(clock), x, 77, paint);
            description.append(". ").append(date.getDayOfMonth()).append("일 ")
                    .append(time == null ? context.getString(R.string.morning_widget_no_record) : time.format(clock));
        }
        views.setImageViewBitmap(R.id.morning_widget_chart, chart);
        views.setContentDescription(R.id.morning_widget_chart, description.toString());
    }
}
