package uk.south_fork.voicer;

import android.app.Activity;
import android.os.Bundle;

/** Private entry point for app-owned widget intents and launcher shortcuts. */
public final class QuickEntryActivity extends Activity {
    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (savedInstanceState == null) {
            QuickLaunch.Mode mode = QuickLaunch.TEXT_ACTION.equals(getIntent().getAction())
                    ? QuickLaunch.Mode.TEXT : QuickLaunch.Mode.VOICE;
            startActivity(QuickLaunch.intent(this, mode));
        }
        finish();
    }
}
