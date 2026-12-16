package app.haru.quote;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;

import com.android.billingclient.api.AcknowledgePurchaseParams;
import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;

import java.util.Collections;

final class ThemePackBilling {
    private static final String PRODUCT_ID = BuildConfig.CLOSED_TEST_PASS
            ? "scenic_background_pack_test_15d" : "scenic_background_pack";
    private static final long PASS_DURATION_MS = 15L * 24 * 60 * 60 * 1000;
    private static final String INAPP = BillingClient.ProductType.INAPP;
    private static final int OK = BillingClient.BillingResponseCode.OK;

    interface Listener {
        void onState(Boolean owned, String price, String status);
    }

    private final Activity activity;
    private final Listener listener;
    private final BillingClient client;
    private final SharedPreferences preferences;
    private ProductDetails product;
    private ProductDetails.OneTimePurchaseOfferDetails offer;
    private Boolean owned;
    private boolean closed;
    private boolean connecting;
    private boolean working;
    private String queuedAction;

    ThemePackBilling(Activity activity, Listener listener) {
        this.activity = activity;
        this.listener = listener;
        preferences = activity.getSharedPreferences("haru.store", Context.MODE_PRIVATE);
        if (BuildConfig.CLOSED_TEST_PASS) {
            if (preferences.getLong(PRODUCT_ID, 0) > System.currentTimeMillis()) owned = true;
        } else if (preferences.getBoolean(PRODUCT_ID, false)) owned = true;
        client = BillingClient.newBuilder(activity)
                .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
                .enableAutoServiceReconnection()
                .setListener((result, purchases) -> onUi(() -> onPurchase(result)))
                .build();
    }

    void handle(String action) {
        if (working) return;
        if (BuildConfig.CLOSED_TEST_PASS && preferences.getLong(PRODUCT_ID, 0) <= System.currentTimeMillis()) {
            owned = false;
        }
        if (!client.isReady()) {
            if (!"refresh".equals(action) || queuedAction == null) queuedAction = action;
            if (connecting) return;
            connecting = true;
            publish("working");
            client.startConnection(new BillingClientStateListener() {
                @Override
                public void onBillingSetupFinished(BillingResult result) {
                    onUi(() -> {
                        connecting = false;
                        String next = queuedAction;
                        queuedAction = null;
                        if (result.getResponseCode() == OK) handle(next);
                        else publish("refresh".equals(next) ? "" : "error");
                    });
                }

                @Override
                public void onBillingServiceDisconnected() {
                    onUi(() -> {
                        if (!working) publish("");
                    });
                }
            });
            return;
        }

        working = true;
        publish("working");
        if ("purchase".equals(action) && product != null && offer != null) {
            launchPurchase();
        } else {
            queryOwnership(action);
        }
    }

    private void queryOwnership(String action) {
        client.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(INAPP).build(),
                (result, purchases) -> onUi(() -> {
                    if (result.getResponseCode() != OK) {
                        finish("refresh".equals(action) ? "" : "error");
                        return;
                    }
                    Purchase match = purchases.stream()
                            .filter(purchase -> purchase.getProducts().contains(PRODUCT_ID))
                            .findFirst().orElse(null);
                    boolean pending = match != null && match.getPurchaseState() == Purchase.PurchaseState.PENDING;
                    long expiry = match == null ? 0 : match.getPurchaseTime() + PASS_DURATION_MS;
                    boolean purchased = match != null && match.getPurchaseState() == Purchase.PurchaseState.PURCHASED
                            && (!BuildConfig.CLOSED_TEST_PASS || expiry > System.currentTimeMillis());
                    if (purchased && !match.isAcknowledged()) {
                        var params = AcknowledgePurchaseParams.newBuilder()
                                .setPurchaseToken(match.getPurchaseToken()).build();
                        client.acknowledgePurchase(params, acknowledgement -> onUi(() -> {
                            if (acknowledgement.getResponseCode() == OK) {
                                setOwned(true, expiry);
                                finish("restore".equals(action) ? "restored" : "purchased");
                            } else {
                                finish("error");
                            }
                        }));
                        return;
                    }
                    setOwned(purchased, expiry);
                    if ("restore".equals(action)) {
                        finish(purchased ? "restored" : pending ? "pending" : "missing");
                    } else if ("purchase-result".equals(action)) {
                        finish(purchased ? "purchased" : pending ? "pending" : "error");
                    } else {
                        if ("refresh".equals(action)) publish("pricing");
                        queryProduct(action);
                    }
                }));
    }

    private void queryProduct(String action) {
        var item = QueryProductDetailsParams.Product.newBuilder()
                .setProductId(PRODUCT_ID).setProductType(INAPP).build();
        var params = QueryProductDetailsParams.newBuilder().setProductList(Collections.singletonList(item)).build();
        client.queryProductDetailsAsync(params, (result, details) -> onUi(() -> {
            product = result.getResponseCode() == OK
                    ? details.getProductDetailsList().stream().filter(itemDetails -> PRODUCT_ID.equals(itemDetails.getProductId())).findFirst().orElse(null)
                    : null;
            var offers = product == null ? null : product.getOneTimePurchaseOfferDetailsList();
            offer = offers == null ? null : offers.stream()
                    .filter(option -> option.getOfferId() == null && (option.getRentalDetails() != null) == BuildConfig.CLOSED_TEST_PASS
                            && option.getPreorderDetails() == null
                            && (!BuildConfig.CLOSED_TEST_PASS || "P15D".equals(option.getRentalDetails().getRentalPeriod())))
                    .findFirst().orElse(null);
            if ("purchase".equals(action)) launchPurchase();
            else finish("");
        }));
    }

    private void launchPurchase() {
        if (Boolean.TRUE.equals(owned)) {
            finish("restored");
            return;
        }
        if (product == null || offer == null) {
            finish("error");
            return;
        }
        var item = BillingFlowParams.ProductDetailsParams.newBuilder()
                .setProductDetails(product).setOfferToken(offer.getOfferToken()).build();
        var params = BillingFlowParams.newBuilder().setProductDetailsParamsList(Collections.singletonList(item)).build();
        BillingResult result = client.launchBillingFlow(activity, params);
        if (result.getResponseCode() != OK) onPurchase(result);
    }

    private void onPurchase(BillingResult result) {
        switch (result.getResponseCode()) {
            case OK, BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED -> {
                working = true;
                queryOwnership("purchase-result");
            }
            case BillingClient.BillingResponseCode.USER_CANCELED -> finish("");
            default -> finish("error");
        }
    }

    private void setOwned(boolean value, long expiry) {
        owned = value;
        if (BuildConfig.CLOSED_TEST_PASS) {
            preferences.edit().putLong(PRODUCT_ID, value ? expiry : 0).apply();
        } else {
            preferences.edit().putBoolean(PRODUCT_ID, value).apply();
        }
    }

    private void finish(String status) {
        working = false;
        publish(status);
    }

    private void publish(String status) {
        listener.onState(owned, offer == null ? "" : offer.getFormattedPrice(), status);
    }

    private void onUi(Runnable action) {
        activity.runOnUiThread(() -> {
            if (!closed) action.run();
        });
    }

    void close() {
        closed = true;
        client.endConnection();
    }
}
