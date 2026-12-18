package app.haru.quote;

import android.content.Context;
import android.content.SharedPreferences;

record QuoteWidgetSettings(int palette, int font, int opacity) {
    static final String[] PALETTES = {"종이", "연녹색", "바다", "밤"};
    private static final int[] COLORS = {0xfff8e8da, 0xffdce5d9, 0xff172b47, 0xff253b37};

    static QuoteWidgetSettings read(Context context, int id) {
        var preferences = preferences(context);
        return new QuoteWidgetSettings(preferences.getInt(id + ".palette", 0),
                preferences.getInt(id + ".font", 16), preferences.getInt(id + ".opacity", 100));
    }

    void save(Context context, int id) {
        preferences(context).edit().putInt(id + ".palette", palette)
                .putInt(id + ".font", font).putInt(id + ".opacity", opacity).apply();
    }

    static void remove(Context context, int id) {
        preferences(context).edit().remove(id + ".palette").remove(id + ".font")
                .remove(id + ".opacity").apply();
    }

    int color() { return COLORS[palette]; }
    int alpha() { return Math.round(opacity * 2.55f); }
    int ink() { return palette >= 2 || opacity < 65 ? 0xfff8fafb : 0xff26332f; }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences("quote_widget_appearance", Context.MODE_PRIVATE);
    }
}
