package com.georgicole.thebigeye;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.FirebaseApp;
import com.google.firebase.analytics.FirebaseAnalytics;
import java.util.EnumMap;

@CapacitorPlugin(name = "FirebaseGameplay")
public class FirebaseGameplayPlugin extends Plugin {
    private FirebaseAnalytics analytics;
    private boolean collectionEnabled;

    @PluginMethod
    public void setCollection(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled"));
        if (enabled && analytics == null && FirebaseApp.initializeApp(getContext()) != null) {
            analytics = FirebaseAnalytics.getInstance(getContext());
        }
        collectionEnabled = enabled && analytics != null;
        if (analytics != null) {
            if (!collectionEnabled) analytics.setAnalyticsCollectionEnabled(false);
            FirebaseAnalytics.ConsentStatus status = collectionEnabled
                ? FirebaseAnalytics.ConsentStatus.GRANTED : FirebaseAnalytics.ConsentStatus.DENIED;
            EnumMap<FirebaseAnalytics.ConsentType, FirebaseAnalytics.ConsentStatus> consent =
                new EnumMap<>(FirebaseAnalytics.ConsentType.class);
            consent.put(FirebaseAnalytics.ConsentType.ANALYTICS_STORAGE, status);
            consent.put(FirebaseAnalytics.ConsentType.AD_STORAGE, status);
            consent.put(FirebaseAnalytics.ConsentType.AD_USER_DATA, status);
            consent.put(FirebaseAnalytics.ConsentType.AD_PERSONALIZATION,
                FirebaseAnalytics.ConsentStatus.DENIED);
            analytics.setConsent(consent);
            if (collectionEnabled) analytics.setAnalyticsCollectionEnabled(true);
        }
        call.resolve();
    }

    @PluginMethod
    public void logMilestone(PluginCall call) {
        String name = call.getString("name");
        boolean valid = "first_challenge_completed".equals(name) || "first_eviction_reached".equals(name);
        boolean recorded = collectionEnabled && valid;
        if (recorded) analytics.logEvent(name, null);
        call.resolve(new JSObject().put("recorded", recorded));
    }
}
