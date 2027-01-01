<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:956b21cf707328ec5b80e7eecffb74f7e128550f7d176ec8e459bf99546c45e9 -->

# VOICER

Identifikátor aplikace: `uk.south_fork.voicer`. Předchozí verze Kodi hlas má jiný identifikátor a nainstaluje se samostatně.

<!-- /coderabbit-ai-generated:v1 -->

Aplikace pro přirozený český rozhovor s Gemini Live. V místní knihovně Kodi umí hledat filmy, seriály a epizody, přehrát nabídnutý film nebo díl, zjistit stav a ovládat přehrávání. Volitelně může Gemini hledat přes Google. Ověřený odkaz na konkrétní video na YouTube nebo na titul v TMDb, Traktu či ČSFD aplikace předá existujícímu skriptu **YATSE.ER** v Kodi.

## První spuštění

1. Nainstaluj APK do telefonu s Androidem 13 nebo novějším. Telefon a Kodi připoj ke stejné důvěryhodné síti.
2. V Kodi zapni vzdálené ovládání přes HTTP v **Nastavení → Služby → Ovládání** a nastav uživatelské jméno a heslo. V telefonu zadej celou adresu Kodi včetně portu, například `http://192.168.1.20:8080`, a stejné údaje. Pro HTTP aplikace přijímá jen soukromou IPv4 adresu; na nedůvěryhodné síti použij vlastní HTTPS adresu. Port Kodi nezpřístupňuj do internetu.
3. Stiskni **Ověřit spojení s Kodi**. Pro otevírání odkazů v Kodi měj povolený [script.yatse.kodi 11.10.05](https://github.com/jirinajezikova-crypto/REPO/blob/a6a2ea48d71ec9c3aa41b3b97927c34030fff594/script.yatse.kodi.zip) a cílový addon, například TUBE.ER. Pro prohledávání místní knihovny není potřeba Yatse ani YATSE.ER.
4. Zadej vlastní klíč pro [Gemini API](https://aistudio.google.com/apikey). Klíč se neukládá a aplikace ho neposílá do Kodi. Zkontroluj dostupnost modelu `gemini-live-1`, [podmínky Developer API](https://aistudio.google.com/docs/terms) a [limity a ceny](https://aistudio.google.com/docs/pricing#gemini-live-1) pro svůj účet. Volitelné vyhledávání Google může spotřebovat odlišnou kvótu.
5. Stiskni **Začít hlasový rozhovor** a povol mikrofon. Aplikace posílá zvuk a výsledky dotazů potřebné k rozhovoru do Gemini. Odchod z aplikace rozhovor ukončí. Pro ověření bez mikrofonu použij **Začít textový rozhovor**.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:17fc369ec5337fc47478f162e43833f6376da13dc45590205d1bebfbe501491e -->

## Addony a Trakt

VOICER vyhledává ve třech nainstalovaných doplňcích Kodi: TUBE.ER (videa), IPTV.ER (stanice) a PLAY.ER (filmy, seriály nebo zdroje). Gemini nabídne výsledky, vybranou složku otevře a vybranou položku pošle přehrávači. Pro Trakt umí přes přihlášený PLAY.ER zobrazit první stránku doporučení, historie nebo watchlistu. Neúplná historie nedokazuje, že titul nebyl zhlédnut. Výběr českého dabingu a chování na skutečném Kodi je nutné ověřit.

## Příklady

<!-- /coderabbit-ai-generated:v1 -->

- „Najdi v knihovně Kodi film Matrix.“ Potom: „Pusť ten první.“
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:eb1f6997924210e5db788ffe76ec8fedd97282f7d880fc05880611de119feed8 -->

- „Jaký film právě běží? Pozastav ho.“
- „Posuň to o deset minut dopředu.“ Nebo: „Vrať to o dvě minuty zpátky.“

<!-- /coderabbit-ai-generated:v1 -->
- Se zapnutým vyhledáváním Google: „Najdi oficiální trailer k filmu na YouTube a pošli ho do Kodi.“

YATSE.ER může u filmového odkazu zobrazit výsledky na TV. Přijetí požadavku neznamená, že už Kodi přehrává. <!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:ab5f361585a18beb9d2b0360f18aa11d406cf78af4f274894bc3b8e7961a6942 -->

Označení „nezhlédnuté“ v knihovně Kodi odpovídá jejímu počtu přehrání. Historii Traktu zobrazí jen na žádost a pouze jako první stránku výsledků.

<!-- /coderabbit-ai-generated:v1 -->

## Sestavení

Z tohoto adresáře s JDK 17, Gradle 8.11.1 a Android SDK Platform 35 / Build Tools 35.0.0:

```sh
gradle --no-daemon testDebugUnitTest lintDebug assembleDebug
```

Zkušební APK s místním ladicím podpisem je v `app/build/outputs/apk/debug/app-debug.apk`. Testy používají místní náhradu Kodi; skutečné spojení s Gemini, přehrání v Kodi a mikrofon je potřeba ověřit na telefonu. Formát Gemini Live vychází z [dokumentace WebSocket API](https://aistudio.google.com/docs/live-api/get-started-websocket).
