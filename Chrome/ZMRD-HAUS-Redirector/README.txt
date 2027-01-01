ZMRD|HAUS :: REDIRECTOR 1.5.16
SOUTH-FORK NETWORK | https://yt.south-fork.uk

INSTALACE:
1. Rozbal ZIP do trvale slozky.
2. Otevri chrome://extensions/ (Chromium take).
3. Zapni Rezim pro vyvojare a zvol Nacist rozbalene.
4. Vyber slozku ZMRD-HAUS-Redirector obsahujici manifest.json.
5. Vypni puvodni Tampermonkey redirector, aby se navzajem nerusily.
6. Pripni rozsireni k liste.

DNR prepisuje bezne navigace hlavniho ramce pred HTTP pozadavkem.
SPA navigaci resi webNavigation. Sledovaci parametry se cisti na cilove strance.
Studio a vlozene prehravace v cizich strankach se nepresmerovavaji.
Bypass URL: ?yt=1 (nebo &yt=1). Bypass panelu plati do zavreni panelu/restartu.
Kontrola /api/p/health kazdou minutu a pri startu; fallback lze vypnout.
Pri vypadku mezi kontrolami muze prvni navigace selhat; sitove chyby se pokouseji o navrat.
Pokud health endpoint neni kompatibilni, vypni automaticky fallback v popupu.
Rozsireni neni publikovano v Chrome Web Store. Zivy test v Chrome nebyl proveden.

1.1.0: Automatická volba serveru podle dostupnosti:
yt.south-fork.uk, místní 192.168.200.100:58080, poté tube.haus.
YouTube Music se přesměruje do /feed/music. Podporované odkazy se
přesměrovávají při navigaci hlavní stránky. Požadavky na obrázky,
reklamy, přihlášení a rozhraní YouTube zůstávají beze změny.
ZIP rozbalte a složku s manifest.json načtěte přes chrome://extensions
(Režim pro vývojáře → Načíst rozbalené). Původní kopii vypněte.

1.2.0: V nabídce doplňku lze zapnout „Skrýt TikTok v Google Videích“.
Chrome si vyžádá přístup ke Google vyhledávání na google.com, google.cz
a google.sk. Filtr skryje rozpoznané samostatné výsledky s odkazem
na TikTok pouze v kartě Videa. Po změně volby obnov otevřené výsledky.

1.3.0: Běžné odkazy youtu.be, /live a /embed se při otevření samostatné
stránky přesměrují přímo pravidly prohlížeče. Čas, playlist a pozice
v playlistu zůstanou v odkazu zachované. Vnořená videa na jiných webech
se nemění.

1.3.2: Podpora starších sdílených odkazů /attribution_link a /v/.
Čas přehrávání ve tvaru #t=1m30s se u videa převede na parametr t.

1.4.0: Cíl po kliknutí lze nastavit na Kodi nebo Samsung TV.
- Kodi: povolte webový server v Kodi a zadejte jeho HTTP(S) adresu
  s portem. Doplněk posílá Player.Open s odkazem yt.south-fork.uk.
  Kodi potřebuje váš existující doplněk pro zpracování těchto URL.
- Samsung TV: zadejte adresu TIZEN-EPG, typicky port 58082. Aktualizujte
  server i aplikaci TV na balíček TIZEN.ER 1.0.342 a spusťte ji na
  spárované TV. Jednotlivé videoklipy se otevřou v TubeHaus Video,
  odkazy na skladby z music.youtube.com v TubeHaus Music.
- Vyberte cíl, klikněte na Uložit cíl a potvrďte přístup ke konkrétnímu
  zařízení. Pokud server vyžaduje HTTP Basic, zadejte uživatele a heslo;
  ty se uchovají jen do restartu Chrome. Pro přihlášení mimo důvěryhodnou
  síť použijte HTTPS. Potvrzení v prohlížeči potvrzuje přijetí příkazu,
  nikoli samotné přehrání. Při chybě je k dispozici odkaz na YouTube.
  Samostatné playlisty lze předat Kodi; režim Samsung načítá pouze
  jednotlivé skladby a klipy.

1.4.1: Adresy Kodi a Samsung TV se ukládají samostatně. Přepnutí
na prohlížeč je nesmaže. Přihlašovací údaje pro oba cíle zůstávají
oddělené a Chrome je při restartu zapomene.

1.4.2: Tlačítko „Ověřit spojení“ prověří adresu a případné přihlášení
příkazem JSONRPC.Ping. Nespouští přehrávání a nemění uložený cíl.

1.4.3: Při ověření cíle Samsung TV se kontroluje také stav TV na
TIZEN-EPG. Pokud odpovídá pouze server, spusť TIZEN.ER v televizi.

1.4.4: Tlačítka „Poslat do Kodi“ a „Poslat na Samsung“ odešlou
otevřené video nebo skladbu jednorázově, bez změny automatického cíle.
Pokud je z prohlížeče dostupná aktuální pozice videa, převezme ji
odeslaný odkaz nebo příkaz.

1.4.5: Pravým tlačítkem na odkaz YouTube nebo TubeHaus lze zvolit
„Poslat odkaz do Kodi“ nebo „Poslat odkaz na Samsung“. Fungují i běžné
odkazy přesměrovávané přes vyhledávání Google. Po úspěchu zůstane
stránka s výsledky otevřená; při chybě se zobrazí zpráva v novém panelu.

1.4.6: Pokud zavřeš panel automatického odeslání nebo z něj odejdeš,
příkaz, který ještě čeká na odeslání, se zruší.

1.4.7: Kodi a Samsung na různých adresách odesílají povely nezávisle.
Pomalá odpověď jednoho zařízení tak nezdrží povel pro druhé.

1.5.0: Nabídka má vzhled a symboly MUSIC CONNECT. V části CONNECT
vyber uložené zařízení a zapni „Automaticky po kliknutí na odkaz“.
Každý další podporovaný odkaz se odešle na vybraný cíl bez potvrzení.
Adresy se ukládají v části Nastavení zařízení. Uložení adresy nemění
výběr automatického cíle. Tlačítka „Poslat do Kodi“ a „Poslat na TV“
zůstávají dostupná i při vypnuté automatice.

1.5.1: Chrome předem ověřuje pravidla pro krátké odkazy a odkazy na
živé či vložené video. Pravidlo, které prohlížeč neumí zkompilovat, se
nenainstaluje. Takový odkaz zůstane zpracovatelný po navigaci.

1.5.2: Pokud Chrome zpřístupní přesnou cílovou adresu už při zahájení
navigace, automatické odeslání převezme odkaz před zobrazením YouTube.
Pokud adresa ještě není dostupná, použije se odeslání po načtení.

1.5.3: Automatický cíl umí převzít podporovaný odkaz z přesměrování
ve výsledcích Google na google.com, google.cz nebo google.sk. Běžné
odkazy na jiné weby ani vyhledávání se do zařízení neposílají.

1.5.4: Kontrola dostupnosti nepřepisuje pravidla Chrome, pokud se
aktivní server a stav přesměrování nezměnily.

1.5.5: Oprava načtení nabídky CONNECT. Ovládání nabídky má oddělený
rozsah názvů a test načítá všechny skripty stejně jako popup.html.

1.5.6: Kodi dostává položku doplňku TUBE.ER (plugin.video.tube_er).
Doplněk načte stream podle nastaveného účtu, takže Kodi už neotvírá
webovou stránku TubeHaus jako soubor. Odkaz na skladbu z YouTube Music
vybere zvuk, odkaz na klip vybere video a samostatný odkaz na playlist
spustí seznam. Pokud odkaz ukazuje na konkrétní video v seznamu,
odešle se vybrané video. Ověřit spojení kontroluje i povolení TUBE.ER.

1.5.7: Rozpoznaný náhled YouTube v Google Videích (odkaz s #sv=)
se otevře v TubeHaus nebo odešle na vybraný přehrávač bez potvrzovací
stránky. Pro běžné odkazy a jednoznačné náhledy ve výsledcích zapni
CONNECT → Ponechat výsledky Google při odeslání, povol přístup a jednou
obnov stránku výsledků. Zůstane stejná stránka i pozice ve výsledcích.
Při neznámém vzhledu karty může místní náhled Google zůstat otevřený.
V části Ovládání Kodi je hlasitost, ztlumení a časová osa.
Rozšíření čte stav Kodi pouze po rozbalení této části nabídky.

1.5.8: Filtr TikToku rozpozná i kartu Google Videa s parametrem
udm=vids. Samostatný výsledek TikToku skryje i tehdy, když jeho odkaz
není přímo v nadpisu. Výsledky kombinující více webů zůstanou vidět.
Po aktualizaci zkontroluj volbu „Skrýt TikTok v Google Videích“
a otevřené výsledky obnov klávesou F5.

1.5.9: Pokud odeslání videa z výsledků Google selže, zobrazí se
krátká zpráva přímo na stránce. Úspěšné odeslání stránku neruší.

1.5.10: Při rychlém výběru více výsledků Google nezmění pomalejší
načítání nastavení pořadí výběrů. Ještě neodeslané starší volby se zruší.

1.5.11: Filtr TikToku rozpoznává také samostatné karty Google Videa,
které neobsahují nadpis h3. Skupiny s jinými weby ponechává viditelné.
Po aktualizaci obnov stránku výsledků klávesou F5.

1.5.12: Po zapnutí nebo vypnutí filtru se nastavení použije také na
právě otevřenou stránku Google, pokud to Chrome dovolí. Ostatní otevřené
stránky Google obnov klávesou F5.

1.5.13: Po otevření nabídky se ovládání Kodi automaticky rozbalí,
pokud uložené Kodi přehrává. Po odeslání příkazu doplněk krátce počká
i na pomalejší start přehrávání. Ovládání lze ručně zavřít.

1.5.14: Pokud Kodi u streamu nevrátí údaje o položce nebo čase,
zůstane dostupná hlasitost. Přetáčení je dostupné jen při ověřené položce;
nedostupný čas nebo přetáčení se zobrazí v ovládání.

1.5.15: Ovládání Kodi obsahuje přehrání/pauzu a předchozí/další
položku. Příkazy se odešlou aktivnímu přehrávači Kodi; přechod mezi
položkami závisí na jeho aktuální frontě.

1.5.16: Filtr TikToku podporuje také sémantické karty article a listitem
a oblast main. Karty obsahující odkazy na jiný web zůstávají viditelné.
Rozpoznání závisí na konkrétní podobě výsledků Google.
