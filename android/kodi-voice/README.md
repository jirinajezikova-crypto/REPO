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
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:55b6ca6a9d8db302110a1f13f91b65f9e05ac659bae5c9ab630fdbfd361ca8d3 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:53ede7bd348e25daaf488a4a4447ca4fafb93f834d0026222812e8e86e820adc -->

4. Zadej vlastní klíč pro [Gemini API](https://aistudio.google.com/apikey). Nastavení ulož v části **Nastavení připojení a hlasu**; přihlašovací údaje jsou šifrovaně uložené v telefonu. Klíč Gemini se neposílá do Kodi. Po odinstalaci bude třeba údaje zadat znovu. Zkontroluj dostupnost modelu `gemini-live-1`, [podmínky Developer API](https://aistudio.google.com/docs/terms) a [kvóty](https://aistudio.google.com/docs/pricing#gemini-live-1) pro svůj účet.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:8d5fd52d7ecbfe4aac7b0e7f5fe570a9d1ee5240b018eed48fc1e52c0fd1d2a0 -->

Pro více členů rodiny je v **Nastavení → Aktivní profil Gemini** pět profilů. Dosavadní klíč je v profilu **Hlavní**. Každý člen může na tomto telefonu zadat klíč svého projektu do dalšího profilu. Před novým rozhovorem vyber svůj profil a ulož nastavení. Klíče jsou uložené v šifrovaném nastavení telefonu; profily neslouží jako přihlašovací zámek. Při vyčerpání kvóty aplikace ukáže chybu pro vybraný projekt. [Limity Gemini](https://ai.google.dev/gemini-api/docs/rate-limits) se počítají na projekt, takže více klíčů ke stejnému projektu limit nezvýší.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->
5. Stiskni **Začít hlasový rozhovor** a povol mikrofon. Aplikace posílá Gemini zvuk a výsledky dotazů potřebné pro rozhovor. Pro ověření bez mikrofonu použij textový režim.

## Hlas a pozadí

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:cda57f1444f4795cbde967f0c97a214740f6e5386a05f4d5cd5005b150137129 -->

V nastavení lze změnit hlas Gemini, vybrat stručné nebo podrobné odpovědi a přidat vlastní pokyny ke stylu. Posuvník upravuje zesílení hlasu v telefonu od 0 do +45 %; výchozí hodnota je +30 %. Hlasitost Kodi má vlastní povely. Nastavení se použije od nového rozhovoru.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:eb0d1a9230a7a95859f7ca9af19f904501d81ee31f684981be118d5a894fd163 -->

V nastavení klepni na **Vyzkoušet hlas**. Gemini přehraje krátkou ukázku s právě nastaveným hlasem, zesílením a stylem odpovědi. Ukázka používá API klíč a připojení k internetu; můžeš ji kdykoli zastavit stejným tlačítkem. Mikrofon ani připojení ke Kodi nejsou potřeba.

Pro běžné povely ponech **Rychlé** přemýšlení.

<!-- /coderabbit-ai-generated:v1 --> Pro složitější dotazy můžeš vyzkoušet nízké, střední nebo vysoké přemýšlení; odpověď může trvat déle. [Gemini Live – přemýšlení](https://ai.google.dev/gemini-api/docs/live-api/thinking) · [Hlasy Gemini Live](https://ai.google.dev/gemini-api/docs/live-api/capabilities#change-voice-and-language)

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:9414fea74549c235915eb850bcd1fd910f10a679f16e94559f9ea97110763071 -->

## Hudba v Kodi a na NAS

„Najdi alba od Daft Punk v Kodi“ → „Pusť druhé album“ nebo „Přidej ho do fronty“. Stejně lze hledat skladby podle názvu a interpreta nebo přehrát hudbu od vybraného interpreta. Hudební fronta patří vybranému Kodi.

Hudba uložená na NAS musí být v hudební knihovně právě vybraného Kodi. Zdroj, přihlášení na NAS a aktualizaci knihovny spravuje Kodi. VOICER pracuje přes jeho [JSON-RPC](https://github.com/xbmc/xbmc/blob/Omega/xbmc/interfaces/json-rpc/schema/methods.json): nepotřebuje samostatné přihlášení na NAS ani přístup k MariaDB. Sdílená cache PLAY.ER sama nesdílí index hudby ani přehrávací frontu. Předávání do telefonu přes YATSE CONNECT zůstává samostatná funkce.

## Více přehrávačů Kodi

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:72393b6068fa24276443f5e18f8901ae9cf35098af2278867ab80397553ca2f9 -->

V nastavení můžeš mít až tři profily. Každému dej název pro hlasové povely (např. **Ložnice**). Pro ovládání přes Yatse stačí číslo jeho centra; přihlášení si spravuje Yatse. Pro přímé funkce VOICERu (stav, hledání nebo přehrávání bez Yatse) přidej adresu a ověř spojení. **Používat přihlášení** vypni, pokud ho tvoje Kodi nevyžaduje. Vypnutím **Používat tento přehrávač** profil skryješ z hlasové nabídky a VOICER se na něj nepřipojí. Uložené údaje zůstanou pro příští zapnutí. Nový rozhovor začíná na prvním zapnutém profilu s přímou adresou, pokud nějaký máš.

<!-- /coderabbit-ai-generated:v1 -->

- „Jaké mám přehrávače Kodi?“ → „Ovládej Kodi v ložnici.“ → „Pozastav přehrávání.“ Další povely míří na vybraný profil, jako při práci s novým ovladačem.
- Pro Yatse přidej číslo centra do stejného profilu. „Přepni Yatse na Kodi v ložnici“ změní centrum v Yatse. „Přepni výstup Yatse na Kodi v ložnici bez fronty“ požádá o změnu výstupu. Tím se nemění, na které Kodi míří přímé povely VOICERu.
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:adb8f50b2d1a648f45f0b7d2f8e7bb6c1d0fcd4fbce70c25200e40a89f520797 -->

- Dosavadní přenos hudební fronty YATSE CONNECT do telefonu vyžaduje, aby bylo v Yatse vybrané stejné Kodi. Přenos celé fronty mezi dvěma přehrávači Kodi není ověřený.
- „Probuď zařízení právě vybrané v Yatse“ použije **Wake on LAN** podle nastavení Yatse. Vyber centrum předem; hlasový povel ho sám nepřepíná. „Ukonči aplikaci Kodi v ložnici“ končí jen Kodi. „Restartuj celé zařízení v ložnici“ nebo „Vypni zařízení v ložnici“ ovládá celý host. Povel může uspět, jen pokud jej podporuje konfigurace cílového zařízení. [Rozhraní Yatse](https://yatse.tv/wiki/yatse-api)

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

Displej ve výchozím nastavení zůstává při hlasovém rozhovoru v aplikaci rozsvícený. Pro pokračování po zamčení či přechodu do jiné aplikace zapni **Pokračovat na pozadí** a povol oznámení. Už spuštěný rozhovor ukončíš v aplikaci nebo v oznámení. <!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:e415b794173f8ebfc7db1b8f6dbefc33bc6db9705e1d6176e673b9e5b65684f3 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:d8665b238630e96e86da257f905929ca199bef9695e6fb229c96c1d83b9c13b0 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:ccdb2c61781b3cbe53ac158639d62ad76b70afe2415aba4c78b290c2526d12a7 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:d5a0a49f97ef23cd2819782cc27ddbc136621102c3419c039f13ec247929201e -->

Pro experimentální hlasové probuzení otevři VOICER a klepni na **Čekat na „Hey Jarvis“**. Po povolení mikrofonu a oznámení můžeš telefon zamknout. Fráze se rozpoznává místně; po zachycení počkej na pípnutí a pak řekni svůj požadavek česky. V Nastavení můžeš zapnout **Po 2 minutách nečinnosti znovu čekat na Hey Jarvis**. Čekání pokračuje i po odebrání VOICERu z přehledu aplikací. Zastavíš ho v aplikaci nebo tlačítkem **Ukončit** v oznámení. Po vynuceném zastavení Androidem je třeba čekání zapnout znovu. Při chybě spojení se čekání znovu nespustí a VOICER zobrazí oznámení. Nepřetržité poslouchání zvyšuje spotřebu baterie. Na různých telefonech a během přehrávání může být rozpoznání nepřesné.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:42edb199291a64894b65d3f2eae4b9bae9c495e4b140941f82d8e8465af4ca8f -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:2e8848308507b78f32d3b463cb95cf87e0700518a0af70b96360e18d0a10b387 -->

## Rozhovor, Volby a Nastavení

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:e2da6c5c7844eeebd0e9670eceb39185ae59dff75a39f370b3b34725fe4437d0 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:b67df3fbb650922e25aed01426c529d76843ab9cc9c0d8f03fd59c37067b2d2c -->

V **Rozhovoru** klepni na **Místní ovládání Kodi** a ve **Volbách** vyber Kodi. Klepni na **Místní hlasový povel** nebo povel napiš a vyber **Provést napsaný povel**. Zkus „nastav hlasitost na 30“, „posuň o dvě minuty zpět“, „zapni zvuk“, „vlevo“, „stiskni OK“ nebo „otevři doplňky“. Fungují i základní povely jako „pauza“ a „co se přehrává“. Mluvené povely vyžadují místní rozpoznávání češtiny v Androidu. Psané povely a tlačítka fungují i bez něj. Kodi musí být dostupné v místní síti.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:0355436216477ce8acbafc77b54d3e41c5cf875dd65612ef72423b753428ebb2 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:a5834e0553eda63080c3632677f7121d646818ad8d7d8879b87b02aa11e0da18 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:5d3db5f454bc527fb981309b09e61180262a2cbf317f5cb8c9630e0bfbb5055e -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:41c0f0ab360fc179aff808f7da3766f18ffd42e98b44e62b818ffbef24247a86 -->

### Groq (klíč z console.groq.com)

V **Nastavení** vyber **Groq** a vlož klíč do pole **Klíč Groq API**, pak nastavení ulož. Pokud jsi ho předtím zadal do pole xAI, přesuň ho do pole Groq. Vyzkoušej nejdřív textový rozhovor: „Co se právě přehrává?“

Hlasový rozhovor Groq běží po jednotlivých větách: Whisper (`whisper-large-v3` nebo `whisper-large-v3-turbo`) přepíše zvuk a jazykový model zpracuje dotaz a nástroje Kodi. Odpověď čte český hlas Androidu; v telefonu musí být nainstalovaný. Ukázka tohoto hlasu nevolá Groq API a nepoužívá klíč. Zesílení VOICERu se na hlas Androidu nevztahuje, použij hlasitost telefonu. Čekání na „Hey Jarvis“ je místní; po oslovení běží rozhovor Groq až do ukončení nebo nastaveného návratu k čekání. Kvalitu rozpoznávání a chování při zamčení je nutné ověřit na zařízení.

Zvuk povelu, text rozhovoru a výsledky potřebné pro odpověď se odesílají Groq. Groq má samostatnou kvótu; nabídku a aktuální limity zjistíš ve svém účtu. [Přepis řeči](https://console.groq.com/docs/speech-to-text) · [Limity](https://console.groq.com/docs/rate-limits)

Pokud Groq vrátí limit 429 a uvede krátkou dobu čekání do 30 sekund, VOICER počká a jednou zopakuje stejný požadavek. Delší limit zobrazí a ponechá rozhovor otevřený. Pokud už Kodi mezitím provedlo povel a Groq pak nedokončí odpověď, VOICER upozorní na nutnost ověřit stav Kodi. Kvóty požadavků, tokenů a zvuku se mohou vyčerpat nezávisle.

<!-- /coderabbit-ai-generated:v1 -->

Pro úsporu Groq používá posledních pět výměn rozhovoru a přizpůsobí maximální délku odpovědi nastavení Přirozená, Stručná nebo Podrobná. Pokud bude odpověď useknutá, zvol Podrobná. Starší části rozhovoru už model nemusí znát. Gemini a Grok mají vlastní nastavení stručnosti.

<!-- /coderabbit-ai-generated:v1 -->

### Grok (xAI)

V **Nastavení** vyber **Grok (xAI)** a zadej klíč z projektu xAI s přístupem k hlasovému API. Výchozí `grok-voice-latest` podle dokumentace používá Grok Voice 3.0; stejnou verzi můžeš zvolit napevno. Můžeš také nastavit hlas (Eve, Ara, Leo, Rex nebo Sal), rychlost řeči a zapnout přemýšlení. Nastavení se použijí v dalším rozhovoru. Zkus nejprve napsat „Co se přehrává?“. Grok má přednastavenou nápovědu pro český přepis; podpora češtiny zůstává experimentální.

VOICER posílá klíč přímo xAI při navázání šifrovaného spojení. Při rozhovoru odesílá zvuk, text a výsledky potřebné pro odpověď. Chybu přístupu, fakturace nebo kvóty aplikace zobrazí zvlášť, pokud ji lze rozpoznat z odpovědi xAI. Hlasové API může být zpoplatněné. [Dokumentace Grok Voice](https://docs.grok.com/developers/model-capabilities/audio/voice-agent) · [Modely a ceny](https://docs.grok.com/developers/models)

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:89964a39da0da4fc1825f1e0c4e5042a2fce4d25758daa3643f1ac3c43e00d47 -->

### Pokračování od vybraného výsledku v PLAY.ER a TUBE.ER

| Doplněk | Co zkusit | Co doplněk potřebuje |
| --- | --- | --- |
| PLAY.ER 25.70.72 | „Najdi Matrix v PLAY.ER.“ Potom „Jaké jsou další filmy z téhle kolekce?“, „Najdi podobné tituly“ nebo „Pusť trailer.“ | Výsledek s ID filmu nebo seriálu. Kolekce je jen pro filmy. |
| PLAY.ER 25.70.72 + TMDb | „Ukaž oblíbené filmy na TMDb“ nebo „Přidej vybraný film do mého Watchlistu na TMDb“. | Přihlášení k TMDb uvnitř PLAY.ER. Trakt a místní WATCH-LATER jsou samostatné seznamy. |
| TUBE.ER 11.02.64 | „Ukaž mi místní playlisty.“ Potom „Přehraj první celý“ nebo „Pusť druhý náhodně“. | Podle výběru se přehraje místní playlist nebo playlist přímo ze serveru. |
| TUBE.ER 11.02.64 + TUBEHAUS | „Ulož tohle video na později“ nebo „Co mám v TUBE.ER na později?“. | TUBEHAUS a pro uložení konkrétní vybrané video. |

Potvrzení od Kodi znamená, že doplněk dostal požadavek. Úspěšný zápis ani skutečné přehrávání tím ještě nejsou potvrzené. Přidání do oblíbených v TUBE.ER, mazání a úpravy playlistů zůstávají v doplňku.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

VOICER má tři spodní záložky. **Rozhovor** zobrazuje stav připojení a při hlasovém rozhovoru pulzuje indikátor. **Volby** připraví příklad do textového pole; požadavek pošleš tlačítkem **Odeslat**. **Nastavení** obsahuje připojení, hlas a režim na pozadí.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:e7f43208f6262f17ce8ad84ea62170ad10ca38104cdde4ff59e9d9e139096dbd -->

### Rychlé spuštění hlasu

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:9c0d2638e5b99ef517107f9eae0d263417d88c618f8c93d0bdf09f7db1a46aa0 -->

- **Widget na ploše:** v nastavení VOICERu otevři **Rychlé spuštění → Přidat widget na plochu**. Pokud plocha přímé přidání nepodporuje, podrž prázdné místo na ploše, vyber widgety a najdi VOICER. Klepnutí na widget spustí hlas, pokud je připojení nastavené a mikrofon povolený.
- **Zkratky pod ikonou:** podrž na ploše ikonu VOICERu a vyber **Mluvit** nebo **Napsat**. Zkratky lze na podporované ploše připnout samostatně. Běžné otevření ikony mikrofon samo nespustí.
- **Dlaždice:** v rychlém nastavení Androidu klepni na tužku a přetáhni dlaždici **Mluvit s VOICERem** mezi používané. Na zamčeném telefonu nejprve požádá o odemčení.
- **Výchozí asistent:** v nastavení VOICERu zvol **Nastavit jako výchozího asistenta**. V nastavení Androidu otevři **Digitální asistent** a vyber VOICER, pokud ho telefon nabízí. Systémové gesto pak otevře rozhovor. Mikrofon spustíš klepnutím na **Začít hlasový rozhovor**.

<!-- /coderabbit-ai-generated:v1 -->

### Katalogy a aktuální vysílání

- „Najdi mi Matrix“ hledá současně v místní knihovně i katalogu PLAY.ER. Místní film lze přehrát přímo; výsledek z katalogu může otevřít nabídku zdrojů. Když jeden zdroj neodpoví, VOICER stále zobrazí výsledky z druhého.
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:b40c80163ecd351d674ce8ab1ac218be15e280613957a5c07ad5c64c27b38ce0 -->

- „Otevři tu druhou možnost z hledání Matrixu“ může navázat i po dalším hledání. VOICER si v rozhovoru pamatuje posledních pět nabídek ze společného hledání.
- „Doporuč mi nějaké sci-fi“ vybírá podle žánru v místní knihovně a v katalogu TMDB přes PLAY.ER. Pro „ještě jsem neviděl“ se dá filtrovat knihovna Kodi; výsledky z katalogu nemají automaticky ověřenou historii Traktu.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

- „Ukaž moje seznamy z Traktu“, „Co mám na Traktu rozkoukané?“ nebo „Jaké mám další epizody na Traktu?“ vyžaduje Trakt přihlášený v PLAY.ER. Rozkoukané položky a další epizody jsou samostatné nabídky. Historie ani seznamy nemusejí být úplné.
- „Ukaž CONTINUE v PLAY.ER“ čte místní historii seriálů. Výběr z této nabídky požádá doplněk o spuštění další epizody.
- „Zjisti, co právě hraje v Kodi, a najdi to v PLAY.ER“ používá aktuální PVR stanici a její program. Pro Samsung pojmenuj Samsung v dotazu a nastav adresu jeho mostu. Aplikace vyhledá kandidáty podle názvu pořadu a ponechá vysílání beze změny. U nejasného výsledku upřesni titul nebo epizodu.
- „Kdo tam hraje?“ čte obsazení aktuálního nebo vybraného titulu, pokud ho zdroj poskytl. „Kde ještě hraje?“ vyhledá osobu a filmografii přes PLAY.ER. Konkrétní dějové detaily VOICER může ověřit z dostupného popisu či webu, je-li povolený.

## Další příklady

<!-- /coderabbit-ai-generated:v1 -->

- „Dej hlasitost Kodi na čtyřicet procent.“ „Ztlum Kodi.“
- „Otevři doplňky.“ „Otevři TUBE.ER.“ „Stiskni zpět.“
- „Jaká je to epizoda?“ „Jaký film jsem přehrával naposled?“
- „Najdi mi Matrix.“ Pro místní seznam: „Najdi Matrix v PLAY.ER a přidej ho do WATCH-LATER.“
- „Co mi PLAY.ER doporučuje podle filmů z historie?“ „Otevři STARTER.“
- „Otevři editor klipů.“ „Otevři moje klipy.“ „Otevři BROADCAST.“

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:5fb86d4974eabdec70e4ea53128e910ebde325ef0576bcfb7477b70568d2555e -->

[Mapa funkcí PLAY.ER](PLAY-ER-STARTER.md) popisuje, které akce proběhnou přímo a kdy se otevře nabídka na TV.

[Yatse, Samsung a TV program](YATSE-TV.md): nastavení centra, přehrání hudby na telefonu a přepnutí stanice podle programu.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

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

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:4b9c67933b41f76e6c20324577690ec73911b4a25f8a4b7240f69362f0ed31d8 -->

Pro zachování stejného podpisu zkušebních aktualizací nastav před sestavením `VOICER_DEBUG_KEYSTORE="$WORKSPACE_ROOT/.voicer-private/debug.keystore"` na existující soukromý ladicí klíč. Klíč se nesmí nahrávat do repozitáře ani sdílet. Pokud proměnná není nastavena, Gradle použije svůj běžný místní ladicí klíč.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:498641598df5f0ca0ed23ea62eafcfeb026039ec12e3d0ef95bc6c8bc47c2045 -->

Osobní zkušební APK lze sestavit s `VOICER_PRIVATE_DEFAULTS` nastaveným na soukromý JSON soubor mimo repozitář. Soubor obsahuje řetězce `address`, `user`, `password` a `apiKey`. Výchozí údaje se použijí jen při chybějícím uloženém nastavení, takže pozdější změny uživatele mají přednost. Bez této proměnné se nic nepředvyplní.

**Osobní APK obsahuje údaje přímo ve svém obsahu.** Sdílej ho jen se zamýšleným příjemcem a nikdy ho nenahrávej do veřejného repozitáře. `VOICER_PRIVATE_DEFAULTS` se používá pouze pro ladicí sestavení.

Zkušební APK s místním ladicím podpisem je v `app/build/outputs/apk/debug/app-debug.apk`.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 --> Testy používají místní náhradu Kodi; skutečné spojení s Gemini, přehrání v Kodi a mikrofon je potřeba ověřit na telefonu. Formát Gemini Live vychází z [dokumentace WebSocket API](https://aistudio.google.com/docs/live-api/get-started-websocket).
