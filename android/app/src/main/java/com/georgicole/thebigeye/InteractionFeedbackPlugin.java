package com.georgicole.thebigeye;

import android.view.HapticFeedbackConstants;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Small tactile acknowledgement, honoring the device's haptic settings. */
@CapacitorPlugin(name = "InteractionFeedback")
public final class InteractionFeedbackPlugin extends Plugin {
    @PluginMethod
    public void lightImpact(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            getBridge().getWebView().performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
            call.resolve();
        });
    }
}
