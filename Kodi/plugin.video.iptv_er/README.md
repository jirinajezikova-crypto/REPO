# | IPTV.ER | — SOUTH-FORK · 1.0.1

Samostatný video addon pro Kodi s datovým katalogem IPTV-ORG. Cílen na Kodi 22
PIERS a Arctic Fuse 3, bez úprav souborů skinu nebo ostatních addonů.
Python 3, pouze standardní knihovna a Kodi API. Není potřeba Docker, MariaDB,
externí daemon ani API klíč.

## Změny 1.0.1

- Samostatná neutrální kategorie 18+ v hlavním menu. Kanály označené IPTV-ORG
  jako NSFW jsou nadále ve standardních seznamech skryté, pokud je nezapneš
  v nastavení. Počet stanic závisí na aktuálních datech IPTV-ORG.
- Všechny položky katalogu předávají Kodi/Yatse lokální grafiku. Pokud ještě
  není ověřené logo v cache, zobrazí se automaticky vygenerovaná PNG karta
  s názvem stanice (nebo univerzální ikona). Žádný prázdný vzdálený odkaz.
  Na pozadí se postupně stahují loga právě procházených stanic. Podporovány
  jsou PNG, JPEG a WebP; SVG či chybné odpovědi nahrazuje karta. Pro CZ
  zkouší alternativní obrázek z XMLTV. Po stažení obnov seznam v Kodi/Yatse,
  případně znovu načti jeho lokální cache obrázků.
- Automatický CZ EPG ze dvou veřejných zdrojů, primárně EPGShare01,
  sekundárně FreeEPG. Import po vytvoření katalogu a následně každých
  šest hodin; ručně SPRÁVA KATALOGU → AKTUALIZOVAT TV PROGRAM.
  Párování normalizovaných ID, názvů a ověřených aliasů. Při nejednoznačnosti
  se program raději nepřiřadí. Vlastní XMLTV URL je i nadále volitelná a její
  přesně spárované programy mají přednost.
- CZ EPG se též ukládá do `cz-guide.xml` v profilu addonu pro PVR.
  Po aktualizaci EPG znovu exportuj M3U; jeho česká ID odpovídají XMLTV.
  V IPTV Simple Client nastav tento soubor jako místní XMLTV zdroj.
- Aktualizace stejného addon ID zachová existující SQLite, oblíbené a historii.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:3a217f94be246b1330006c9fdfdf70ac89c1260994664ff7843f0916e9db9b04 -->

## První spuštění s NOVA TV

Přibalené stanice NOVA TV jsou dostupné ihned i před stažením hlavního katalogu. Doplněk může z těchto stanic vytvořit PVR playlist. Při zapnuté automatické aktualizaci se hlavní katalog načte na pozadí, jakmile bude zdroj dostupný. Pro aktualizaci lze také použít správu katalogu.

## Instalace

<!-- /coderabbit-ai-generated:v1 -->

1. V Kodi: Nastavení → Systém → Doplňky → Neznámé zdroje (je-li třeba).
2. Doplňky → Instalovat ze souboru ZIP → vyber instalační ZIP.
3. Video doplňky → | IPTV.ER |. První spuštění stáhne API IPTV-ORG
   (přibližně 26 MB dat k 20. 12. 2026).
4. Při prvním načtení vyčkej; při výpadku Internetu lze synchronizaci zopakovat
   ve SPRÁVA KATALOGU. Další spuštění využívají lokální SQLite databázi.

## Funkce

- Katalog stanic seskupených podle ID a dostupných přiřazených HTTP(S) streamů.
  Streamy bez přiřazeného ID se záměrně neimportují (nelze spolehlivě spojit metadata).
- Řazení podle země, kategorie, jazyka, kvality a kombinované filtry, stránkování.
- Vyhledávání i bez diakritiky, včetně alternativních názvů.
- Oblíbené a historie požadavků na přehrávání; historie neznamená potvrzenou
  úspěšnost dekódování streamu.
- Kontextové menu stanice: výběr alternativy, kontrola HTTP dostupnosti, EPG
  a detaily. Upřednostňuje čerstvě ověřené dostupné zdroje a následně rozlišení.
- Volitelná kontrola až tří zdrojů před přehráním. Jde o předběžnou HTTP
  kontrolu, ne ověření všech HLS segmentů nebo automatický restart přehrávače
  po výpadku. Některé platné streamy mohou kontrolou neprojít.
- Volitelná kontrola na pozadí (5 zdrojů za 30 minut mimo přehrávání).
- Automatický refresh katalogu po 24 hodinách, pokud byl katalog již vytvořen.
  Neúspěšný import nepřepíše předchozí platná data, nedotýká se oblíbených.
- Vlastní logo, tmavé kontrastní karty kategorií, loga stanic z IPTV-ORG.
  Fanart je ve výchozím stavu vypnutý a lze jej zapnout v nastavení.
- Videa se přehrávají prostřednictvím Kodi VideoPlayer. Volitelný InputStream
  Adaptive používej jen pokud je nainstalovaný a stream jej potřebuje.
- Export M3U oblíbených i předvolených výběrů. Nic nepřepisuje v PVR nastavení.
- Kanály označené zdrojem jako NSFW jsou ve výchozím stavu skryté.

## Arctic Fuse 3

V konfiguraci widgetu vyber Video doplňky → | IPTV.ER | → příslušný seznam,
nebo použij vlastní cestu pluginu. Skin vybírá konkrétní typ zobrazení;
doporučen je seznam/landscape (loga stanic jsou různých poměrů stran).
Addon předává Kodi artwork, název, popis, žánry, kvalitu a kontextové menu,
neinstaluje vlastní skin override.

Widgetové cesty:
```text
plugin://plugin.video.iptv_er/?action=list&widget=1&mode=fav&limit=20
plugin://plugin.video.iptv_er/?action=list&widget=1&mode=recent&limit=20
plugin://plugin.video.iptv_er/?action=list&widget=1&country=CZ&limit=20
plugin://plugin.video.iptv_er/?action=list&widget=1&country=SK&limit=20
plugin://plugin.video.iptv_er/?action=list&widget=1&category=movies&limit=20
plugin://plugin.video.iptv_er/?action=list&widget=1&category=documentary&limit=20
plugin://plugin.video.iptv_er/?action=list&widget=1&category=music&limit=20
plugin://plugin.video.iptv_er/?action=list&widget=1&category=sports&limit=20
plugin://plugin.video.iptv_er/?action=list&widget=1&language=ces&min_height=720&limit=20
```
Widgety nevyvolávají první synchronizaci. Otevři nejprve addon.
Parametry lze kombinovat. `limit` je omezen na 1–100, v běžném seznamu
je počet položek nastavitelný. Při vypnutém fanartu si pozadí zvolí skin.

## TV program (EPG)

Český EPG je od 1.0.1 zapnutý automaticky. Pro další vlastní EPG:
Nastavení addonu → TV program → URL XMLTV. Musí jít o dostupný XMLTV
soubor (.xml či .xml.gz). Poté SPRÁVA KATALOGU → AKTUALIZOVAT TV PROGRAM.
Addon spáruje ID stanice, například `CT1.cz`, nebo feed ID `stanice@feed`
podle skutečných identifikátorů v API. XMLTV s odlišnými identifikátory je
nutno nejprve namapovat externě; data XMLTV se stahují automaticky a nejsou součástí tohoto ZIPu.
Bez kompatibilního XMLTV zůstane EPG prázdné, katalog funguje dál.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:691034bbbef316322c50dc48ea7429bc3624387b702c22f5c5683a8d4b7faec7 -->

## PVR IPTV Simple Client · loga v Chorusu a Yatse

1. Otevři IPTV.ER → PVR · LIVE TV → **OBNOVIT PVR PLAYLIST A EPG**. Po aktualizaci doplněk také sám převede starý automatický export, jakmile Kodi nepřehrává.
2. Pokud IPTV Simple ještě není nastavený, vyber **NASTAVIT IPTV SIMPLE CLIENT**. Při ručním nastavení použij místní playlist `special://userdata/DATA--IPTV/pvr.m3u8` a místní XMLTV `special://userdata/DATA--IPTV/pvr-epg.xml`. V nastavení log ponech loga z M3U povolená.
3. V Kodi povol ovládání přes HTTP v **Nastavení → Služby → Ovládání**. V Chorusu či Yatse načti znovu seznam TV kanálů. Pokud má některý kanál v Kodi ručně přiřazené staré logo, zkontroluj ho ve správci kanálů.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:b6d6d2cdda9cd0d4c5d355a81eaa7af0769ec510200a608a732a42421372a86e -->

Automatický export zapisuje lokální logo do M3U a XMLTV. Kodi 22 používá v seznamu
PVR jako náhled také obrázek právě běžícího pořadu, proto export používá logo
stanice i v položkách průvodce a předává ho v obrazovém formátu cesty Kodi
(`image://`). Chorus a další klienti ho načtou z webového rozhraní Kodi.
Pro chybějící loga se hned použijí karty stanic a obrázky se stáhnou na pozadí.
S povolenou automatickou aktualizací PVR se nové cesty zapíší do souborů.
Nové automatické nastavení IPTV Simple zapne **Reload when local files change**,
takže změny načte bez restartu klienta. U staršího nastavení můžeš tuto volbu
zapnout v IPTV Simple nebo znovu spustit nastavení z IPTV.ER. Widgety Arctic
Fuse 3 načtou nové logo při další obnově seznamu.

<!-- /coderabbit-ai-generated:v1 -->

Ruční export z nabídky **SPRÁVA KATALOGU** stále vytváří samostatné snímky
`favourites.m3u` a `catalogue.m3u`. Ty používají původní adresy log ze zdroje.
Kodi předává HTTP hlavičky streamů ve formátu `URL|headers`; streamy se
přehrávají přímo.

## Data a diagnostika — Linux Flatpak Kodi

```text
~/.var/app/tv.kodi.Kodi/data/userdata/DATA--IPTV/
  catalogue.sqlite3
  pvr.m3u8            (automatický PVR export)
  pvr-epg.xml         (automatický PVR export)
  favourites.m3u     (ruční export)
  catalogue.m3u      (ruční export)
  cz-guide.xml       (po CZ EPG synchronizaci)
  artwork/           (lokální loga a náhradní grafika)
```

Klasická instalace: `~/.kodi/userdata/DATA--IPTV/`. Nastavení vlastního doplňku
spravuje Kodi v `addon_data/plugin.video.iptv_er/`.


<!-- /coderabbit-ai-generated:v1 -->

Log Flatpak Kodi: `~/.var/app/tv.kodi.Kodi/data/temp/kodi.log`.
```sh
grep -F '[IPTV.ER]' ~/.var/app/tv.kodi.Kodi/data/temp/kodi.log
```
Před ručním kopírováním SQLite databáze ukonči Kodi (WAL soubor).
Seznamy se získávají z veřejného IPTV-ORG API; addon neposkytuje vlastní
vysílání, nepřekonává geo-blokace, DRM, přihlášení ani jiná omezení.
Používej streamy, ke kterým máš oprávnění. Dostupnost externích streamů
a log se může časem změnit.

## Ověření vydání

- Syntaxe Pythonu, XML manifest a konfigurace.
- Skutečný import všech 7 JSON datasetů IPTV-ORG (20. 12. 2026):
  10 518 identifikovaných kanálů, 16 664 záznamů streamů.
- 12 automatických testů: filtry, stránkování, normalizace, zachování dat
  při obnově, oblíbené, historie, výběr streamu, M3U, XMLTV a simulované Kodi
  trasy včetně přehrání a widgetů, český EPG, náhradní artwork a 18+ kategorii.
- Test živých XMLTV dat: 76 z 85 českých stanic, 9 035 pořadů; jde o snímek, nikoli garantované pokrytí všech stanic.
- Testy neproběhly v běžícím Kodi 22/AF3. Skutečné přehrání a vykreslení
  konkrétním skinem zůstává k ověření na cílovém zařízení.

Datový zdroj: https://github.com/iptv-org/api
Playlisty: https://github.com/iptv-org/iptv
