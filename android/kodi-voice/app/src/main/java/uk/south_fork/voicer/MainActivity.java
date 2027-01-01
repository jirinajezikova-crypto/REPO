package uk.south_fork.voicer;

import static uk.south_fork.voicer.Json.obj;

import android.Manifest;
import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.content.ServiceConnection;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.media.AudioManager;
import android.os.Bundle;
import android.os.IBinder;
import android.text.InputFilter;
import android.text.InputType;
import android.view.View;
import android.view.Gravity;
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
    private static final int BACKGROUND = 0xFF171615, SURFACE = 0xFF272523, SURFACE_HIGH = 0xFF39322B;
    private static final int AMBER = 0xFFFFB65F, INK = 0xFF21170D, TEXT = 0xFFF7EEE6, MUTED = 0xFFC9B9A9;
    private static final int MICROPHONE = 1;
    private static final int NOTIFICATIONS = 2;
    private static final String[] GAINS = {"Bez zesílení", "Hlas +15 %", "Hlas +30 %", "Hlas +45 %"};

    private SettingsStore settings;
    private EditText address, user, password, apiKey, message, prompt;
    private EditText samsungAddress, kodiCenter, samsungCenter;
    private Spinner voiceChoice, gain;
    private CheckBox webSearch, keepScreen, background;
    private Button check, voice, type, end, send, save;
    private TextView status, settingsStatus, transcript;
    private VoiceBeacon beacon;
    private ScrollView scroll;
    private final LinearLayout[] panels = new LinearLayout[3];
    private final Button[] tabs = new Button[3];
    private int tab;
    private ConversationService conversation;
    private boolean bound;
    private boolean visible;
    private boolean quickVoiceRequested;
    private int checkGeneration;
    private final Runnable observer = this::refresh;
    private final ServiceConnection connection = new ServiceConnection() {
        @Override public void onServiceConnected(ComponentName name, IBinder binder) {
            if (!visible) return;
            conversation = ((ConversationService.Connection) binder).service();
            conversation.listen(observer);
            maybeStartQuickVoice();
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
        LinearLayout root = column();
        root.setBackgroundColor(BACKGROUND);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            var bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()
                    | WindowInsets.Type.ime());
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return insets;
        });
        scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        LinearLayout page = column();
        page.setPadding(dp(18), dp(14), dp(18), dp(20));
        root.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        scroll.addView(page);
        setContentView(root);

        LinearLayout brand = new LinearLayout(this);
        brand.setGravity(Gravity.CENTER_VERTICAL);
        android.widget.ImageView mark = new android.widget.ImageView(this);
        mark.setImageResource(R.mipmap.voicer);
        brand.addView(mark, new LinearLayout.LayoutParams(dp(40), dp(40)));
        LinearLayout brandText = column();
        brandText.setPadding(dp(12), 0, 0, 0);
        brand.addView(brandText);
        title(brandText, getString(R.string.app_name), 22);
        TextView subtitle = label(brandText, "KODI • GEMINI LIVE");
        subtitle.setTextColor(AMBER);
        subtitle.setTextSize(11);
        subtitle.setLetterSpacing(.09f);
        page.addView(brand);
        for (int i = 0; i < panels.length; i++) {
            panels[i] = column();
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
            params.topMargin = dp(18);
            page.addView(panels[i], params);
        }

        LinearLayout talk = panels[0];
        title(talk, "ROZHOVOR", 26);
        label(talk, "Ovládej Kodi přirozeným hlasem.");
        LinearLayout console = card(talk);
        beacon = new VoiceBeacon(this);
        console.addView(beacon, new LinearLayout.LayoutParams(-1, dp(148)));
        status = label(console, "Připraveno");
        status.setGravity(Gravity.CENTER);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        voice = button(console, "Začít hlasový rozhovor", this::requestVoice);
        styleButton(voice, true);
        type = button(console, "Začít textový rozhovor", () -> start(false, false));
        end = button(console, "Ukončit rozhovor", () -> {
            if (conversation != null) conversation.end("Rozhovor ukončen.");
        });
        LinearLayout dialog = card(talk);
        title(dialog, "ZPRÁVY", 15);
        message = field(dialog, "Napsat Gemini…", InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        message.setFilters(new InputFilter[]{new InputFilter.LengthFilter(1000)});
        message.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_SEND);
        message.setOnEditorActionListener((v, id, event) -> {
            if (id != android.view.inputmethod.EditorInfo.IME_ACTION_SEND) return false;
            sendText();
            return true;
        });
        send = button(dialog, "Odeslat", this::sendText);
        transcript = label(dialog, "");
        transcript.setTextIsSelectable(true);

        LinearLayout shortcuts = panels[1];
        title(shortcuts, "RYCHLÉ VOLBY", 26);
        label(shortcuts, "Připraví zprávu k odeslání v rozhovoru.");
        LinearLayout library = card(shortcuts);
        title(library, "MOJE KNIHOVNA", 15);
        shortcut(library, "Rozkoukané na Traktu", "Které filmy mám rozkoukané na Traktu?");
        shortcut(library, "Seznamy na Traktu", "Ukaž moje seznamy z Traktu.");
        shortcut(library, "Pokračovat v PLAY.ER", "Ukaž další epizody z nabídky CONTINUE v PLAY.ER.");
        LinearLayout television = card(shortcuts);
        title(television, "TELEVIZE A HUDBA", 15);
        shortcut(television, "Najít aktuální pořad", "Zjisti, co právě hraje v Kodi, a najdi pořad v PLAY.ER.");
        shortcut(television, "Aktuální vysílání", "Co teď dávají v televizi?");
        shortcut(television, "Obsazení", "Kdo hraje v tom, co právě sleduji?");

        title(panels[2], "NASTAVENÍ", 26);
        label(panels[2], "Připojení, zvuk a chování rozhovoru.");
        LinearLayout options = card(panels[2]);
        title(options, "PŘIPOJENÍ", 15);
        settingsStatus = label(options, "Připraveno");
        settingsStatus.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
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
            if (persist()) setStatus("Nastavení uloženo v telefonu.");
        });
        styleButton(save, true);
        LinearLayout navigation = new LinearLayout(this);
        navigation.setBackgroundColor(0xFF211E1A);
        navigation.setPadding(dp(8), dp(5), dp(8), dp(5));
        root.addView(navigation);
        String[] names = {"Rozhovor", "Volby", "Nastavení"};
        for (int i = 0; i < names.length; i++) {
            int selected = i;
            Button item = new Button(this);
            item.setText(names[i]);
            item.setAllCaps(false);
            item.setTextSize(13);
            item.setPadding(dp(5), 0, dp(5), 0);
            item.setOnClickListener(v -> showTab(selected));
            navigation.addView(item, new LinearLayout.LayoutParams(0, dp(48), 1));
            tabs[i] = item;
        }
        restore();
        boolean missingConfig = address.getText().toString().isBlank() || apiKey.getText().toString().isBlank();
        showTab(saved != null ? saved.getInt("tab", 0) : missingConfig ? 2 : 0);
        refresh();
        quickVoiceRequested = VoiceTileService.consume(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (VoiceTileService.consume(intent)) {
            quickVoiceRequested = true;
            maybeStartQuickVoice();
        }
    }

    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) maybeStartQuickVoice();
    }

    private void maybeStartQuickVoice() {
        if (!quickVoiceRequested || !visible || !hasWindowFocus() || conversation == null) return;
        quickVoiceRequested = false;
        if (address.getText().toString().isBlank() || !LiveSession.validKey(apiKey.getText().toString().trim())) {
            showTab(2);
            setStatus("Nejdřív nastav adresu Kodi a klíč Gemini API.");
            return;
        }
        showTab(0);
        if (!conversation.state().active()) requestVoice();
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putInt("tab", tab);
    }

    private void showTab(int selected) {
        tab = selected;
        for (int i = 0; i < panels.length; i++) {
            panels[i].setVisibility(i == selected ? View.VISIBLE : View.GONE);
            tabs[i].setSelected(i == selected);
            styleButton(tabs[i], i == selected);
        }
        scroll.scrollTo(0, 0);
    }

    private void shortcut(LinearLayout card, String name, String draft) {
        button(card, name, () -> {
            showTab(0);
            message.setText(draft);
            if (conversation != null && !conversation.state().active()) start(false, false);
            message.post(() -> scroll.smoothScrollTo(0, message.getTop() + ((View) message.getParent()).getTop()));
        });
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
            else setStatus("Bez oprávnění k mikrofonu můžeš použít textový rozhovor.");
        } else if (requestCode == NOTIFICATIONS) {
            if (results[0] == PackageManager.PERMISSION_GRANTED) start(true, background.isChecked());
            else setStatus("Pro režim na pozadí povol oznámení, nebo vypni režim na pozadí v nastavení.");
        }
    }

    private void checkKodi() {
        Kodi kodi;
        try { kodi = kodiConfig(); }
        catch (IllegalArgumentException e) { setStatus(e.getMessage()); return; }
        int attempt = ++checkGeneration;
        setStatus("Ověřuji spojení s Kodi…");
        check.setEnabled(false);
        new Thread(() -> {
            JSONObject result = kodi.execute("ovladat_kodi", obj("akce", "pripojeni"));
            runOnUiThread(() -> {
                if (!visible || checkGeneration != attempt) return;
                setStatus(result.optBoolean("ok") ? "Kodi odpovídá."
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
            setStatus("Zadej vlastní klíč Gemini API v nastavení.");
            return;
        }
        MediaTools media;
        try {
            String bridge = samsungAddress.getText().toString().strip();
            Kodi tv = bridge.isEmpty() ? null : new Kodi(bridge, "", "");
            media = new MediaTools(kodiConfig(), tv, new YatseReceiver(this),
                    centerId(kodiCenter), centerId(samsungCenter));
        } catch (IllegalArgumentException e) { setStatus(e.getMessage()); return; }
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
            setStatus("Nastavení nelze bezpečně uložit na tomto zařízení.");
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
            setStatus("Uložené nastavení nelze načíst. Vyplň ho znovu.");
        }
    }

    private void refresh() {
        ConversationService.State state = conversation == null ? null : conversation.state();
        boolean active = state != null && state.active();
        boolean ready = state != null && state.ready();
        if (state != null) {
            setStatus(state.message());
            transcript.setText(state.transcript());
        }
        beacon.update(active, ready && state.microphone());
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

    private void setStatus(CharSequence text) {
        status.setText(text);
        settingsStatus.setText(text);
    }

    private int dp(int amount) {
        return Math.round(amount * getResources().getDisplayMetrics().density);
    }

    private LinearLayout column() {
        LinearLayout view = new LinearLayout(this);
        view.setOrientation(LinearLayout.VERTICAL);
        return view;
    }

    private GradientDrawable rounded(int color, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(radius));
        return shape;
    }

    private LinearLayout card(LinearLayout parent) {
        LinearLayout view = column();
        view.setPadding(dp(14), dp(14), dp(14), dp(14));
        view.setBackground(rounded(SURFACE, 22));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.topMargin = dp(14);
        parent.addView(view, params);
        return view;
    }

    private TextView title(LinearLayout parent, String text, int size) {
        TextView view = label(parent, text);
        view.setTextSize(size);
        view.setTextColor(size <= 15 ? AMBER : TEXT);
        view.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return view;
    }

    private TextView label(LinearLayout page, String text) {
        TextView label = new TextView(this);
        label.setText(text);
        label.setTextSize(15);
        label.setTextColor(MUTED);
        label.setPadding(0, dp(2), 0, dp(3));
        page.addView(label);
        return label;
    }

    private EditText field(LinearLayout page, String hint, int variation) {
        EditText field = new EditText(this);
        field.setSingleLine(true);
        field.setInputType(InputType.TYPE_CLASS_TEXT | variation);
        field.setHint(hint);
        field.setTextColor(TEXT);
        field.setHintTextColor(MUTED);
        field.setPadding(dp(13), dp(10), dp(13), dp(10));
        field.setMinimumHeight(dp(50));
        GradientDrawable outline = rounded(BACKGROUND, 14);
        outline.setStroke(dp(1), 0xFF6A5141);
        field.setBackground(outline);
        field.setSaveEnabled(false);
        field.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.topMargin = dp(7);
        page.addView(field, params);
        return field;
    }

    private Button button(LinearLayout page, String text, Runnable action) {
        Button button = new Button(this);
        button.setText(text);
        button.setAllCaps(false);
        button.setPadding(dp(12), dp(8), dp(12), dp(8));
        button.setMinHeight(dp(48));
        styleButton(button, false);
        button.setOnClickListener(view -> action.run());
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.topMargin = dp(7);
        page.addView(button, params);
        return button;
    }

    private void styleButton(Button button, boolean strong) {
        int[][] states = {new int[]{-android.R.attr.state_enabled}, new int[]{}};
        int bg = strong ? AMBER : SURFACE_HIGH;
        button.setTextColor(new ColorStateList(states, new int[]{0xFFADA293, strong ? INK : TEXT}));
        android.graphics.drawable.StateListDrawable colors = new android.graphics.drawable.StateListDrawable();
        colors.addState(states[0], rounded(0xFF342F2B, 22));
        colors.addState(states[1], rounded(bg, 22));
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(0x38FFFFFF), colors, null));
    }

    private CheckBox checkbox(LinearLayout page, String text) {
        CheckBox box = new CheckBox(this);
        box.setText(text);
        box.setTextColor(TEXT);
        box.setMinHeight(dp(48));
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
