package uk.south_fork.voicer;

import static uk.south_fork.voicer.Json.arr;
import static uk.south_fork.voicer.Json.obj;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.appwidget.AppWidgetManager;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Intent;
import android.content.ServiceConnection;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.graphics.drawable.InsetDrawable;
import android.media.AudioManager;
import android.os.Bundle;
import android.os.IBinder;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.text.InputFilter;
import android.text.util.Linkify;
import android.text.method.LinkMovementMethod;
import android.text.InputType;
import android.view.View;
import android.view.Gravity;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.ArrayAdapter;
import android.widget.AdapterView;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.HorizontalScrollView;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.Spinner;
import android.widget.TextView;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final int BACKGROUND = 0xFF171615, SURFACE = 0xFF272523;
    private static final int BUTTON = 0xFF51443A, BUTTON_BORDER = 0xFFB89A79;
    private static final int BUTTON_DISABLED = 0xFF38312C, BUTTON_DISABLED_BORDER = 0xFF827464;
    private static final int AMBER = 0xFFFFB65F, INK = 0xFF21170D, TEXT = 0xFFF7EEE6, MUTED = 0xFFC9B9A9;
    private static final int MICROPHONE = 1;
    private static final int NOTIFICATIONS = 2;
    private static final int WAKE_MICROPHONE = 3;
    private static final int WAKE_NOTIFICATIONS = 4;
    private static final int LOCAL_MICROPHONE = 5;
    private static final String[] PLAYER_SLOTS = {"MASTER", "SECOND", "THIRD"};
    private static final String[] THINKING_LABELS = {"Rychlé (výchozí)", "Nízké", "Střední", "Vysoké"};
    private static final String[] RESPONSE_LABELS = {"Přirozená", "Stručná", "Podrobná"};
    private static final int MAX_GAIN = 45;

    private SettingsStore settings;
    private final EditText[] geminiKeys = new EditText[GeminiProfiles.COUNT];
    private Spinner geminiProfile;
    private LinearLayout geminiProfilesPanel;
    private EditText grokApiKey, groqApiKey, message, prompt, localCommand;
    private final ProfileFields[] profiles = new ProfileFields[KodiProfile.COUNT];
    private EditText samsungAddress, samsungCenter;
    private Spinner voiceChoice, thinking, responseLength, directPlayer, modelChoice;
    private final java.util.List<Button> directButtons = new java.util.ArrayList<>();
    private TextView directStatus;
    private Button localVoice, sendLocalCommand;
    private Spinner providerChoice, grokModel, grokVoice, grokSpeed, groqModel, groqSpeech;
    private LinearLayout grokSettings, groqSettings;
    private CheckBox grokReasoning;
    private TextView geminiThinkingLabel;
    private SpeechRecognizer localRecognition;
    private boolean directBusy;
    private int directGeneration;
    private SeekBar gain;
    private CheckBox webSearch, keepScreen, background, idleTimeout, rearmWake;
    private Button voice, type, end, send, save, previewVoice, wake;
    private TextView status, settingsStatus, transcript, usage;
    private VoiceBeacon beacon;
    private ScrollView scroll;
    private final LinearLayout[] panels = new LinearLayout[3];
    private final Button[] tabs = new Button[3];
    private int tab;
    private ConversationService conversation;
    private boolean bound;
    private boolean visible;
    private QuickLaunch.Mode pendingLaunch;
    private final Runnable observer = this::refresh;
    private final ServiceConnection connection = new ServiceConnection() {
        @Override public void onServiceConnected(ComponentName name, IBinder binder) {
            if (!visible) return;
            conversation = ((ConversationService.Connection) binder).service();
            conversation.listen(observer);
            handleQuickLaunch();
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
        brand.addView(brandText, new LinearLayout.LayoutParams(0, -2, 1));
        title(brandText, getString(R.string.app_name), 22);
        TextView subtitle = label(brandText, "KODI • GEMINI LIVE");
        subtitle.setTextColor(AMBER);
        subtitle.setTextSize(11);
        subtitle.setLetterSpacing(.09f);
        Button help = new Button(this);
        help.setText("?");
        help.setContentDescription("Nápověda k VOICERu");
        help.setMinWidth(dp(48));
        help.setPadding(0, 0, 0, 0);
        styleButton(help, false);
        help.setOnClickListener(view -> showHelp());
        brand.addView(help, new LinearLayout.LayoutParams(dp(48), dp(48)));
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
        status = label(console, "[   PŘIPRAVENO   ]");
        status.setGravity(Gravity.CENTER);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        HorizontalScrollView usageRow = new HorizontalScrollView(this);
        usageRow.setFillViewport(true);
        usageRow.setHorizontalScrollBarEnabled(true);
        usage = new TextView(this);
        usage.setText(ApiStatus.compactInlineUsage(ApiStatus.EMPTY_USAGE));
        usage.setSingleLine(true);
        usage.setGravity(Gravity.CENTER);
        usage.setTextSize(11);
        usage.setTextColor(MUTED);
        usage.setPadding(dp(8), dp(7), dp(8), dp(7));
        GradientDrawable usageBackground = rounded(BACKGROUND, 12);
        usageBackground.setStroke(dp(1), BUTTON_BORDER);
        usage.setBackground(usageBackground);
        usageRow.addView(usage, new android.widget.FrameLayout.LayoutParams(
                android.view.ViewGroup.LayoutParams.WRAP_CONTENT, android.view.ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams usageParams = new LinearLayout.LayoutParams(-1, -2);
        usageParams.topMargin = dp(7);
        console.addView(usageRow, usageParams);
        voice = button(console, "Začít hlasový rozhovor", this::requestVoice);
        styleButton(voice, true);
        wake = button(console, "Čekat na „Hey Jarvis“", this::requestWake);
        type = button(console, "Začít textový rozhovor", () -> start(false, false));
        button(console, "Místní ovládání Kodi", () -> showTab(1));
        end = button(console, "Ukončit rozhovor", () -> {
            if (conversation != null) conversation.end("Rozhovor ukončen.");
        });
        LinearLayout dialog = card(talk);
        title(dialog, "ZPRÁVY", 15);
        message = field(dialog, "Napsat zprávu…", InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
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
        LinearLayout direct = card(shortcuts);
        title(direct, "MÍSTNÍ OVLÁDÁNÍ KODI", 15);
        directPlayer = spinner(direct, java.util.Arrays.stream(PLAYER_SLOTS)
                .map(slot -> "KODI PLAYER  ::  " + slot).toArray(String[]::new));
        localVoice = button(direct, "Místní hlasový povel", this::requestLocalVoice);
        localCommand = field(direct, "Např. nastav hlasitost na 30", InputType.TYPE_TEXT_VARIATION_NORMAL);
        localCommand.setFilters(new InputFilter[]{new InputFilter.LengthFilter(100)});
        localCommand.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_SEND);
        localCommand.setOnEditorActionListener((v, id, event) -> {
            if (id != android.view.inputmethod.EditorInfo.IME_ACTION_SEND) return false;
            submitLocalCommand(localCommand.getText().toString(), true);
            return true;
        });
        sendLocalCommand = button(direct, "Provést napsaný povel",
                () -> submitLocalCommand(localCommand.getText().toString(), true));
        directStatus = label(direct, "");
        directStatus.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        directButton(direct, "Co se přehrává?", DirectControl.Action.STATUS);
        directButton(direct, "Pozastavit", DirectControl.Action.PAUSE);
        directButton(direct, "Pokračovat", DirectControl.Action.RESUME);
        directButton(direct, "Zastavit", DirectControl.Action.STOP);
        directButton(direct, "Hlasitost +5", DirectControl.Action.VOLUME_UP);
        directButton(direct, "Hlasitost −5", DirectControl.Action.VOLUME_DOWN);
        directButton(direct, "Ztlumit", DirectControl.Action.MUTE);
        directButton(direct, "Zapnout zvuk", DirectControl.Action.UNMUTE);
        directButton(direct, "Zpět v Kodi", DirectControl.Action.BACK);
        directButton(direct, "Domů v Kodi", DirectControl.Action.HOME);
        LinearLayout library = card(shortcuts);
        title(library, "MOJE KNIHOVNA", 15);
        shortcut(library, "Rozkoukané na Traktu", "Které filmy mám rozkoukané na Traktu?");
        shortcut(library, "Seznamy na Traktu", "Ukaž moje seznamy z Traktu.");
        shortcut(library, "Pokračovat v PLAY.ER", "Ukaž další epizody z nabídky CONTINUE v PLAY.ER.");
        shortcut(library, "Hudební knihovna Kodi", "Ukaž mi několik alb z hudební knihovny vybraného Kodi.");
        LinearLayout television = card(shortcuts);
        title(television, "TELEVIZE A HUDBA", 15);
        shortcut(television, "Najít aktuální pořad", "Zjisti, co právě hraje v Kodi, a najdi pořad v PLAY.ER.");
        shortcut(television, "Aktuální vysílání", "Co teď dávají v televizi?");
        shortcut(television, "Obsazení", "Kdo hraje v tom, co právě sleduji?");

        title(panels[2], "NASTAVENÍ", 26);
        label(panels[2], "Připojení, zvuk a chování rozhovoru.");
        LinearLayout options = card(panels[2]);
        settingsStatus = label(options, "PŘIPOJENÍ  :  Připraveno");
        settingsStatus.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        providerChoice = spinner(options, new String[]{"Gemini Live", "Grok (xAI)", "Groq"});
        providerChoice.setContentDescription("Poskytovatel rozhovoru");
        geminiProfilesPanel = column();
        options.addView(geminiProfilesPanel);
        label(geminiProfilesPanel, "Aktivní profil Gemini");
        geminiProfile = spinner(geminiProfilesPanel, new String[]{"Hlavní", "Profil 2", "Profil 3", "Profil 4", "Profil 5"});
        geminiProfile.setContentDescription("Aktivní profil Gemini");
        for (int i = 0; i < geminiKeys.length; i++) {
            String profile = i == 0 ? "hlavní" : "profil " + (i + 1);
            geminiKeys[i] = field(geminiProfilesPanel, "Klíč Gemini API · " + profile, InputType.TYPE_TEXT_VARIATION_PASSWORD);
        }
        grokApiKey = field(options, "Klíč xAI API", InputType.TYPE_TEXT_VARIATION_PASSWORD);
        groqApiKey = field(options, "Klíč Groq API", InputType.TYPE_TEXT_VARIATION_PASSWORD);
        for (int i = 0; i < profiles.length; i++) profiles[i] = new ProfileFields(panels[2], i);
        options = card(panels[2]);
        title(options, "YATSE A SAMSUNG", 15);
        samsungCenter = field(options, "ID centra TV Samsung v Yatse", InputType.TYPE_TEXT_VARIATION_NORMAL);
        samsungCenter.setInputType(InputType.TYPE_CLASS_NUMBER);
        samsungAddress = field(options, "Adresa bridge TV Samsung",
                InputType.TYPE_TEXT_VARIATION_URI);
        options = card(panels[2]);
        title(options, "HLAS A ODPOVĚDI", 15);
        label(options, "Model Gemini Live (kvóta závisí na projektu)");
        modelChoice = spinner(options, LiveProtocol.MODELS);
        label(options, "Hlas Gemini (použije se od příštího rozhovoru)");
        voiceChoice = spinner(options, LiveProtocol.VOICES);
        grokSettings = column();
        options.addView(grokSettings, new LinearLayout.LayoutParams(-1, -2));
        grokSettings.setVisibility(View.GONE);
        label(grokSettings, "Model Grok Voice");
        grokModel = spinner(grokSettings, GrokProtocol.MODELS);
        label(grokSettings, "Hlas Groku");
        grokVoice = spinner(grokSettings, GrokProtocol.VOICES);
        label(grokSettings, "Rychlost řeči Groku");
        grokSpeed = spinner(grokSettings, GrokProtocol.SPEED_LABELS);
        grokSpeed.setSelection(2);
        grokReasoning = checkbox(grokSettings, "Zapnout přemýšlení Groku");
        groqSettings = column();
        options.addView(groqSettings, new LinearLayout.LayoutParams(-1, -2));
        groqSettings.setVisibility(View.GONE);
        label(groqSettings, "Model rozhovoru Groq");
        groqModel = spinner(groqSettings, GroqClient.CHAT_MODELS);
        label(groqSettings, "Model přepisu řeči Groq");
        groqSpeech = spinner(groqSettings, GroqClient.SPEECH_MODELS);
        label(groqSettings, "Odpověď čte český hlas Androidu.");
        TextView gainLabel = label(options, "Zesílení hlasu v telefonu  :  +0 %");
        gain = new SeekBar(this);
        gain.setContentDescription("Zesílení hlasu v telefonu v procentech");
        gain.setMax(MAX_GAIN);
        gain.setMinHeight(dp(48));
        gain.setProgressTintList(ColorStateList.valueOf(AMBER));
        gain.setThumbTintList(ColorStateList.valueOf(AMBER));
        options.addView(gain, new LinearLayout.LayoutParams(-1, dp(48)));
        gain.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar bar, int value, boolean fromUser) {
                gainLabel.setText("Zesílení hlasu v telefonu  :  +" + value + " %");
            }
            @Override public void onStartTrackingTouch(SeekBar bar) {}
            @Override public void onStopTrackingTouch(SeekBar bar) {}
        });
        label(options, "Délka odpovědi modelu");
        responseLength = spinner(options, RESPONSE_LABELS);
        geminiThinkingLabel = label(options, "Hloubka přemýšlení modelu");
        thinking = spinner(options, THINKING_LABELS);
        prompt = field(options, "Vlastní styl, např. Odpovídej stručně a tykej mi", InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        prompt.setSingleLine(false);
        prompt.setMinLines(2);
        prompt.setFilters(new InputFilter[]{new InputFilter.LengthFilter(1500)});
        previewVoice = button(options, "Vyzkoušet hlas", this::previewVoice);
        webSearch = checkbox(options, "Povolit vyhledávání přes Google");
        keepScreen = checkbox(options, "Nezhasínat displej při hlasovém rozhovoru");
        background = checkbox(options, "Pokračovat na pozadí i po zamčení");
        idleTimeout = checkbox(options, "Ukončit rozhovor po 2 minutách bez řeči");
        rearmWake = checkbox(options, "Po 2 min ticha znovu čekat „Hey Jarvis“");
        save = button(options, "Uložit nastavení", () -> {
            if (persist()) setStatus("Nastavení uloženo v telefonu.");
        });
        styleButton(save, true);
        LinearLayout access = card(panels[2]);
        title(access, "RYCHLÉ SPUŠTĚNÍ", 15);
        button(access, "Přidat widget na plochu", () -> pinWidget(VoiceWidget.class));
        button(access, "Přidat widget s tokeny", () -> pinWidget(UsageWidget.class));
        button(access, "Přidat widget s tokeny a modelem", () -> pinWidget(UsageWidget.Detailed.class));
        button(access, "Nastavit jako výchozího asistenta", this::openAssistantSettings);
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
            LinearLayout.LayoutParams tabLayout = new LinearLayout.LayoutParams(0, dp(48), 1);
            tabLayout.setMargins(dp(4), 0, dp(4), 0);
            navigation.addView(item, tabLayout);
            tabs[i] = item;
        }
        restore();
        providerChoice.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                refreshProviderSettings(conversation == null || !conversation.state().active());
            }

            @Override public void onNothingSelected(AdapterView<?> parent) {}
        });
        boolean missingConfig = !hasKodiProfile() || selectedKey().isBlank();
        showTab(saved != null ? saved.getInt("tab", 0) : missingConfig ? 2 : 0);
        refresh();
        pendingLaunch = QuickLaunch.consume(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        QuickLaunch.Mode launch = QuickLaunch.consume(intent);
        if (launch != null) {
            pendingLaunch = launch;
            handleQuickLaunch();
        }
    }

    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) handleQuickLaunch();
    }

    private void handleQuickLaunch() {
        if (pendingLaunch == null || !visible || !hasWindowFocus() || conversation == null) return;
        QuickLaunch.Mode launch = pendingLaunch;
        pendingLaunch = null;
        if (!hasKodiProfile() || !LiveSession.validKey(selectedKey())) {
            showTab(2);
            setStatus("Nejdřív nastav profil Kodi a API klíč pro vybraného poskytovatele.");
            return;
        }
        showTab(0);
        if (launch == QuickLaunch.Mode.TEXT) {
            if (!conversation.state().active()) start(false, false);
            message.post(() -> scroll.smoothScrollTo(0, message.getTop() + ((View) message.getParent()).getTop()));
        } else if (launch == QuickLaunch.Mode.VOICE && !conversation.state().active()) {
            requestVoice();
        }
    }

    private void pinWidget(Class<? extends android.appwidget.AppWidgetProvider> provider) {
        AppWidgetManager manager = getSystemService(AppWidgetManager.class);
        if (manager != null && manager.isRequestPinAppWidgetSupported()
                && manager.requestPinAppWidget(new ComponentName(this, provider), null, null)) return;
        setStatus("Na ploše podrž prázdné místo a v nabídce widgetů vyber VOICER.");
    }

    private void openAssistantSettings() {
        try {
            startActivity(new Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS));
        } catch (ActivityNotFoundException e) {
            setStatus("V nastavení Androidu otevři Aplikace → Výchozí aplikace → Digitální asistent.");
        }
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
            tabs[i].setBackground(new InsetDrawable(tabs[i].getBackground(), 0, dp(4), 0, dp(4)));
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
        if (localRecognition != null) {
            finishLocalVoice(localRecognition);
            directStatus.setText("");
        }
        ++directGeneration;
        directBusy = false;
        directPlayer.setEnabled(true);
        for (Button button : directButtons) button.setEnabled(true);
        for (ProfileFields fields : profiles) {
            ++fields.checkGeneration;
            fields.feedback.setText("");
        }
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

    private void directButton(LinearLayout parent, String label, DirectControl.Action action) {
        directButtons.add(button(parent, label, () -> directCommand(DirectControl.request(action))));
    }

    private void submitLocalCommand(String phrase, boolean typed) {
        if (directBusy || localRecognition != null || !visible) return;
        DirectControl.Request request = DirectControl.fromPhrase(phrase);
        if (request == null) {
            directStatus.setText("Neznámý povel. Zkus „nastav hlasitost na 30“ nebo „posuň o 2 minuty zpět“.");
            return;
        }
        if (directCommand(request) && typed) localCommand.setText("");
    }

    private boolean directCommand(DirectControl.Request request) {
        if (directBusy || localRecognition != null || !visible) return false;
        int selected = directPlayer.getSelectedItemPosition();
        if (selected < 0 || selected >= profiles.length) return false;
        KodiProfile profile = profiles[selected].value();
        Kodi endpoint;
        try { endpoint = profile.client(); }
        catch (IllegalArgumentException e) { directStatus.setText(e.getMessage()); return false; }
        int current = ++directGeneration;
        directBusy = true;
        refresh();
        directPlayer.setEnabled(false);
        for (Button button : directButtons) button.setEnabled(false);
        directStatus.setText("Komunikuji s Kodi…");
        new Thread(() -> {
            JSONObject result = endpoint.execute(request.tool(), request.args());
            runOnUiThread(() -> {
                if (!visible || current != directGeneration) return;
                directBusy = false;
                refresh();
                directPlayer.setEnabled(true);
                for (Button button : directButtons) button.setEnabled(true);
                directStatus.setText(DirectControl.describe(result));
            });
        }, "VOICER direct control").start();
        return true;
    }

    private void requestLocalVoice() {
        if (!visible || localRecognition != null || directBusy || conversation == null
                || conversation.state().active()) return;
        if (!SpeechRecognizer.isOnDeviceRecognitionAvailable(this)) {
            directStatus.setText("Android nemá dostupné místní rozpoznávání řeči.");
            return;
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, LOCAL_MICROPHONE);
            return;
        }
        try {
            SpeechRecognizer recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(this);
            localRecognition = recognizer;
            directPlayer.setEnabled(false);
            for (Button button : directButtons) button.setEnabled(false);
            refresh();
            directStatus.setText("Poslouchám… Zkus „pauza“, „pokračuj“ nebo „zesil“.");
            recognizer.setRecognitionListener(new RecognitionListener() {
                @Override public void onReadyForSpeech(Bundle params) {}
                @Override public void onBeginningOfSpeech() {}
                @Override public void onRmsChanged(float rms) {}
                @Override public void onBufferReceived(byte[] buffer) {}
                @Override public void onEndOfSpeech() {}
                @Override public void onPartialResults(Bundle results) {}
                @Override public void onEvent(int eventType, Bundle params) {}

                @Override public void onError(int error) {
                    if (!finishLocalVoice(recognizer)) return;
                    directStatus.setText(switch (error) {
                        case SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED,
                                SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE ->
                                "Místní rozpoznávání češtiny není dostupné. Zkontroluj jazykové balíčky Androidu.";
                        case SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT ->
                                "Povel jsem nerozpoznal. Zkus to znovu.";
                        default -> "Místní rozpoznávání řeči se nezdařilo.";
                    });
                }

                @Override public void onResults(Bundle results) {
                    if (!finishLocalVoice(recognizer)) return;
                    var phrases = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    if (phrases == null || phrases.isEmpty()) {
                        directStatus.setText("Povel jsem nerozpoznal. Zkus to znovu.");
                        return;
                    }
                    submitLocalCommand(phrases.get(0), false);
                }
            });
            recognizer.startListening(new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "cs-CZ"));
            localVoice.postDelayed(() -> {
                if (finishLocalVoice(recognizer)) directStatus.setText("Povel jsem nerozpoznal včas.");
            }, 15000);
        } catch (RuntimeException e) {
            if (localRecognition != null) finishLocalVoice(localRecognition);
            directStatus.setText("Místní rozpoznávání řeči se nepodařilo spustit.");
        }
    }

    private boolean finishLocalVoice(SpeechRecognizer recognizer) {
        if (recognizer != localRecognition) return false;
        localRecognition = null;
        recognizer.destroy();
        directPlayer.setEnabled(true);
        for (Button button : directButtons) button.setEnabled(true);
        refresh();
        return visible;
    }

    private void showHelp() {
        TextView content = new TextView(this);
        content.setText(HelpContent.TEXT);
        content.setTextColor(TEXT);
        content.setLinkTextColor(AMBER);
        content.setTextSize(15);
        content.setTextIsSelectable(true);
        content.setPadding(dp(18), dp(12), dp(18), dp(18));
        Linkify.addLinks(content, Linkify.WEB_URLS);
        content.setMovementMethod(LinkMovementMethod.getInstance());
        ScrollView body = new ScrollView(this);
        body.addView(content);
        new AlertDialog.Builder(this).setTitle("Nápověda VOICER")
                .setView(body).setPositiveButton("Zavřít", null).show();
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

    private void requestWake() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, WAKE_MICROPHONE);
        } else if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, WAKE_NOTIFICATIONS);
        } else {
            start(true, true, true);
        }
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (results.length == 0) return;
        if (requestCode == LOCAL_MICROPHONE) {
            if (results[0] == PackageManager.PERMISSION_GRANTED) requestLocalVoice();
            else directStatus.setText("Povol mikrofon pro hlasové povely.");
        } else if (requestCode == MICROPHONE) {
            if (results[0] == PackageManager.PERMISSION_GRANTED) requestVoice();
            else setStatus("Bez oprávnění k mikrofonu můžeš použít textový rozhovor.");
        } else if (requestCode == NOTIFICATIONS) {
            if (results[0] == PackageManager.PERMISSION_GRANTED) start(true, background.isChecked());
            else setStatus("Pro režim na pozadí povol oznámení, nebo vypni režim na pozadí v nastavení.");
        } else if (requestCode == WAKE_MICROPHONE || requestCode == WAKE_NOTIFICATIONS) {
            if (results[0] == PackageManager.PERMISSION_GRANTED) requestWake();
            else setStatus("Pro čekání na oslovení povol mikrofon a oznámení.");
        }
    }

    private boolean hasKodiProfile() {
        for (ProfileFields fields : profiles) {
            KodiProfile profile = fields.value();
            if (profile.enabled() && (!profile.address().isBlank() || !profile.center().isBlank())) return true;
        }
        return false;
    }

    private void checkKodi(ProfileFields fields) {
        KodiProfile profile = fields.value();
        Kodi kodi;
        try { kodi = profile.client(); }
        catch (IllegalArgumentException e) { fields.feedback.setText(e.getMessage()); return; }
        int attempt = ++fields.checkGeneration;
        fields.feedback.setText("Ověřuji spojení…");
        new Thread(() -> {
            JSONObject result = kodi.execute("ovladat_kodi", obj("akce", "pripojeni"));
            runOnUiThread(() -> {
                if (!visible || fields.checkGeneration != attempt || !fields.value().equals(profile)) return;
                fields.feedback.setText(result.optBoolean("ok") ? "Kodi odpovídá."
                        : result.optString("detail", "Kodi neodpovědělo podle očekávání."));
            });
        }, "VOICER connection check").start();
    }

    private final class ProfileFields {
        final EditText name, address, user, password, center;
        final CheckBox enabled, authentication;
        final Button check;
        final TextView feedback;
        final LinearLayout form;
        int checkGeneration;

        ProfileFields(LinearLayout page, int index) {
            LinearLayout group = card(page);
            title(group, "XBMC KODI  ::  " + PLAYER_SLOTS[index], 16);
            enabled = checkbox(group, "Používat tento přehrávač");
            form = column();
            group.addView(form, new LinearLayout.LayoutParams(-1, -2));
            name = field(form, "Název pro hlasové povely (např. Ložnice)", InputType.TYPE_TEXT_VARIATION_NORMAL);
            name.setFilters(new InputFilter[]{new InputFilter.LengthFilter(40)});
            address = field(form, "Adresa Kodi, např. http://192.168.1.20:8080", InputType.TYPE_TEXT_VARIATION_URI);
            authentication = checkbox(form, "Používat přihlášení");
            user = field(form, "Uživatelské jméno Kodi", InputType.TYPE_TEXT_VARIATION_NORMAL);
            password = field(form, "Heslo Kodi", InputType.TYPE_TEXT_VARIATION_PASSWORD);
            center = field(form, "ID centra v Yatse (volitelné)", InputType.TYPE_TEXT_VARIATION_NORMAL);
            center.setInputType(InputType.TYPE_CLASS_NUMBER);
            check = button(form, "Ověřit spojení s Kodi", () -> checkKodi(this));
            feedback = label(form, "");
            feedback.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
            enabled.setOnCheckedChangeListener((box, value) -> {
                ++checkGeneration;
                feedback.setText("");
                form.setVisibility(value ? View.VISIBLE : View.GONE);
            });
            authentication.setOnCheckedChangeListener((box, value) -> updateAuthentication());
        }

        void updateAuthentication() {
            int visibility = authentication.isChecked() ? View.VISIBLE : View.GONE;
            user.setVisibility(visibility);
            password.setVisibility(visibility);
        }

        void restore(KodiProfile profile) {
            enabled.setChecked(profile.enabled());
            form.setVisibility(profile.enabled() ? View.VISIBLE : View.GONE);
            authentication.setChecked(profile.authentication());
            updateAuthentication();
            name.setText(profile.name());
            address.setText(profile.address());
            user.setText(profile.user());
            password.setText(profile.password());
            center.setText(profile.center());
        }

        KodiProfile value() {
            return new KodiProfile(name.getText().toString(), address.getText().toString(), user.getText().toString(),
                    password.getText().toString(), center.getText().toString(), enabled.isChecked(), authentication.isChecked());
        }

        void editable(boolean value) {
            for (View view : new View[]{enabled, authentication, name, address, user, password, center, check})
                view.setEnabled(value);
        }
    }

    private VoiceProvider selectedProvider() {
        return switch (providerChoice.getSelectedItemPosition()) {
            case 1 -> VoiceProvider.GROK;
            case 2 -> VoiceProvider.GROQ;
            default -> VoiceProvider.GEMINI;
        };
    }

    private String selectedKey() {
        return switch (selectedProvider()) {
            case GROK -> grokApiKey.getText().toString().trim();
            case GROQ -> groqApiKey.getText().toString().trim();
            case GEMINI -> geminiKeys[GeminiProfiles.slot(geminiProfile.getSelectedItemPosition())].getText().toString().trim();
        };
    }

    private void refreshProviderSettings(boolean editable) {
        boolean gemini = selectedProvider() == VoiceProvider.GEMINI;
        geminiProfilesPanel.setVisibility(gemini ? View.VISIBLE : View.GONE);
        geminiProfile.setEnabled(editable && gemini);
        for (EditText key : geminiKeys) key.setEnabled(editable && gemini);
        boolean grok = selectedProvider() == VoiceProvider.GROK;
        boolean groq = selectedProvider() == VoiceProvider.GROQ;
        grokApiKey.setEnabled(editable && grok);
        groqApiKey.setEnabled(editable && groq);
        voiceChoice.setEnabled(editable && gemini);
        modelChoice.setEnabled(editable && gemini);
        webSearch.setEnabled(editable && gemini);
        geminiThinkingLabel.setVisibility(gemini ? View.VISIBLE : View.GONE);
        thinking.setVisibility(gemini ? View.VISIBLE : View.GONE);
        grokSettings.setVisibility(grok ? View.VISIBLE : View.GONE);
        groqSettings.setVisibility(groq ? View.VISIBLE : View.GONE);
        groqModel.setEnabled(editable && groq);
        groqSpeech.setEnabled(editable && groq);
        gain.setEnabled(editable && !groq);
        for (View option : new View[]{grokModel, grokVoice, grokSpeed, grokReasoning})
            option.setEnabled(editable && grok);
    }

    private GrokProtocol.Options grokOptions() {
        return new GrokProtocol.Options(grokModel.getSelectedItemPosition(), grokVoice.getSelectedItemPosition(),
                grokSpeed.getSelectedItemPosition(), grokReasoning.isChecked());
    }

    private GroqClient.Options groqOptions() {
        return new GroqClient.Options(groqModel.getSelectedItemPosition(), groqSpeech.getSelectedItemPosition());
    }

    private static String missingKey(VoiceProvider provider) {
        return switch (provider) {
            case GROK -> "Zadej vlastní klíč xAI API v nastavení.";
            case GROQ -> "Zadej vlastní klíč Groq API v nastavení.";
            case GEMINI -> "Zadej vlastní klíč API vybraného profilu Gemini v nastavení.";
        };
    }

    private void start(boolean microphone, boolean keepBackground) {
        start(microphone, keepBackground, false);
    }

    private void start(boolean microphone, boolean keepBackground, boolean wakeMode) {
        if (!visible || localRecognition != null || conversation == null || conversation.state().active()) return;
        VoiceProvider provider = selectedProvider();
        String key = selectedKey();
        if (!LiveSession.validKey(key)) {
            setStatus(missingKey(provider));
            return;
        }
        MediaTools media;
        try {
            String bridge = samsungAddress.getText().toString().strip();
            Kodi tv = bridge.isEmpty() ? null : new Kodi(bridge, "", "");
            java.util.List<MediaTools.Player> players = new java.util.ArrayList<>();
            for (int i = 0; i < profiles.length; i++) {
                KodiProfile profile = profiles[i].value();
                if (!profile.enabled()) continue;
                try { players.add(profile.player(i)); }
                catch (IllegalArgumentException e) {
                    throw new IllegalArgumentException(KodiProfile.label(i) + ": " + e.getMessage(), e);
                }
            }
            media = new MediaTools(players, tv, new YatseReceiver(this),
                    KodiProfile.centerId(samsungCenter.getText().toString()));
        } catch (IllegalArgumentException e) { setStatus(e.getMessage()); return; }
        persist();
        if (wakeMode) {
            conversation.waitForWake(media, key, webSearch.isChecked(), (String) voiceChoice.getSelectedItem(),
                    prompt.getText().toString(), gain.getProgress(), thinking.getSelectedItemPosition(),
                    responseLength.getSelectedItemPosition(), idleTimeout.isChecked(), modelChoice.getSelectedItemPosition(), rearmWake.isChecked(), provider, grokOptions(), groqOptions());
        } else {
            conversation.begin(media, key, microphone, webSearch.isChecked(),
                    (String) voiceChoice.getSelectedItem(), prompt.getText().toString(),
                    gain.getProgress(), thinking.getSelectedItemPosition(), responseLength.getSelectedItemPosition(), keepBackground, idleTimeout.isChecked(), modelChoice.getSelectedItemPosition(), provider, grokOptions(), groqOptions());
        }
    }

    private void previewVoice() {
        if (!visible || localRecognition != null || conversation == null) return;
        if (conversation.state().preview()) {
            conversation.end("Ukázka hlasu zastavena.");
            return;
        }
        if (conversation.state().active()) return;
        VoiceProvider provider = selectedProvider();
        String key = selectedKey();
        if (provider != VoiceProvider.GROQ && !LiveSession.validKey(key)) {
            setStatus(missingKey(provider));
            return;
        }
        conversation.preview(key, (String) voiceChoice.getSelectedItem(), prompt.getText().toString(),
                gain.getProgress(), thinking.getSelectedItemPosition(), responseLength.getSelectedItemPosition(), modelChoice.getSelectedItemPosition(), provider, grokOptions(), groqOptions());
    }

    private void sendText() {
        String value = message.getText().toString().strip();
        if (conversation != null && !value.isEmpty() && conversation.sendText(value)) message.setText("");
    }

    private boolean persist() {
        try {
            var savedProfiles = arr();
            for (ProfileFields fields : profiles) savedProfiles.put(fields.value().save());
            var grok = grokOptions();
            JSONObject config = obj("kodiProfiles", savedProfiles,
                    "grokApiKey", grokApiKey.getText().toString(), "groqApiKey", groqApiKey.getText().toString(), "voiceProvider", selectedProvider().name(),
                    "samsungAddress", samsungAddress.getText().toString(),
                    "samsungCenter", samsungCenter.getText().toString(),
                    "prompt", prompt.getText().toString(), "voice", voiceChoice.getSelectedItemPosition(),
                    "model", modelChoice.getSelectedItemPosition(),
                    "grokModel", grok.model(), "grokVoice", grok.voice(), "grokSpeed", grok.speed(),
                    "grokReasoning", grok.reasoning(),
                    "groqModel", groqOptions().chat(), "groqSpeech", groqOptions().speech(),
                    "gainPercent", gain.getProgress(), "thinking", thinking.getSelectedItemPosition(),
                    "responseLength", responseLength.getSelectedItemPosition(), "web", webSearch.isChecked(),
                    "screen", keepScreen.isChecked(), "background", background.isChecked(),
                    "idleTimeout", idleTimeout.isChecked(), "rearmWake", rearmWake.isChecked());
            String[] keys = new String[geminiKeys.length];
            for (int i = 0; i < keys.length; i++) keys[i] = geminiKeys[i].getText().toString();
            GeminiProfiles.write(config, keys, geminiProfile.getSelectedItemPosition());
            settings.save(config);
            return true;
        } catch (Exception e) {
            setStatus("Nastavení nelze bezpečně uložit na tomto zařízení.");
            return false;
        }
    }

    private void restore() {
        gain.setProgress(30);
        keepScreen.setChecked(true);
        KodiProfile defaults = new KodiProfile("", BuildConfig.DEFAULT_KODI_ADDRESS, BuildConfig.DEFAULT_KODI_USER,
                BuildConfig.DEFAULT_KODI_PASSWORD, "", true, false);
        for (int i = 0; i < profiles.length; i++) profiles[i].restore(KodiProfile.read(obj(), i, defaults));
        try {
            JSONObject config = settings.read();
            for (int i = 0; i < profiles.length; i++) profiles[i].restore(KodiProfile.read(config, i, defaults));
            for (int i = 0; i < geminiKeys.length; i++) {
                geminiKeys[i].setText(GeminiProfiles.key(config, i, BuildConfig.DEFAULT_GEMINI_API_KEY));
            }
            geminiProfile.setSelection(GeminiProfiles.selected(config));
            grokApiKey.setText(config.optString("grokApiKey"));
            groqApiKey.setText(config.optString("groqApiKey"));
            providerChoice.setSelection(switch (VoiceProvider.read(config.optString("voiceProvider"))) {
                case GROK -> 1;
                case GROQ -> 2;
                case GEMINI -> 0;
            });
            samsungAddress.setText(config.optString("samsungAddress"));
            samsungCenter.setText(config.optString("samsungCenter"));
            prompt.setText(config.optString("prompt"));
            voiceChoice.setSelection(Math.max(0, Math.min(config.optInt("voice", 0), LiveProtocol.VOICES.length - 1)));
            modelChoice.setSelection(Math.max(0, Math.min(config.optInt("model", 0), LiveProtocol.MODELS.length - 1)));
            int legacyGain = Math.max(0, Math.min(config.optInt("gain", 2), 3)) * 15;
            gain.setProgress(Math.max(0, Math.min(config.optInt("gainPercent", legacyGain), MAX_GAIN)));
            thinking.setSelection(Math.max(0, Math.min(config.optInt("thinking"), THINKING_LABELS.length - 1)));
            var grok = new GrokProtocol.Options(config.optInt("grokModel", 0), config.optInt("grokVoice", 0),
                    config.optInt("grokSpeed", 2), config.optBoolean("grokReasoning", config.optInt("thinking", 0) > 0));
            grokModel.setSelection(grok.model());
            grokVoice.setSelection(grok.voice());
            grokSpeed.setSelection(grok.speed());
            grokReasoning.setChecked(grok.reasoning());
            var groq = new GroqClient.Options(config.optInt("groqModel", 0), config.optInt("groqSpeech", 0));
            groqModel.setSelection(groq.chat());
            groqSpeech.setSelection(groq.speech());
            responseLength.setSelection(Math.max(0, Math.min(config.optInt("responseLength"), RESPONSE_LABELS.length - 1)));
            webSearch.setChecked(config.optBoolean("web"));
            keepScreen.setChecked(config.optBoolean("screen", true));
            background.setChecked(config.optBoolean("background"));
            idleTimeout.setChecked(config.optBoolean("idleTimeout"));
            rearmWake.setChecked(config.optBoolean("rearmWake"));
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
            usage.setText(ApiStatus.compactInlineUsage(state.usage().isEmpty() ? ApiStatus.EMPTY_USAGE : state.usage()));
        }
        beacon.update(active, ready && state.microphone());
        for (ProfileFields fields : profiles) fields.editable(!active);
        for (View view : new View[]{providerChoice, prompt, gain, thinking, responseLength, samsungAddress,
                samsungCenter, keepScreen, background, idleTimeout, rearmWake, save}) view.setEnabled(!active);
        refreshProviderSettings(!active);
        boolean canStart = conversation != null && !active && localRecognition == null;
        localVoice.setEnabled(canStart && !directBusy);
        sendLocalCommand.setEnabled(localRecognition == null && !directBusy);
        voice.setEnabled(canStart);
        type.setEnabled(canStart);
        wake.setEnabled(canStart);
        end.setText(active && state.waitingForWake() ? "Ukončit čekání" : "Ukončit rozhovor");
        boolean previewing = active && state.preview();
        previewVoice.setText(previewing ? "Zastavit ukázku" : "Vyzkoušet hlas");
        previewVoice.setEnabled(canStart || previewing);
        end.setEnabled(active && !previewing);
        message.setEnabled(ready && !previewing);
        send.setEnabled(ready && !previewing);
        if (active && state.microphone() && keepScreen.isChecked())
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    private void setStatus(CharSequence text) {
        String display = switch (text.toString()) {
            case "Připraveno" -> "[   PŘIPRAVENO   ]";
            case "Rozhovor ukončen." -> "[   ROZHOVOR UKONČEN   ]";
            default -> text.toString();
        };
        status.setText(display);
        settingsStatus.setText("PŘIPOJENÍ  :  " + text);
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
        button.setTextColor(new ColorStateList(states, new int[]{0xFFC0B3A7, strong ? INK : TEXT}));
        GradientDrawable disabled = rounded(BUTTON_DISABLED, 22);
        disabled.setStroke(dp(1), BUTTON_DISABLED_BORDER);
        GradientDrawable enabled = rounded(strong ? AMBER : BUTTON, 22);
        enabled.setStroke(dp(1), strong ? 0xFFFFD3A1 : BUTTON_BORDER);
        android.graphics.drawable.StateListDrawable colors = new android.graphics.drawable.StateListDrawable();
        colors.addState(states[0], disabled);
        colors.addState(states[1], enabled);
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
