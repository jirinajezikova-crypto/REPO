package uk.south_fork.voicer;

import static uk.south_fork.voicer.Json.obj;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final int MICROPHONE = 1;

    private EditText address;
    private EditText user;
    private EditText password;
    private EditText apiKey;
    private EditText message;
    private CheckBox webSearch;
    private Button check;
    private Button voice;
    private Button type;
    private Button end;
    private Button send;
    private TextView status;
    private TextView transcript;
    private LiveSession session;
    private int generation;
    private boolean visible;
    private boolean resumeVoiceAfterPermission;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        ScrollView scroll = new ScrollView(this);
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        int margin = (int) (18 * getResources().getDisplayMetrics().density);
        page.setPadding(margin, margin, margin, margin);
        scroll.setOnApplyWindowInsetsListener((view, insets) -> {
            var bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return insets;
        });
        scroll.addView(page);
        setContentView(scroll);

        TextView heading = label(page, getString(R.string.app_name));
        heading.setTextSize(28);
        label(page, "Zeptej se česky. Gemini ti pomůže vybrat, co pustit na Kodi.");
        address = field(page, "Adresa Kodi, např. http://192.168.1.20:8080", InputType.TYPE_TEXT_VARIATION_URI);
        user = field(page, "Uživatelské jméno Kodi", InputType.TYPE_TEXT_VARIATION_NORMAL);
        password = field(page, "Heslo Kodi", InputType.TYPE_TEXT_VARIATION_PASSWORD);
        apiKey = field(page, "Klíč Gemini API", InputType.TYPE_TEXT_VARIATION_PASSWORD);
        label(page, "Klíč a heslo se neukládají. Gemini přijímá zvuk, text a výsledky dotazů potřebné k odpovědi.");
        webSearch = new CheckBox(this);
        webSearch.setText("Povolit vyhledávání přes Google");
        page.addView(webSearch);

        status = label(page, "Připraveno");
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        check = button(page, "Ověřit spojení s Kodi", this::checkKodi);
        voice = button(page, "Začít hlasový rozhovor", this::requestVoice);
        type = button(page, "Začít textový rozhovor", () -> start(false));
        end = button(page, "Ukončit rozhovor", () -> stop("Rozhovor ukončen."));
        message = field(page, "Napsat Gemini…", InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        send = button(page, "Odeslat", this::sendText);
        transcript = label(page, "");
        transcript.setTextIsSelectable(true);
        setConversation(false, false);
    }

    @Override protected void onStart() {
        super.onStart();
        visible = true;
        if (resumeVoiceAfterPermission) {
            resumeVoiceAfterPermission = false;
            start(true);
        }
    }

    @Override protected void onStop() {
        visible = false;
        stop("Rozhovor ukončen.");
        super.onStop();
    }

    private void requestVoice() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
            start(true);
        else requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MICROPHONE);
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode != MICROPHONE) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
            if (visible) start(true);
            else resumeVoiceAfterPermission = true;
        } else {
            status.setText("Bez oprávnění k mikrofonu můžeš použít textový rozhovor.");
        }
    }

    private void checkKodi() {
        Kodi kodi;
        try { kodi = kodiConfig(); }
        catch (IllegalArgumentException e) { status.setText(e.getMessage()); return; }
        int attempt = ++generation;
        status.setText("Ověřuji spojení s Kodi…");
        check.setEnabled(false);
        new Thread(() -> {
            JSONObject result = kodi.execute("ovladat_kodi", obj("akce", "pripojeni"));
            runOnUiThread(() -> {
                if (!visible || generation != attempt) return;
                status.setText(result.optBoolean("ok") ? "Kodi odpovídá."
                        : result.optString("detail", "Kodi neodpovědělo podle očekávání."));
                check.setEnabled(true);
            });
        }, "VOICER connection check").start();
    }

    private Kodi kodiConfig() {
        return new Kodi(address.getText().toString(), user.getText().toString(),
                password.getText().toString());
    }

    private void start(boolean microphone) {
        if (session != null || !visible) return;
        String key = apiKey.getText().toString().trim();
        if (!LiveSession.validKey(key)) {
            status.setText("Zadej vlastní klíč Gemini API z Google AI Studio.");
            return;
        }
        Kodi kodi;
        try { kodi = kodiConfig(); }
        catch (IllegalArgumentException e) { status.setText(e.getMessage()); return; }
        int current = ++generation;
        transcript.setText("");
        status.setText("Připojuji se ke Gemini…");
        setConversation(true, false);
        session = new LiveSession(kodi, new LiveSession.View() {
            @Override public void ready(boolean withMic) {
                update(current, () -> {
                    status.setText(withMic ? "Poslouchám…" : "Připraveno pro text.");
                    setConversation(true, true);
                });
            }

            @Override public void transcript(String role, String value) {
                update(current, () -> addTranscript(role, value));
            }

            @Override public void working(String value) {
                update(current, () -> status.setText(value));
            }

            @Override public void ended(String value) {
                update(current, () -> stop(value));
            }
        }, microphone, webSearch.isChecked());
        session.start(key);
        status.postDelayed(() -> {
            if (current == generation && session != null && !send.isEnabled())
                stop("Gemini neodpovědělo včas. Zkontroluj síť, klíč a kvótu.");
        }, 20_000);
    }

    private void sendText() {
        String value = message.getText().toString().strip();
        if (session != null && value.length() <= 1000 && session.sendText(value)) {
            addTranscript("Ty", value);
            message.setText("");
        } else if (value.length() > 1000) {
            status.setText("Zkrať zprávu na nejvýš 1000 znaků.");
        }
    }

    private void addTranscript(String role, String value) {
        if (value.isBlank()) return;
        String combined = transcript.getText() + role + ": " + value + "\n\n";
        transcript.setText(combined.substring(Math.max(0, combined.length() - 9000)));
    }

    private void stop(String reason) {
        ++generation;
        LiveSession previous = session;
        session = null;
        if (previous != null) previous.close();
        status.setText(reason);
        setConversation(false, false);
    }

    private void setConversation(boolean active, boolean ready) {
        for (View view : new View[]{address, user, password, apiKey, check, webSearch, voice, type})
            view.setEnabled(!active);
        end.setEnabled(active);
        message.setEnabled(ready);
        send.setEnabled(ready);
    }

    private void update(int current, Runnable action) {
        runOnUiThread(() -> {
            if (visible && generation == current && session != null) action.run();
        });
    }

    private TextView label(LinearLayout page, String text) {
        TextView label = new TextView(this);
        label.setText(text);
        label.setTextSize(16);
        page.addView(label);
        return label;
    }

    private EditText field(LinearLayout page, String hint, int variation) {
        EditText field = new EditText(this);
        field.setSingleLine(true);
        field.setInputType(InputType.TYPE_CLASS_TEXT | variation);
        field.setHint(hint);
        field.setSaveEnabled(false);
        field.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        page.addView(field);
        return field;
    }

    private Button button(LinearLayout page, String text, Runnable action) {
        Button button = new Button(this);
        button.setText(text);
        button.setOnClickListener(view -> action.run());
        page.addView(button);
        return button;
    }
}
