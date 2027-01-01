ZMRD|HAUS :: REDIRECTOR 1.0.0
SOUTH-FORK NETWORK | https://yt.south-fork.uk

INSTALACE:
1. Rozbal ZIP do trvale slozky.
2. Otevri chrome://extensions/ (Chromium take).
3. Zapni Rezim pro vyvojare a zvol Nacist rozbalene.
4. Vyber slozku ZMRD-HAUS-Chrome obsahujici manifest.json.
5. Vypni puvodni Tampermonkey redirector, aby se navzajem nerusily.
6. Pripni rozsireni k liste.

DNR prepisuje bezne navigace hlavniho ramce pred HTTP pozadavkem.
SPA navigaci resi webNavigation. Sledovaci parametry se cisti na cilove strance.
Studio, Music a vlozene prehravace v cizich strankach se nepresmerovavaji.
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
