package app.haru.quote;

import android.Manifest;
import android.app.AlertDialog;
import android.content.pm.PackageManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebChromeClient;
import android.webkit.ValueCallback;
import android.util.Base64;
import androidx.core.content.FileProvider;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.contract.ActivityResultContracts;

import java.io.IOException;
import java.io.InputStream;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;

public final class MainActivity extends ComponentActivity {
    private void syncMorningWidget(WebView browser) {
        if (browser != web || !hasTrustedPage(browser)) return;
        browser.evaluateJavascript("window.haruMorningWidgetSnapshot?.() ?? null", result -> {
            if (result == null || browser != web || !hasTrustedPage(browser)) return;
            try {
                Object decoded = new org.json.JSONTokener(result).nextValue();
                if (decoded instanceof String payload) GoodMorningWidget.save(this, payload);
            } catch (org.json.JSONException ignored) {
                // Older web builds do not have a widget snapshot.
            }
        });
    }

    private static final int PAPER = Color.rgb(255, 249, 243);
    private static final int CARD = Color.rgb(248, 232, 218);
    private static final int INK = Color.rgb(55, 42, 36);
    private static final int ACCENT = Color.rgb(114, 69, 52);

    private Quotes store;
    private ThemePackBilling themePack;
    private LinearLayout root;
    private android.widget.FrameLayout windowContent;
    private View launchSplash;
    private long launchStarted;
    private boolean launchFinished;
    private WebView web;
    private ValueCallback<Uri[]> photoResult;
    private static final int PICK_THEME_PHOTO = 34;
    private static final int SAVE_QUOTE_IMAGE = 35;
    private static final int EXPORT_MORNING_BACKUP = 36;
    private static final int IMPORT_MORNING_BACKUP = 37;
    private static final int MAX_BACKUP_BYTES = 1_000_000;
    private byte[] pendingMorningBackup;
    private String requestedId;
    private String requestedOrigin;
    private LocalDate readerDate;
    private Quotes.Quote offlineAlternate;
    private final java.util.Set<String> offlineSeen = new java.util.HashSet<>();
    private boolean requestedMorning;
    private boolean pageLoaded;
    private boolean connectionFailed;
    private boolean didRetryConnection;
    private long foregroundAt;
    private long deliveredForeground;
    private Long pendingReminderAt;
    private int pendingReminderCount;
    private boolean pendingReminderDaily;
    private WebView pendingReminderBrowser;
    private boolean askingNotificationPermission;
    private java.util.function.Consumer<Boolean> pendingTaskPermission;
    private java.util.function.Consumer<Boolean> pendingWakePermission;
    private final androidx.activity.result.ActivityResultLauncher<String> notificationPermission =
            registerForActivityResult(new ActivityResultContracts.RequestPermission(), granted -> {
                askingNotificationPermission = false;
                var resolveWake = pendingWakePermission;
                pendingWakePermission = null;
                if (resolveWake != null) resolveWake.accept(granted);
                var resolveTask = pendingTaskPermission;
                pendingTaskPermission = null;
                if (resolveTask != null) resolveTask.accept(granted);
                if (pendingReminderAt == null) return;
                long at = pendingReminderAt;
                WebView browser = pendingReminderBrowser;
                pendingReminderAt = null;
                pendingReminderBrowser = null;
                if (hasTrustedPage(browser)) {
                    reportReminder(browser, granted ? MorningReminder.schedule(this, at, pendingReminderCount, pendingReminderDaily) : "denied");
                }
            });
    private final OnBackPressedCallback readerBack = new OnBackPressedCallback(false) {
        @Override
        public void handleOnBackPressed() {
            if (web != null && web.canGoBack()) {
                web.goBack();
            } else {
                requestedId = null;
                requestedOrigin = null;
                open();
            }
        }
    };

    @Override
    protected void onCreate(Bundle state) {
        launchStarted = android.os.SystemClock.uptimeMillis();
        super.onCreate(state);
        store = new Quotes(this);
        readIntent(getIntent());
        if (state != null && !requestedMorning) {
            requestedId = state.getString("id");
            requestedOrigin = state.getString("origin");
        }
        getOnBackPressedDispatcher().addCallback(this, readerBack);
        open();
        DailyWidget.requestUpdate(this);
    }

    @Override
    protected void onStart() {
        super.onStart();
        foregroundAt = System.currentTimeMillis();
        if (connectionFailed) open();
        syncForeground(web);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) syncWidgetScraps(web);
        if (!connectionFailed && web == null && requestedId == null && readerDate != null && !readerDate.equals(Quotes.today())) {
            open();
        }
    }

    private boolean hasTrustedPage(WebView browser) {
        return browser != null && browser == web && browser.getUrl() != null
                && sameOrigin(store.server(), Uri.parse(browser.getUrl()));
    }

    private void syncForeground(WebView browser) {
        if (!pageLoaded || foregroundAt == 0 || foregroundAt == deliveredForeground || !hasTrustedPage(browser)) return;
        deliveredForeground = foregroundAt;
        browser.evaluateJavascript("window.dispatchEvent(new CustomEvent('haru:foreground',{detail:{at:"
                + foregroundAt + "}}))", null);
    }

    private void reportReminder(WebView browser, String status) {
        if (!hasTrustedPage(browser)) return;
        browser.evaluateJavascript("window.dispatchEvent(new CustomEvent('haru:morning-reminder',{detail:{id:'"
                + MorningReminder.ID + "',status:'" + status + "'}}))", null);
    }

    private void updateReminder(WebView browser, String value, String rawCount, boolean daily) {
        if (value == null || value.length() > 40) return;
        if (value.isEmpty()) {
            pendingReminderAt = null;
            pendingReminderBrowser = null;
            MorningReminder.cancel(this);
            reportReminder(browser, "cancelled");
            return;
        }
        long at;
        int count;
        try {
            at = Instant.parse(value).toEpochMilli();
            count = rawCount == null ? 0 : Integer.parseInt(rawCount);
        } catch (DateTimeParseException | ArithmeticException | NumberFormatException error) {
            reportReminder(browser, "error");
            return;
        }
        if (at <= System.currentTimeMillis()) {
            reportReminder(browser, "error");
            return;
        }
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            pendingReminderAt = at;
            pendingReminderCount = count;
            pendingReminderDaily = daily;
            pendingReminderBrowser = browser;
            askNotificationPermission();
            return;
        }
        reportReminder(browser, MorningReminder.schedule(this, at, count, daily));
    }

    private void askNotificationPermission() {
        if (askingNotificationPermission) return;
        askingNotificationPermission = true;
        notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS);
    }

    private void syncThemePack(WebView browser, String action) {
        if (!hasTrustedPage(browser)) return;
        if (themePack == null) themePack = new ThemePackBilling(this, this::reportThemePack);
        themePack.handle(action);
    }

    private void reportThemePack(Boolean owned, String price, String status) {
        if (!hasTrustedPage(web)) return;
        String detail = "{owned:" + owned + ",price:" + org.json.JSONObject.quote(price)
                + ",status:" + org.json.JSONObject.quote(status) + "}";
        web.evaluateJavascript("window.dispatchEvent(new CustomEvent('haru:theme-pack',{detail:"
                + detail + "}))", null);
    }

    private void syncWakeReminder(WebView browser) {
        if (browser != web || !hasTrustedPage(browser)) return;
        browser.evaluateJavascript("window.haruWakeReminder ?? null", result -> {
            if (result == null || "null".equals(result) || browser != web || !hasTrustedPage(browser)) return;
            try {
                var request = new org.json.JSONObject(result);
                boolean enabled = request.getBoolean("enabled");
                String clock = request.getString("time");
                String goal = request.getString("goal");
                if (!clock.matches("(?:[01][0-9]|2[0-3]):[0-5][0-9]") || goal.length() > 120) return;
                pendingWakePermission = null;
                if (!enabled) {
                    WakeReminder.cancel(this);
                    reportWakeReminder(browser, "cancelled");
                } else if (Build.VERSION.SDK_INT >= 33
                        && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    if (request.optBoolean("requestPermission") || askingNotificationPermission) {
                        pendingWakePermission = granted -> {
                            if (browser != web || !hasTrustedPage(browser)) return;
                            reportWakeReminder(browser, granted ? WakeReminder.schedule(this, clock, goal) : "denied");
                        };
                        askNotificationPermission();
                    } else {
                        reportWakeReminder(browser, "denied");
                    }
                } else {
                    reportWakeReminder(browser, WakeReminder.schedule(this, clock, goal));
                }
            } catch (org.json.JSONException ignored) {
                reportWakeReminder(browser, "error");
            }
        });
    }

    private void reportWakeReminder(WebView browser, String status) {
        browser.evaluateJavascript("window.dispatchEvent(new CustomEvent('haru:wake-reminder',{detail:{status:'"
                + status + "'}}))", null);
    }

    private void syncWidgetScraps(WebView browser) {
        String address = browser.getUrl();
        if (address == null || !sameOrigin(store.server(),Uri.parse(address))) return;
        for (String id : DailyWidget.pendingScraps(this)) {
            if (!Quotes.validId(id)) continue;
            boolean bookmarked = DailyWidget.isBookmarked(this,id);
            String fallback = bookmarked ? "window.haruSaveFromWidget?.('" + id + "')" : "false";
            browser.evaluateJavascript("window.haruSetWidgetBookmark?.('" + id + "'," + bookmarked + ") ?? " + fallback, result -> {
                if ("true".equals(result)) DailyWidget.consumeScrap(this,id,bookmarked);
            });
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        out.putString("id", requestedId);
        out.putString("origin", requestedOrigin);
        super.onSaveInstanceState(out);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        readIntent(intent);
        if (requestedMorning && pageLoaded && hasTrustedPage(web)) {
            requestedMorning = false;
            web.evaluateJavascript("window.dispatchEvent(new Event('haru:open-morning'))", null);
        } else {
            open();
        }
    }

    private void readIntent(Intent intent) {
        requestedId = null;
        requestedOrigin = null;
        requestedMorning = MorningReminder.OPEN.equals(intent.getAction());
        if (requestedMorning) intent.setAction(null);
        Uri uri = intent.getData();
        if (!Quotes.OPEN_QUOTE.equals(intent.getAction()) || uri == null || !uri.isHierarchical()
                || !"haru".equals(uri.getScheme()) || !"quote".equals(uri.getAuthority())
                || uri.getPathSegments().size() != 1) return;
        String id = uri.getLastPathSegment();
        String origin = uri.getQueryParameter("origin");
        if (Quotes.validId(id) && origin != null && (origin.isEmpty() || origin.equals(Quotes.normalizeServer(origin)))) {
            requestedId = id;
            requestedOrigin = origin;
        }
    }

    private void open() {
        didRetryConnection = false;
        connect();
    }

    @android.annotation.SuppressLint("SetJavaScriptEnabled") // The configured community site uses JavaScript.
    private void connect() {
        connectionFailed = false;
        String origin = store.server();
        if (origin.isEmpty() || (requestedId != null && !origin.equals(requestedOrigin))) {
            showReader();
            return;
        }

        buildFrame();
        web = new WebView(this);
        WebView browser = web;
        browser.setVisibility(View.INVISIBLE);
        browser.setBackgroundColor(PAPER);
        browser.setOverScrollMode(View.OVER_SCROLL_NEVER);
        browser.getSettings().setJavaScriptEnabled(true);
        browser.getSettings().setSupportZoom(false);
        browser.getSettings().setUserAgentString(browser.getSettings().getUserAgentString() + " HaruAndroid HaruNativeSplash HaruMorning HaruTaskReminders HaruBackup HaruMorningWidget HaruWakeReminder HaruThemePack"
                + (BuildConfig.CLOSED_TEST_PASS ? " HaruClosedTestPass15" : ""));
        browser.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (photoResult != null) photoResult.onReceiveValue(null);
                photoResult = callback;
                Intent picker = new Intent(Intent.ACTION_GET_CONTENT).setType("image/*").addCategory(Intent.CATEGORY_OPENABLE);
                try {
                    startActivityForResult(picker, PICK_THEME_PHOTO);
                } catch (android.content.ActivityNotFoundException error) {
                    photoResult.onReceiveValue(null);
                    photoResult = null;
                }
                return true;
            }
        });
        browser.getSettings().setDomStorageEnabled(true);
        browser.getSettings().setAllowFileAccess(false);
        browser.getSettings().setAllowContentAccess(false);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(browser, false);
        browser.setWebViewClient(new WebViewClient() {
            private boolean mainFrameFailed;

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                Uri url = request.getUrl();
                if ("haru-bookmark".equals(url.getScheme())) {
                    String change = url.getHost();
                    String id = url.getLastPathSegment();
                    if (view.getUrl() != null && sameOrigin(origin, Uri.parse(view.getUrl())) &&
                            Quotes.validId(id) && ("save".equals(change) || "remove".equals(change))) {
                        DailyWidget.setAppBookmark(MainActivity.this, id, "save".equals(change));
                    }
                    return true;
                }
                if ("haru-backup".equals(url.getScheme())) {
                    if (request.hasGesture() && hasTrustedPage(view)) pickMorningBackup(url);
                    return true;
                }
                if ("haru-morning".equals(url.getScheme())) {
                    if (request.isForMainFrame() && hasTrustedPage(view) && "task-reminders".equals(url.getHost())) {
                        String items = url.getQueryParameter("items");
                        if (!MorningReminder.updateTasks(MainActivity.this, items)) {
                            var activity = MainActivity.this;
                            if (Build.VERSION.SDK_INT >= 33
                                    && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                                pendingTaskPermission = granted -> {
                                    if (!hasTrustedPage(view)) return;
                                    if (granted) MorningReminder.rescheduleTasks(activity);
                                    else view.evaluateJavascript("window.dispatchEvent(new Event('haru:task-reminders-denied'))", null);
                                };
                                askNotificationPermission();
                            } else {
                                view.evaluateJavascript("window.dispatchEvent(new Event('haru:task-reminders-denied'))", null);
                            }
                        }
                        return true;
                    }

                    if (hasTrustedPage(view) && "reminder".equals(url.getHost())
                            && url.getPathSegments().size() == 1
                            && MorningReminder.ID.equals(url.getLastPathSegment())) {
                        updateReminder(view, url.getQueryParameter("date"), url.getQueryParameter("count"),
                                "1".equals(url.getQueryParameter("daily")));
                    }
                    return true;
                }
                if ("haru-store".equals(url.getScheme())) {
                    String action = url.getLastPathSegment();
                    if (request.isForMainFrame() && request.hasGesture() && "theme-pack".equals(url.getHost())
                            && ("purchase".equals(action) || "restore".equals(action))) {
                        syncThemePack(view, action);
                    }
                    return true;
                }
                if ("haru-image".equals(url.getScheme())) {
                    boolean save = "save".equals(url.getHost());
                    if ((save || "share".equals(url.getHost())) && view.getUrl() != null
                            && sameOrigin(origin, Uri.parse(view.getUrl()))) exportImage(url.getFragment(), save, url.getQueryParameter("text"));
                    return true;
                }
                if (sameOrigin(origin, url)) return false;
                if (request.hasGesture() && "https".equalsIgnoreCase(url.getScheme())) {
                    Intent external = new Intent(Intent.ACTION_VIEW, url);
                    try {
                        startActivity(external);
                    } catch (android.content.ActivityNotFoundException ignored) {
                        // This device has no browser to open the external link.
                    }
                }
                return true;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if ("GET".equals(request.getMethod()) && sameOrigin(origin, url)
                        && "/.well-known/haru-morning-widget-sync".equals(url.getPath())) {
                    view.post(() -> syncMorningWidget(view));
                    return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
                }
                if ("GET".equals(request.getMethod()) && sameOrigin(origin, url)
                        && "/.well-known/haru-wake-reminder".equals(url.getPath())) {
                    view.post(() -> syncWakeReminder(view));
                    return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
                }
                if ("GET".equals(request.getMethod()) && sameOrigin(origin, url)
                        && "/.well-known/haru-launch-ready".equals(url.getPath())) {
                    view.post(() -> { if (hasTrustedPage(view)) finishLaunch(); });
                    return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
                }
                if ("GET".equals(request.getMethod()) && sameOrigin(origin, url)
                        && "/.well-known/haru-theme-pack".equals(url.getPath())) {
                    view.post(() -> syncThemePack(view, "refresh"));
                    return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                if (view == web) {
                    pageLoaded = false;
                    mainFrameFailed = false;
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (view != web || mainFrameFailed) return;
                pageLoaded = true;
                didRetryConnection = false;
                requestedMorning = false;
                view.setVisibility(View.VISIBLE);
                view.postDelayed(() -> {
                    if (view == web) finishLaunch();
                }, 8500);
                deliveredForeground = 0;
                syncForeground(view);
                CookieManager.getInstance().flush();
                syncWidgetScraps(view);
                syncMorningWidget(view);
                updateBackHandling();
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean reload) {
                updateBackHandling();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) failMainFrame(view, request.getUrl());
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame() && response.getStatusCode() >= 400) {
                    failMainFrame(view, request.getUrl());
                }
            }

            private void failMainFrame(WebView view, Uri url) {
                if (view != web || mainFrameFailed) return;
                mainFrameFailed = true;
                view.setVisibility(View.INVISIBLE);
                view.post(() -> recoverConnection(view, origin, url));
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                recoverConnection(view, origin, null);
                return true;
            }
        });
        root.addView(browser, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        Uri.Builder destination = Uri.parse(origin).buildUpon();
        if (requestedId != null) destination.appendPath("q").appendPath(requestedId);
        else destination.appendPath("");
        if (requestedMorning) {
            destination.fragment("morning");
        }
        browser.loadUrl(destination.build().toString());
    }

    private static boolean sameOrigin(String origin, Uri candidate) {
        if (candidate.getHost() == null || candidate.getUserInfo() != null) return false;
        Uri reference = Uri.parse(origin);
        return reference.getScheme().equalsIgnoreCase(candidate.getScheme())
                && reference.getHost().equalsIgnoreCase(candidate.getHost())
                && effectivePort(reference) == effectivePort(candidate);
    }

    private static int effectivePort(Uri url) {
        return url.getPort() != -1 ? url.getPort() : ("https".equalsIgnoreCase(url.getScheme()) ? 443 : 80);
    }

    private void recoverConnection(WebView view, String origin, Uri failed) {
        if (view != web) return;
        if (failed != null && sameOrigin(origin, failed)) {
            List<String> path = failed.getPathSegments();
            if (path.size() == 2 && "q".equals(path.get(0)) && Quotes.validId(path.get(1))) {
                requestedId = path.get(1);
                requestedOrigin = origin;
            }
        }
        if (!didRetryConnection) {
            didRetryConnection = true;
            connect();
        } else {
            showConnectionError();
        }
    }

    private void buildFrame() {
        destroyWeb();
        updateBackHandling();
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(PAPER);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            }
            return insets;
        });
        windowContent = new android.widget.FrameLayout(this);
        windowContent.addView(root, new android.widget.FrameLayout.LayoutParams(-1, -1));
        if (!launchFinished) {
            var splash = new android.widget.FrameLayout(this);
            splash.setBackgroundColor(Color.rgb(23, 43, 71));
            ImageView sea = launchImage("launch-sea.jpg");
            sea.setScaleType(ImageView.ScaleType.CENTER_CROP);
            splash.addView(sea, new android.widget.FrameLayout.LayoutParams(-1, -1));
            LinearLayout brand = new LinearLayout(this);
            brand.setOrientation(LinearLayout.VERTICAL);
            brand.setGravity(Gravity.CENTER);
            brand.setPadding(dp(24), 0, dp(24), 0);
            ImageView mark = launchImage("launch-mark.png");
            brand.addView(mark, new LinearLayout.LayoutParams(dp(76), dp(76)));
            TextView name = label(getString(R.string.app_name), 15, Color.WHITE);
            name.setGravity(Gravity.CENTER);
            name.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
            name.setShadowLayer(dp(3), 0, 0, Color.BLACK);
            name.setPadding(0, dp(12), 0, 0);
            brand.addView(name);
            splash.addView(brand, new android.widget.FrameLayout.LayoutParams(-1, -2, Gravity.CENTER));
            windowContent.addView(splash, new android.widget.FrameLayout.LayoutParams(-1, -1));
            launchSplash = splash;
            root.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        }
        setContentView(windowContent);
    }

    private ImageView launchImage(String file) {
        ImageView image = new ImageView(this);
        try (InputStream input = getAssets().open(file)) {
            image.setImageBitmap(BitmapFactory.decodeStream(input));
        } catch (IOException ignored) {
            // The launch background color is available even when an asset cannot be decoded.
        }
        image.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        return image;
    }

    private void finishLaunch() {
        View splash = launchSplash;
        if (splash == null) return;
        splash.postDelayed(() -> {
            if (launchSplash != splash || splash.getParent() != windowContent) return;
            launchFinished = true;
            launchSplash = null;
            root.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
            splash.animate().alpha(0f).setDuration(300)
                    .withEndAction(() -> {
                        if (splash.getParent() instanceof ViewGroup parent) parent.removeView(splash);
                    }).start();
        }, Math.max(0, 1700 - (android.os.SystemClock.uptimeMillis() - launchStarted)));
    }

    private void showConnectionError() {
        connectionFailed = true;
        buildFrame();
        finishLaunch();
        root.setBackgroundColor(Color.WHITE);
        root.setGravity(Gravity.CENTER);
        root.setPaddingRelative(dp(24), root.getPaddingTop(), dp(24), root.getPaddingBottom());
        TextView title = label("앱에 연결할 수 없어요", 20, INK);
        title.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        title.setGravity(Gravity.CENTER);
        if (Build.VERSION.SDK_INT >= 28) title.setAccessibilityHeading(true);
        root.addView(title);
        TextView message = label("인터넷 연결을 확인한 뒤 다시 시도해 주세요.", 14, INK);
        message.setGravity(Gravity.CENTER);
        message.setPadding(0, dp(8), 0, dp(8));
        root.addView(message);
        root.addView(action("새로고침", this::open));
        if (BuildConfig.DEBUG) root.addView(action("서버 주소", this::showSettings));
    }

    private void showReader() {
        buildFrame();
        finishLaunch();
        ScrollView scroll = new ScrollView(this);
        root.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(20), dp(18), dp(20), dp(28));
        scroll.addView(content);

        if (requestedId != null) {
            content.addView(action("오늘의 문장", () -> {
                requestedId = null;
                requestedOrigin = null;
                open();
            }));
            Quotes.Quote quote = store.byId(requestedOrigin, requestedId);
            if (quote == null) {
                content.addView(label("이 문장을 오프라인에서 찾을 수 없어요.", 16, INK));
            } else {
                content.addView(quoteCard(quote, true, true));
            }
            return;
        }

        LocalDate currentDate = Quotes.today();
        if (!currentDate.equals(readerDate)) {
            offlineAlternate = null;
            offlineSeen.clear();
        }
        readerDate = currentDate;
        List<Quotes.Quote> quotes = store.forDate(store.server(), readerDate);
        if (quotes.isEmpty()) {
            content.addView(label("오늘 읽을 문장이 아직 없어요.", 16, ACCENT));
            return;
        }
        Quotes.Quote shown = offlineAlternate == null ? quotes.get(0) : offlineAlternate;
        offlineSeen.add(shown.text());
        Button refresh = action("↻", () -> {
            var candidates = store.seeds(true).stream().filter(quote -> !quote.text().equals(shown.text())).collect(java.util.stream.Collectors.toList());
            if (candidates.isEmpty()) return;
            var unseen = candidates.stream().filter(quote -> !offlineSeen.contains(quote.text())).collect(java.util.stream.Collectors.toList());
            if (unseen.isEmpty()) {
                offlineSeen.clear();
                offlineSeen.add(shown.text());
                unseen = candidates;
            }
            offlineAlternate = unseen.get(new java.util.Random().nextInt(unseen.size()));
            showReader();
        });
        refresh.setContentDescription("다른 문장 보기");
        LinearLayout.LayoutParams refreshLayout = new LinearLayout.LayoutParams(dp(48),dp(48));
        refreshLayout.gravity = Gravity.END;
        content.addView(refresh, refreshLayout);
        content.addView(quoteCard(shown, false, true));
    }

    private View quoteCard(Quotes.Quote quote, boolean detail, boolean illustrated) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(20), dp(18), dp(20), dp(12));
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(CARD);
        shape.setCornerRadius(dp(22));
        card.setBackground(shape);
        LinearLayout.LayoutParams layout = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        layout.topMargin = dp(16);
        card.setLayoutParams(layout);
        if (illustrated) addIllustration(card);
        TextView passage = label(quote.text().replaceAll("([.!?。！？]) +(?=\\p{L})", "$1\n"), 22, INK);
        passage.setTypeface(Typeface.SERIF);
        passage.setPadding(0, dp(10), 0, dp(8));
        passage.setLineSpacing(dp(5), 1);
        card.addView(passage);
        if (!quote.author().isEmpty()) card.addView(label(quote.author(), 14, ACCENT));

        if (!detail) {
            card.addView(action("문장 열기", () -> {
                requestedId = quote.id();
                requestedOrigin = store.server();
                showReader();
            }));
        } else {
            LinearLayout actions = new LinearLayout(this);
            actions.addView(action("복사", () -> getSystemService(ClipboardManager.class)
                    .setPrimaryClip(ClipData.newPlainText(getString(R.string.app_name), shareText(quote)))));
            actions.addView(action("공유", () -> startActivity(Intent.createChooser(
                    new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, shareText(quote)), null))));
            card.addView(actions);
        }
        return card;
    }

    private void addIllustration(LinearLayout card) {
        try (InputStream input = getAssets().open("morning.webp")) {
            ImageView art = new ImageView(this);
            art.setImageBitmap(BitmapFactory.decodeStream(input));
            art.setScaleType(ImageView.ScaleType.CENTER_CROP);
            art.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            GradientDrawable corners = new GradientDrawable();
            corners.setColor(CARD);
            corners.setCornerRadius(dp(12));
            art.setBackground(corners);
            art.setClipToOutline(true);
            LinearLayout.LayoutParams layout = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, dp(92));
            layout.bottomMargin = dp(14);
            card.addView(art, layout);
        } catch (IOException ignored) {
            // The quote and its actions are available without the illustration.
        }
    }

    private static String shareText(Quotes.Quote quote) {
        return quote.author().isEmpty() ? quote.text() : quote.text() + "\n— " + quote.author();
    }

    private void showSettings() {
        EditText address = new EditText(this);
        address.setSingleLine(true);
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setHint("https://example.com");
        address.setText(store.server());
        LinearLayout frame = new LinearLayout(this);
        frame.setPadding(dp(20), 0, dp(20), 0);
        frame.addView(address, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("서버 주소")
                .setMessage("주소를 비워 두면 기기에 포함된 문장을 읽을 수 있어요.")
                .setView(frame)
                .setNegativeButton("취소", null)
                .setPositiveButton("저장", null)
                .create();
        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
            String input = address.getText().toString().trim();
            String server = input.isEmpty() ? "" : Quotes.normalizeServer(input);
            if (server == null) {
                address.setError(BuildConfig.DEBUG ? "HTTPS 주소 또는 테스트용 로컬 HTTP 주소를 입력하세요."
                        : "HTTPS 서버 주소를 입력하세요.");
                return;
            }
            store.setServer(server);
            requestedId = null;
            requestedOrigin = null;
            dialog.dismiss();
            DailyWidget.requestUpdate(this);
            open();
        }));
        dialog.show();
    }

    private TextView label(String value, int size, int color) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(color);
        return view;
    }

    private Button action(String value, Runnable callback) {
        Button button = new Button(this, null, android.R.attr.borderlessButtonStyle);
        button.setMinHeight(dp(48));
        button.setMinWidth(dp(48));
        button.setText(value);
        button.setTextColor(ACCENT);
        button.setTextSize(14);
        if (callback != null) button.setOnClickListener(view -> callback.run());
        return button;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private void updateBackHandling() {
        readerBack.setEnabled(requestedId != null || (web != null && web.canGoBack()));
    }

    @Override
    protected void onDestroy() {
        if (themePack != null) themePack.close();
        destroyWeb();
        super.onDestroy();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == EXPORT_MORNING_BACKUP || requestCode == IMPORT_MORNING_BACKUP) {
            finishMorningBackup(requestCode, resultCode, data);
            return;
        }
        if (requestCode == PICK_THEME_PHOTO && photoResult != null) {
            photoResult.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            photoResult = null;
        }
        if (requestCode == SAVE_QUOTE_IMAGE && resultCode == RESULT_OK && data != null && data.getData() != null) {
            File image = new File(getCacheDir(), "shared-quotes/누군가의 문장.jpg");
            try (var output = getContentResolver().openOutputStream(data.getData(), "w")) {
                if (output == null) throw new IOException("Missing destination");
                java.nio.file.Files.copy(image.toPath(), output);
                android.widget.Toast.makeText(this, "이미지를 저장했어요.", android.widget.Toast.LENGTH_SHORT).show();
            } catch (IOException | SecurityException error) {
                android.widget.Toast.makeText(this, "이미지를 저장하지 못했어요.", android.widget.Toast.LENGTH_SHORT).show();
            }
        }
    }

    private void pickMorningBackup(Uri url) {
        try {
            if ("export".equals(url.getHost())) {
                String payload = url.getFragment();
                if (payload == null || payload.length() > 1_333_336 || pendingMorningBackup != null) return;
                byte[] bytes = Base64.decode(payload, Base64.DEFAULT);
                if (bytes.length > MAX_BACKUP_BYTES) return;
                pendingMorningBackup = bytes;
                Intent picker = new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("application/json")
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .putExtra(Intent.EXTRA_TITLE, "someonesaid-morning-" + java.time.LocalDate.now() + ".json");
                startActivityForResult(picker, EXPORT_MORNING_BACKUP);
            } else if ("import".equals(url.getHost())) {
                Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*")
                        .addCategory(Intent.CATEGORY_OPENABLE);
                startActivityForResult(picker, IMPORT_MORNING_BACKUP);
            }
        } catch (IllegalArgumentException | android.content.ActivityNotFoundException error) {
            pendingMorningBackup = null;
            sendMorningBackup("{status:'error'}");
        }
    }

    private void finishMorningBackup(int requestCode, int resultCode, Intent data) {
        byte[] bytes = pendingMorningBackup;
        if (requestCode == EXPORT_MORNING_BACKUP) pendingMorningBackup = null;
        if (resultCode != RESULT_OK || data == null || data.getData() == null) return;
        try {
            if (requestCode == EXPORT_MORNING_BACKUP) {
                if (bytes == null) throw new IOException("Missing backup");
                try (var output = getContentResolver().openOutputStream(data.getData(), "w")) {
                    if (output == null) throw new IOException("Missing destination");
                    output.write(bytes);
                }
                sendMorningBackup("{status:'saved'}");
            } else {
                try (var input = getContentResolver().openInputStream(data.getData());
                        var output = new java.io.ByteArrayOutputStream()) {
                    if (input == null) throw new IOException("Missing source");
                    byte[] buffer = new byte[8192];
                    for (int count; (count = input.read(buffer)) != -1;) {
                        if (output.size() + count > MAX_BACKUP_BYTES) throw new IOException("Backup too large");
                        output.write(buffer, 0, count);
                    }
                    String source = new String(output.toByteArray(), java.nio.charset.StandardCharsets.UTF_8);
                    sendMorningBackup("{source:" + org.json.JSONObject.quote(source) + "}");
                }
            }
        } catch (IOException | SecurityException error) {
            sendMorningBackup("{status:'error'}");
        }
    }

    private void sendMorningBackup(String detail) {
        if (hasTrustedPage(web)) {
            web.evaluateJavascript("window.dispatchEvent(new CustomEvent('haru:morning-backup',{detail:"
                    + detail + "}))", null);
        }
    }

    private void exportImage(String payload, boolean save, String text) {
        if (payload == null || payload.length() > 5_000_000) return;
        try {
            byte[] content = Base64.decode(payload, Base64.DEFAULT);
            if (content.length < 3 || content[0] != (byte) 0xff || content[1] != (byte) 0xd8
                    || content[2] != (byte) 0xff) return;
            File directory = new File(getCacheDir(), "shared-quotes");
            if (!directory.isDirectory() && !directory.mkdirs()) return;
            File image = new File(directory, "누군가의 문장.jpg");
            try (FileOutputStream stream = new FileOutputStream(image)) {
                stream.write(content);
            }
            if (save) {
                Intent document = new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("image/jpeg")
                        .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE, image.getName());
                startActivityForResult(document, SAVE_QUOTE_IMAGE);
                return;
            }
            Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".sharing", image);
            Intent send = new Intent(Intent.ACTION_SEND).setType("image/jpeg")
                    .putExtra(Intent.EXTRA_STREAM, uri)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (text != null && text.length() <= 1024) send.putExtra(Intent.EXTRA_TEXT, text);
            send.setClipData(ClipData.newUri(getContentResolver(), getString(R.string.app_name), uri));
            startActivity(Intent.createChooser(send, "문장 이미지 공유"));
        } catch (IOException | IllegalArgumentException | android.content.ActivityNotFoundException error) {
            android.widget.Toast.makeText(this, "이미지를 공유하지 못했어요.", android.widget.Toast.LENGTH_SHORT).show();
        }
    }

    private void destroyWeb() {
        if (photoResult != null) {
            photoResult.onReceiveValue(null);
            photoResult = null;
        }
        if (web == null) return;
        if (web.getParent() instanceof ViewGroup parent) parent.removeView(web);
        web.destroy();
        web = null;
        pageLoaded = false;
    }
}
