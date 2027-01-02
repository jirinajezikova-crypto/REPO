package uk.south_fork.voicer;

import android.app.Activity;
import android.os.Bundle;

/** Android's public assist action opens the conversation without starting the microphone. */
public final class AssistEntryActivity extends Activity {
    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (savedInstanceState == null)
            startActivity(QuickLaunch.intent(this, QuickLaunch.Mode.CONVERSATION));
        finish();
    }
}
