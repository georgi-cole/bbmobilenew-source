package com.georgicole.thebigeye;

import com.getcapacitor.BridgeActivity;
import androidx.core.view.WindowCompat;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(StoryIconRotationPlugin.class);
        registerPlugin(GameDisplayPlugin.class);
        registerPlugin(InteractionFeedbackPlugin.class);
        registerPlugin(CinematicPackPlugin.class);
        registerPlugin(InstallAttributionPlugin.class);
        registerPlugin(FirebaseGameplayPlugin.class);
        super.onCreate(savedInstanceState);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
    }
}
