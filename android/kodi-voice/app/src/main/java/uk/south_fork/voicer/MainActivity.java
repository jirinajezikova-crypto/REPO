package uk.south_fork.voicer;

import static uk.south_fork.voicer.Json.obj;

import android.Manifest;
import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.content.ServiceConnection;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.os.Bundle;
import android.os.IBinder;
import android.text.InputFilter;
import android.text.InputType;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final int MICROPHONE = 1;
    private static final int NOTIFICATIONS = 2;
    private static final String[] GAINS = {"Bez zesílení", "Hlas +15 %", "Hlas +30 %", "Hlas +45 %"};

    private SettingsStore settings;
    private EditText address, user, password, apiKey, message, prompt;
    private EditText samsungAddress, kodiCenter, samsungCenter;
    private Spinner voiceChoice, gain;
    private CheckBox webSearch, keepScreen, background;
    private Button check, voice, type, end, send, save;
    private TextView status, transcript;
    private ConversationService conversation;
    private boolean bound;
    private boolean visible;
    private int checkGeneration;
    private final Runnable observer = this::refresh;
    private final ServiceConnection connection = new ServiceConnection() {
        @Override public void onServiceConnected(ComponentName name, IBinder binder) {
            if (!visible) return;
            conversation = ((ConversationService.Connection) binder).service();
            conversation.listen(observer);
        }
        @Override public void onServiceDisconnected(ComponentName name) {
            conversation = null;
            refresh();
        }
    };

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        settings = new SettingsStore(this);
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
        label(page, "Ovládej Kodi přirozeným hlasem.");
        status = label(page, "Připraveno");
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        voice = button(page, "Začít hlasový rozhovor", this::requestVoice);
        type = button(page, "Začít textový rozhovor", () -> start(false, false));
        end = button(page, "Ukončit rozhovor", () -> {
            if (conversation != null) conversation.end("Rozhovor ukončen.");
        });
        message = field(page, "Napsat Gemini…", InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        message.setFilters(new InputFilter[]{new InputFilter.LengthFilter(1000)});
        send = button(page, "Odeslat", this::sendText);
        transcript = label(page, "");
        transcript.setTextIsSelectable(true);

        LinearLayout options = new LinearLayout(this);
        options.setOrientation(LinearLayout.VERTICAL);
        button(page, "Nastavení připojení a hlasu", () ->
                options.setVisibility(options.getVisibility() == View.VISIBLE ? View.GONE : View.VISIBLE));
        page.addView(options);
        address = field(options, "Adresa Kodi, např. http://192.168.1.20:8080", InputType.TYPE_TEXT_VARIATION_URI);
        user = field(options, "Uživatelské jméno Kodi", InputType.TYPE_TEXT_VARIATION_NORMAL);
        password = field(options, "Heslo Kodi", InputType.TYPE_TEXT_VARIATION_PASSWORD);
        apiKey = field(options, "Klíč Gemini API", InputType.TYPE_TEXT_VARIATION_PASSWORD);
        label(options, "Uložené údaje jsou šifrované a zůstávají v telefonu.");
        check = button(options, "Ověřit spojení s Kodi", this::checkKodi);
        label(options, "Volitelné: Yatse a TV program ze Samsungu");
        kodiCenter = field(options, "ID centra Kodi v Yatse", InputType.TYPE_TEXT_VARIATION_NORMAL);
        samsungCenter = field(options, "ID centra Samsung v Yatse", InputType.TYPE_TEXT_VARIATION_NORMAL);
        kodiCenter.setInputType(InputType.TYPE_CLASS_NUMBER);
        samsungCenter.setInputType(InputType.TYPE_CLASS_NUMBER);
        samsungAddress = field(options, "Adresa mostu Samsung, např. http://192.168.1.20:58082",
                InputType.TYPE_TEXT_VARIATION_URI);
        label(options, "Hlas Gemini (použije se od nového rozhovoru)");
        voiceChoice = spinner(options, LiveProtocol.VOICES);
        label(options, "Zesílení hlasu v telefonu");
        gain = spinner(options, GAINS);
        prompt = field(options, "Vlastní styl, např. Odpovídej stručně a tykej mi", InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        prompt.setSingleLine(false);
        prompt.setMinLines(2);
        prompt.setFilters(new InputFilter[]{new InputFilter.LengthFilter(1500)});
        webSearch = checkbox(options, "Povolit vyhledávání přes Google");
        keepScreen = checkbox(options, "Nezhasínat displej při hlasovém rozhovoru");
        background = checkbox(options, "Pokračovat na pozadí i po zamčení (s oznámením)");
        save = button(options, "Uložit nastavení", () -> {
            if (persist()) status.setText("Nastavení uloženo v telefonu.");
        });
        restore();
        if (!address.getText().toString().isBlank() && !apiKey.getText().toString().isBlank())
            options.setVisibility(View.GONE);
        refresh();
    }

    @Override protected void onStart() {
        super.onStart();
        visible = true;
        bound = bindService(new Intent(this, ConversationService.class), connection, BIND_AUTO_CREATE);
    }

    @Override protected void onStop() {
        visible = false;
        ++checkGeneration;
        if (conversation != null) {
            conversation.unlisten(observer);
            conversation.activityHidden();
            conversation = null;
        }
        if (bound) unbindService(connection);
        bound = false;
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        super.onStop();
    }

    private void requestVoice() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MICROPHONE);
        } else if (background.isChecked()
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATIONS);
        } else {
            start(true, background.isChecked());
        }
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (results.length == 0) return;
        if (requestCode == MICROPHONE) {
            if (results[0] == PackageManager.PERMISSION_GRANTED) requestVoice();
            else status.setText("Bez oprávnění k mikrofonu můžeš použít textový rozhovor.");
        } else if (requestCode == NOTIFICATIONS) {
            if (results[0] == PackageManager.PERMISSION_GRANTED) start(true, background.isChecked());
            else status.setText("Pro režim na pozadí povol oznámení, nebo vypni režim na pozadí v nastavení.");
        }
    }

    private void checkKodi() {
        Kodi kodi;
        try { kodi = kodiConfig(); }
        catch (IllegalArgumentException e) { status.setText(e.getMessage()); return; }
        int attempt = ++checkGeneration;
        status.setText("Ověřuji spojení s Kodi…");
        check.setEnabled(false);
        new Thread(() -> {
            JSONObject result = kodi.execute("ovladat_kodi", obj("akce", "pripojeni"));
            runOnUiThread(() -> {
                if (!visible || checkGeneration != attempt) return;
                status.setText(result.optBoolean("ok") ? "Kodi odpovídá."
                        : result.optString("detail", "Kodi neodpovědělo podle očekávání."));
                check.setEnabled(true);
            });
        }, "VOICER connection check").start();
    }

    private Kodi kodiConfig() {
        return new Kodi(address.getText().toString(), user.getText().toString(), password.getText().toString());
    }

    private static int centerId(EditText field) {
        String value = field.getText().toString().strip();
        if (value.isEmpty()) return -1;
        try {
            int id = Integer.parseInt(value);
            if (id >= 0) return id;
        } catch (NumberFormatException ignored) {
            // Android's numeric keyboard does not validate pasted content.
        }
        throw new IllegalArgumentException("ID centra v Yatse musí být nezáporné celé číslo.");
    }

    private void start(boolean microphone, boolean keepBackground) {
        if (!visible || conversation == null || conversation.state().active()) return;
        String key = apiKey.getText().toString().trim();
        if (!LiveSession.validKey(key)) {
            status.setText("Zadej vlastní klíč Gemini API v nastavení.");
            return;
        }
        MediaTools media;
        try {
            String bridge = samsungAddress.getText().toString().strip();
            Kodi tv = bridge.isEmpty() ? null : new Kodi(bridge, "", "");
            media = new MediaTools(kodiConfig(), tv, new YatseReceiver(this),
                    centerId(kodiCenter), centerId(samsungCenter));
        } catch (IllegalArgumentException e) { status.setText(e.getMessage()); return; }
        ++checkGeneration;
        persist();
        conversation.begin(media, key, microphone, webSearch.isChecked(),
                (String) voiceChoice.getSelectedItem(), prompt.getText().toString(),
                gain.getSelectedItemPosition() * 15, keepBackground);
    }

    private void sendText() {
        String value = message.getText().toString().strip();
        if (conversation != null && !value.isEmpty() && conversation.sendText(value)) message.setText("");
    }

    private boolean persist() {
        try {
            settings.save(obj("address", address.getText().toString(), "user", user.getText().toString(),
                    "password", password.getText().toString(), "apiKey", apiKey.getText().toString(),
                    "samsungAddress", samsungAddress.getText().toString(), "kodiCenter", kodiCenter.getText().toString(),
                    "samsungCenter", samsungCenter.getText().toString(),
                    "prompt", prompt.getText().toString(), "voice", voiceChoice.getSelectedItemPosition(),
                    "gain", gain.getSelectedItemPosition(), "web", webSearch.isChecked(),
                    "screen", keepScreen.isChecked(), "background", background.isChecked()));
            return true;
        } catch (Exception e) {
            status.setText("Nastavení nelze bezpečně uložit na tomto zařízení.");
            return false;
        }
    }

    private void restore() {
        gain.setSelection(2);
        keepScreen.setChecked(true);
        try {
            JSONObject config = settings.read();
            address.setText(ConnectionDefaults.value(config, "address", BuildConfig.DEFAULT_KODI_ADDRESS));
            user.setText(ConnectionDefaults.value(config, "user", BuildConfig.DEFAULT_KODI_USER));
            password.setText(ConnectionDefaults.value(config, "password", BuildConfig.DEFAULT_KODI_PASSWORD));
            apiKey.setText(ConnectionDefaults.value(config, "apiKey", BuildConfig.DEFAULT_GEMINI_API_KEY));
            samsungAddress.setText(config.optString("samsungAddress"));
            kodiCenter.setText(config.optString("kodiCenter"));
            samsungCenter.setText(config.optString("samsungCenter"));
            prompt.setText(config.optString("prompt"));
            voiceChoice.setSelection(Math.max(0, Math.min(config.optInt("voice", 0), LiveProtocol.VOICES.length - 1)));
            gain.setSelection(Math.max(0, Math.min(config.optInt("gain", 2), GAINS.length - 1)));
            webSearch.setChecked(config.optBoolean("web"));
            keepScreen.setChecked(config.optBoolean("screen", true));
            background.setChecked(config.optBoolean("background"));
        } catch (Exception e) {
            status.setText("Uložené nastavení nelze načíst. Vyplň ho znovu.");
        }
    }

    private void refresh() {
        ConversationService.State state = conversation == null ? null : conversation.state();
        boolean active = state != null && state.active();
        boolean ready = state != null && state.ready();
        if (state != null) {
            status.setText(state.message());
            transcript.setText(state.transcript());
        }
        for (View view : new View[]{address, user, password, apiKey, prompt, voiceChoice, gain, samsungAddress,
                kodiCenter, samsungCenter,
                check, webSearch, keepScreen, background, save}) view.setEnabled(!active);
        voice.setEnabled(conversation != null && !active);
        type.setEnabled(conversation != null && !active);
        end.setEnabled(active);
        message.setEnabled(ready);
        send.setEnabled(ready);
        if (active && state.microphone() && keepScreen.isChecked())
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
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

    private CheckBox checkbox(LinearLayout page, String text) {
        CheckBox box = new CheckBox(this);
        box.setText(text);
        page.addView(box);
        return box;
    }

    private Spinner spinner(LinearLayout page, String[] items) {
        Spinner spinner = new Spinner(this);
        ArrayAdapter<String> adapter = new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, items);
        spinner.setAdapter(adapter);
        page.addView(spinner);
        return spinner;
    }
}
