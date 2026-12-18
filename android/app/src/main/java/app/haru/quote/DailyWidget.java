package app.haru.quote;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.util.SizeF;
import android.widget.RemoteViews;

import java.time.LocalDate;
import java.util.List;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class DailyWidget extends AppWidgetProvider {
    private static final String SCRAP = "app.haru.quote.SCRAP_WIDGET";
    private static final String REFRESH = "app.haru.quote.REFRESH_WIDGET";
    private static final ExecutorService UPDATES = Executors.newSingleThreadExecutor();

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        String action = intent.getAction();
        if (SCRAP.equals(action) && intent.getData() != null) {
            String id = intent.getData().getLastPathSegment();
            if (Quotes.validId(id)) {
                toggleScrap(context,id);
                update(context);
            }
            return;
        }
        if (AppWidgetManager.ACTION_APPWIDGET_UPDATE.equals(action) || REFRESH.equals(action)
                || Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
                || Intent.ACTION_TIME_CHANGED.equals(action) || Intent.ACTION_TIMEZONE_CHANGED.equals(action)) {
            update(context);
        }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        // onReceive starts the shared refresh, including alarm scheduling.
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, android.os.Bundle options) {
        update(context);
    }

    static void requestUpdate(Context context) {
        context.sendBroadcast(new Intent(context, DailyWidget.class).setAction(REFRESH));
    }

    @Override
    public void onDeleted(Context context, int[] ids) {
        for (int id : ids) QuoteWidgetSettings.remove(context, id);
    }

    @Override
    public void onDisabled(Context context) {
        var manager = AppWidgetManager.getInstance(context);
        if (manager.getAppWidgetIds(new ComponentName(context, DailyWidget.class)).length == 0
                && manager.getAppWidgetIds(new ComponentName(context, CompactDailyWidget.class)).length == 0) {
            context.getSystemService(AlarmManager.class).cancel(alarm(context));
        }
    }

    private void update(Context context) {
        Context app = context.getApplicationContext();
        AppWidgetManager manager = AppWidgetManager.getInstance(app);
        ComponentName provider = new ComponentName(app, DailyWidget.class);
        ComponentName compact = new ComponentName(app, CompactDailyWidget.class);
        if (manager.getAppWidgetIds(provider).length == 0 && manager.getAppWidgetIds(compact).length == 0) return;

        Quotes store = new Quotes(app);
        LocalDate date = Quotes.today();
        String origin = store.server();
        drawAll(app, manager, provider, compact, origin, store.forDate(origin, date));
        long nextMidnight = date.plusDays(1).atStartOfDay(Quotes.SEOUL).toInstant().toEpochMilli();
        app.getSystemService(AlarmManager.class).setAndAllowWhileIdle(
                AlarmManager.RTC, nextMidnight, alarm(app));

        if (origin.isEmpty()) return;
        PendingResult result = goAsync();
        UPDATES.execute(() -> {
            try {
                if (store.refresh(origin, date) && origin.equals(store.server()) && date.equals(Quotes.today())) {
                    drawAll(app, manager, provider, compact, origin, store.forDate(origin, date));
                }
            } finally {
                result.finish();
            }
        });
    }

    static synchronized Set<String> pendingScraps(Context context) {
        return new HashSet<>(context.getSharedPreferences("widget_scraps",Context.MODE_PRIVATE)
                .getStringSet("pending",java.util.Collections.emptySet()));
    }

    static synchronized boolean isBookmarked(Context context, String id) {
        return context.getSharedPreferences("widget_scraps",Context.MODE_PRIVATE)
                .getStringSet("history",java.util.Collections.emptySet()).contains(id);
    }

    static synchronized void consumeScrap(Context context,String id,boolean bookmarked) {
        if (isBookmarked(context,id) != bookmarked) return;
        Set<String> pending = pendingScraps(context);
        pending.remove(id);
        context.getSharedPreferences("widget_scraps",Context.MODE_PRIVATE).edit().putStringSet("pending",pending).apply();
    }

    private static synchronized void toggleScrap(Context context,String id) {
        Set<String> pending = pendingScraps(context);
        pending.add(id);
        Set<String> history = new HashSet<>(context.getSharedPreferences("widget_scraps",Context.MODE_PRIVATE)
                .getStringSet("history",java.util.Collections.emptySet()));
        if (!history.remove(id)) history.add(id);
        context.getSharedPreferences("widget_scraps",Context.MODE_PRIVATE).edit()
                .putStringSet("pending",pending).putStringSet("history",history).apply();
    }

    static synchronized void setAppBookmark(Context context, String id, boolean bookmarked) {
        var preferences = context.getSharedPreferences("widget_scraps", Context.MODE_PRIVATE);
        Set<String> history = new HashSet<>(preferences.getStringSet("history",java.util.Collections.emptySet()));
        Set<String> pending = pendingScraps(context);
        boolean changed = bookmarked ? history.add(id) : history.remove(id);
        if (!bookmarked) pending.remove(id);
        preferences.edit().putStringSet("history",history).putStringSet("pending",pending).apply();
        if (changed) requestUpdate(context);
    }

    private static PendingIntent alarm(Context context) {
        Intent refresh = new Intent(context, DailyWidget.class).setAction(REFRESH);
        return PendingIntent.getBroadcast(context, 0, refresh, PendingIntent.FLAG_IMMUTABLE);
    }

    static void renderCached(Context context, AppWidgetManager manager, int id) {
        var info = manager.getAppWidgetInfo(id);
        if (info == null) return;
        Quotes store = new Quotes(context);
        String origin = store.server();
        draw(context, manager, id, info.provider.getClassName().equals(CompactDailyWidget.class.getName()),
                origin, store.forDate(origin, Quotes.today()));
    }

    private static void drawAll(Context context, AppWidgetManager manager, ComponentName provider,
                                ComponentName compact, String origin, List<Quotes.Quote> quotes) {
        for (int id : manager.getAppWidgetIds(provider)) draw(context, manager, id, false, origin, quotes);
        for (int id : manager.getAppWidgetIds(compact)) draw(context, manager, id, true, origin, quotes);
    }

    private static void draw(Context context, AppWidgetManager manager, int id, boolean compact,
                             String origin, List<Quotes.Quote> quotes) {
        var options = manager.getAppWidgetOptions(id);
        QuoteWidgetSettings settings = QuoteWidgetSettings.read(context,id);
        if (Build.VERSION.SDK_INT >= 31) {
            List<SizeF> sizes = options.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES);
            if (sizes != null && !sizes.isEmpty() && sizes.size() <= 16) {
                var layouts = new LinkedHashMap<SizeF,RemoteViews>();
                for (SizeF size : sizes) {
                    layouts.put(size, createView(context,id,compact,Math.round(size.getHeight()),settings,origin,quotes));
                }
                manager.updateAppWidget(id,new RemoteViews(layouts));
                return;
            }
        }
        int height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT);
        manager.updateAppWidget(id,createView(context,id,compact,height,settings,origin,quotes));
    }

    private static RemoteViews createView(Context context, int id, boolean compact, int height,
                                          QuoteWidgetSettings settings, String origin, List<Quotes.Quote> quotes) {
        boolean strip = height > 0 ? height < 96 : compact;
        RemoteViews view = new RemoteViews(context.getPackageName(),
                strip ? R.layout.compact_daily_widget : R.layout.daily_widget);
        view.setInt(R.id.widget_background, "setColorFilter", settings.color());
        view.setInt(R.id.widget_background, "setImageAlpha", settings.alpha());
        view.setTextColor(R.id.widget_quote, settings.ink());
        view.setTextColor(R.id.widget_author, settings.ink());
        view.setTextViewTextSize(R.id.widget_quote, android.util.TypedValue.COMPLEX_UNIT_SP, settings.font());
        view.setTextViewTextSize(R.id.widget_author, android.util.TypedValue.COMPLEX_UNIT_SP, 12);
        view.setInt(R.id.widget_scrap, "setColorFilter", settings.ink());
        view.setInt(R.id.widget_settings, "setColorFilter", settings.ink());
        if (strip && height > 0 && height < settings.font() * 2.7f
                * context.getResources().getConfiguration().fontScale) {
            view.setInt(R.id.widget_quote, "setMaxLines", 1);
        } else if (!strip && height >= 96 && height < 140) {
            view.setInt(R.id.widget_quote, "setMaxLines", 2);
        }
        Intent configure = new Intent(context, QuoteWidgetSettingsActivity.class)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        view.setOnClickPendingIntent(R.id.widget_settings,
                PendingIntent.getActivity(context, id, configure, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        Intent click = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (!quotes.isEmpty()) {
            Quotes.Quote quote = quotes.get(0);
            view.setTextViewText(R.id.widget_quote, quote.text());
            view.setTextViewText(R.id.widget_author, quote.author());
            view.setViewVisibility(R.id.widget_author, !strip && !quote.author().trim().isEmpty()
                    ? android.view.View.VISIBLE : android.view.View.GONE);
            boolean saved = context.getSharedPreferences("widget_scraps",Context.MODE_PRIVATE)
                    .getStringSet("history",java.util.Collections.emptySet()).contains(quote.id());
            view.setImageViewResource(R.id.widget_scrap,saved ? R.drawable.widget_bookmark_saved : R.drawable.widget_bookmark);
            view.setViewVisibility(R.id.widget_scrap,android.view.View.VISIBLE);
            Intent scrap = new Intent(context,DailyWidget.class).setAction(SCRAP)
                    .setData(new Uri.Builder().scheme("haru").authority("scrap").appendPath(quote.id()).build());
            view.setOnClickPendingIntent(R.id.widget_scrap,PendingIntent.getBroadcast(context,0,scrap,PendingIntent.FLAG_IMMUTABLE));
            click.setAction(Quotes.OPEN_QUOTE);
            click.setData(new Uri.Builder().scheme("haru").authority("quote").appendPath(quote.id())
                    .appendQueryParameter("origin", origin).build());
        } else {
            view.setViewVisibility(R.id.widget_scrap,android.view.View.GONE);
            view.setTextViewText(R.id.widget_quote, "오늘 읽을 문장이 아직 없어요.");
            view.setViewVisibility(R.id.widget_author, android.view.View.GONE);
        }
        PendingIntent open = PendingIntent.getActivity(context, 0, click, PendingIntent.FLAG_IMMUTABLE);
        view.setOnClickPendingIntent(R.id.widget_card, open);
        return view;
    }
}
