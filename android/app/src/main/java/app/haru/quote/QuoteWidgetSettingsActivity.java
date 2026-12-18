package app.haru.quote;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.Spinner;
import android.widget.TextView;

import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

public final class QuoteWidgetSettingsActivity extends Activity {
    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        setResult(RESULT_CANCELED);
        int id = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        var manager = AppWidgetManager.getInstance(this);
        var info = manager.getAppWidgetInfo(id);
        if (info == null || !(info.provider.equals(new ComponentName(this, DailyWidget.class))
                || info.provider.equals(new ComponentName(this, CompactDailyWidget.class)))) {
            finish();
            return;
        }

        var settings = QuoteWidgetSettings.read(this,id);
        var scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        ViewCompat.setOnApplyWindowInsetsListener(scroll, (view, insets) -> {
            var bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            view.setPadding(bars.left,bars.top,bars.right,bars.bottom);
            return insets;
        });
        var content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(24),dp(18),dp(24),dp(24));
        scroll.addView(content);
        setContentView(scroll);

        var title = text("위젯 꾸미기",24);
        title.setTypeface(null,Typeface.BOLD);
        ViewCompat.setAccessibilityHeading(title,true);
        content.addView(title);
        var background = new FrameLayout(this);
        background.setPadding(dp(8),dp(8),dp(8),dp(8));
        background.setBackground(rounded(0xff52636e,22));
        var sample = text("작은 습관이 하루를 바꿔요.",settings.font());
        sample.setTypeface(Typeface.SERIF);
        sample.setGravity(Gravity.CENTER);
        sample.setPadding(dp(12),dp(16),dp(12),dp(16));
        background.addView(sample,new FrameLayout.LayoutParams(-1,-1));
        var previewParams = new LinearLayout.LayoutParams(-1,dp(114));
        previewParams.topMargin = dp(16);
        previewParams.bottomMargin = dp(20);
        content.addView(background,previewParams);

        var paletteTitle = text("배경색",16);
        content.addView(paletteTitle);
        var palette = new Spinner(this);
        palette.setId(View.generateViewId());
        paletteTitle.setLabelFor(palette.getId());
        var adapter = new ArrayAdapter<>(this,android.R.layout.simple_spinner_item,QuoteWidgetSettings.PALETTES);
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        palette.setAdapter(adapter);
        palette.setSelection(settings.palette());
        palette.setMinimumHeight(dp(48));
        content.addView(palette);
        var font = new SeekBar(this);
        font.setMax(10);
        font.setProgress(settings.font()-12);
        var opacity = new SeekBar(this);
        opacity.setMax(100);
        opacity.setProgress(settings.opacity());
        Runnable refresh = () -> {
            var appearance = new QuoteWidgetSettings(palette.getSelectedItemPosition(),font.getProgress()+12,opacity.getProgress());
            sample.setBackground(rounded((appearance.alpha()<<24) | (appearance.color() & 0xffffff),18));
            sample.setTextColor(appearance.ink());
            sample.setTextSize(appearance.font());
        };
        addSlider(content,font,"글자 크기",refresh,12,"sp");
        addSlider(content,opacity,"배경 불투명도",refresh,0,"%");
        palette.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override public void onItemSelected(AdapterView<?> parent, View view, int position, long itemId) { refresh.run(); }
            @Override public void onNothingSelected(AdapterView<?> parent) {}
        });

        var actions = new LinearLayout(this);
        actions.setGravity(Gravity.END);
        var cancel = new Button(this);
        cancel.setText("취소");
        cancel.setOnClickListener(view -> finish());
        var save = new Button(this);
        save.setText("저장");
        save.setBackgroundTintList(ColorStateList.valueOf(0xffdce5d9));
        save.setOnClickListener(view -> {
            new QuoteWidgetSettings(palette.getSelectedItemPosition(),font.getProgress()+12,opacity.getProgress()).save(this,id);
            DailyWidget.renderCached(this,manager,id);
            DailyWidget.requestUpdate(this);
            setResult(RESULT_OK,new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,id));
            finish();
        });
        actions.addView(cancel);
        actions.addView(save);
        content.addView(actions);
        refresh.run();
    }

    private void addSlider(LinearLayout parent, SeekBar slider, String label, Runnable change,
                           int offset, String unit) {
        var title = text(label+" "+(slider.getProgress()+offset)+unit,16);
        slider.setId(View.generateViewId());
        title.setLabelFor(slider.getId());
        slider.setMinimumHeight(dp(48));
        parent.addView(title);
        parent.addView(slider);
        slider.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar bar, int value, boolean fromUser) {
                title.setText(label+" "+(value+offset)+unit);
                change.run();
            }
            @Override public void onStartTrackingTouch(SeekBar bar) {}
            @Override public void onStopTrackingTouch(SeekBar bar) {}
        });
    }

    private TextView text(String value, int size) {
        var view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        return view;
    }

    private GradientDrawable rounded(int color,int radius) {
        var drawable = new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(dp(radius));
        return drawable;
    }

    private int dp(int value) {
        return Math.round(getResources().getDisplayMetrics().density * value);
    }
}
