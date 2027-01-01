<!-- coderabbit-ai-generated:v1 -->

# Yatse a TIZEN.ER

## Připojení

1. Aktualizujte server v `TIZEN-EPG` a nainstalujte nově sestavený balíček aplikace `TIZEN.ER`. Obě verze patří k sobě: změna hlasitosti vyžaduje nové oprávnění pro zvuk v aplikaci TV.
2. Pokud server běží na jiné adrese než `192.168.200.100:58082`, upravte adresu v `TIZEN.ER/lan.js` před sestavením. IPTV.ER i PLAY.ER používají stejnou adresu.
3. V Yatse použijte typ hostitele **Kodi** a adresu serveru, ne televizoru. V dodaném Docker Compose je HTTP port **58082** a UDP port EventServeru **9977**. Pokud server běží přímo mimo Compose, EventServer ve výchozím nastavení poslouchá na **9777**. Pokud mapování UDP upravíte, nastavte `ES_ADVERTISED_PORT` na port dostupný telefonu.
4. Otevřete aplikaci na TV. Aplikace pošle žebříčky a oblíbené ČSFD na server. Pokud jste měnili stávajícího hostitele v Yatse, znovu načtěte knihovnu.

## Výběr a přehrávání

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:45d58a4aaed25bfbf7e9b6e68a1b0872dd4bf3ef6c9294aa1206d58e917d7cdc -->

- **Soubory** zachovávají jednotlivé zdroje Trakt, ČSFD a IPTV. Seriál otevřete jako složku a zvolíte řadu i díl. **Filmy** a **Seriály** zobrazují společnou knihovnu napříč zdroji.

Při souběžném načítání stejného seznamu Trakt může server při vyšší zátěži dočasně vrátit dříve uložený seznam, nejvýše jednu hodinu starý. Bez dostupné kopie oznámí probíhající načítání; seznam lze následně zkusit znovu. Vynucená aktualizace při obsazení čekacích míst vrátí chybu a starou kopii nepoužije.

<!-- /coderabbit-ai-generated:v1 -->
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:3f3b565706a17581b76bd4205a6b546fba3d0c6c620bb5d796af3445b9b3d55f -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:102c1b4e8ad969199a0de429b95926c7e0f2db6f4c59efef365c879d67dd7cb9 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:53745d749163c2c3e115f9959e1d6e1c56d5922db569eba3b48609e21429ca9a -->

- Data o řadách a dílech dodává Trakt. U titulů ČSFD je potřeba najít odpovídající záznam v Traktu. Pokud jej server nenajde, seznam dílů může zůstat prázdný. Již známé díly se ukládají do serverové složky `DATA`. Při neúplné odpovědi Traktu server přednostně použije uložený seznam a později se pokusí o aktualizaci znovu; bez uložených dat zobrazí použitelné díly. Při dalším načtení server znovu zkusí české překlady, které nedostal kvůli dočasné chybě; prázdné překlady také po čase znovu ověří.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:5bdd7272b707159960f94f6fda01000d49a4bc2fb05e5efd8f77c72785edbfd1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:70936d68d8cae543e592b6706742f941e896c2693bc4d8f1c814988e663201bb -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:ba4e416c4193a798284ba293d8d40cd79d5512959f016ad4ca2e0fe8df6f01b4 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:6f9aa5f4e69dbee076a75bc3e2a29df51aed4ded37f165e74a454e99844402e3 -->

- V aplikaci **PLAY.ER → Nastavení** najdete volbu **Yatse: Zobrazit výsledky hledání / Spustit první shodu**. Výchozí režim otevře výsledky. Automatické spuštění vyžaduje odpovídající název a u epizody také řadu a číslo dílu; bez bezpečné shody zůstane hledání otevřené. V režimu automatického spuštění lze během hledání použít Pauza, Přehrát a Stop; příkazy platí pro vybraný titul. Tlačítko Zpět po procházení výsledků z Yatse nebo po zavření výběru epizody z Moviebase vrátí původní seznam a výběr v PLAY.ER.
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:0901102d127b9cd1143debe6451b961055c0a5b2ac576bcab2ddf6a4560affcf -->

- Tlačítka přetáčení na TV a povely Yatse `fastforward` a `rewind` lze zadat už během automatického hledání; provedou se po načtení správného titulu. Při navazování z Traktu se přidají k uložené pozici. Pro povely Yatse aktualizujte také server. Posuvník Yatse je dostupný po zjištění délky videa.
- Od verze 1.0.351 PLAY.ER při tichém výpadku požadavku s přihlášením k Přehraj.to zkusí načtení bez přihlášení i tehdy, když TV neohlásí vypršení požadavku. Oba pokusy mají společný časový limit. Stop a novější výběr čekající pokus zruší.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:603c1076f76c42557e18d9d0d5884436332c7a1784b331b0c3937dce036f6962 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:05ce1ae92f1ac1fc9a862d00f943e1a793443e9ab278acdcd64be4d567f61553 -->

- Sdílené odkazy Moviebase na filmy a seriály server rozpozná podle TMDB ID, pokud je Yatse předá hostiteli jako položku `Player.Open`. U odkazu na epizodu vyhledá danou řadu a díl. U celého seriálu nebo samotné řady nabídne na TV výběr dílu, případně hledání celého seriálu. V automatickém režimu se při sdílení Moviebase spustí jen přesně odpovídající film či díl, v režimu hledání zůstane výběr na uživateli. Server použije dostupný uložený plakát nebo náhled Moviebase. Výběr dílu platí také pro sdílené odkazy Trakt a TMDB. Při výpadku Traktu server zkusí ověřit údaje na veřejné stránce Moviebase; název pak může být v původním jazyce. Předání z konkrétní verze Moviebase přes Yatse je nutné ověřit na telefonu; spojení obou aplikací jsme zatím nemohli vyzkoušet.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:972e9ea2bc5304f2fcc8b3d564ad8cd27d17fa261ca1ba9c998d6d2ca6117a53 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:f3ddfb81abff6aea82520a388d6ba332361c40d9c6ee6a9f0c961a6f10bd703d -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:2537b68f43169e6d73f5fb457c68883d1a417328d8dc07aed7d7a0c2734a3a4e -->

- U rozkoukaného titulu lze navázat na pozici uloženou v Traktu. Aplikace ji použije jen u odpovídajícího výsledku hledání. Pokud se automaticky vybraná verze nespustí v časovém limitu, aplikace může zkusit další přesnou shodu a uloženou pozici zachová i pro následný ruční pokus.
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:7e93616e1c6d121cbbeb82ae01fae0d0b5dc37531061747fc89e01779c0bf6cb -->

- Od verze 1.0.308 PLAY.ER po rychlých povelech k posunu počká na dokončení předchozího posunu a použije nejnovější požadovanou polohu. Stop čekající posun zruší.
- Od verze 1.0.309 PLAY.ER po potvrzeném posunu krátce podrží novou polohu, pokud přehrávač Samsung stále hlásí starý čas. Časová osa na TV i v Yatse pak pokračuje podle aktuálního času přehrávače.
- Od verze 1.0.312 je Stop z Yatse vázaný na ohlášené přehrávání, pokud má identifikátor relace. Opožděný povel z dřívějšího filmu proto nezastaví nový titul ani IPTV. Stop na běžném a webovém ovladači dál působí na aktuální obrazovce.
- Od verze 1.0.314 platí Stop z Yatse i při ladění IPTV nebo obnově stejného streamu. Opožděný povel pro ohlášenou stanici nezastaví nově naladěnou stanici. Pokud TV ještě zpracovává výběr z Yatse, lze čekající přepnutí dál zrušit.
- Od verze 1.0.317 zkusí PLAY.ER při nepřerušeném načítání bez pokroku po 20 sekundách záložní přehrávač se stejným videem. Zachová název a relaci v Yatse a naváže na poslední polohu nebo dosud neprovedený posun. Pokud uživatel film pozastaví, pokus o obnovu počká na pokračování.
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:b38287d3afa17cbffeb3a4f21b0db4feeca23e533e6b049a4a2cb2dcde1d798e -->

- Od verze 1.0.318 se po 20 sekundách bez pokroku pokusí obnovit i už spuštěný záložní přehrávač. Načte stejný stream jednou a naváže na poslední pozici. Pokud se přehrávání znovu zasekne, PLAY.ER ho ukončí, zobrazí hlášku a u přihlášeného Traktu ohlásí skutečně dosaženou pozici.
- Pokud se PLAY.ER při předání z Yatse otevře skrytý, čerstvý výběr počká na zobrazení obrazovky. Po 30 sekundách čekání vyprší; novější výběr nebo Stop jej zruší.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:dff680ee0c8114d669fc87e1718d07ba892e55763f24377310d68155412026bb -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:0f7400aca2dbbaeda7383046883ec39380f1f879e4bed74c1e16c26182039b1a -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:76d23c2ae54d70acd1fb1467893f404192d2a3ea4a6cebc21c9e08de00870737 -->

- Plakát a pozadí se zobrazí podle dostupných obrázků. Při dočasném výpadku Traktu server ponechá uložené obrázky a při dalším načtení zkusí chybějící obrázky znovu. Stopy lze přepínat, pokud je Samsung AVPlay pro daný soubor a stav přehrávače zpřístupní. Vlastní zobrazení titulků podporuje textové stopy. Pokud při zapnutí titulků není zvolená žádná stopa, PLAY.ER použije první dostupnou. Vypnutí a opětovné zapnutí zachová předchozí výběr.
- Od verze 1.0.307 nabídka na TV i v Yatse ponechá dostupné zvukové a titulkové stopy i tehdy, když AVPlay dočasně nehlásí právě vybranou stopu.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:5f14ae2c4b20ca2d1f539224bf46f3b6a87104d4dd21be1ef0d0772f99e7c813 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:81e960ee9c22ccf072f8433efdb85157fb25ef801691402bdf315548188913fe -->

- U ovládání hlasitosti a ztlumení se používá systémový zvuk televizoru, takže funguje z IPTV.ER i PLAY.ER.
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:69e2c8f8ed8305809a97309fd2d487f5ae11b35ab8799953fd2328307bbfd931 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:5233757e211651a48d0655fdbf16f49e3f80d2c86aa110a4c78cebc3d2c2bdc0 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:58f99b8b11db9c836543865c32b62a6c26ae68db737800c976ec64681417d8b3 -->

- Scrobbling IPTV je ve výchozím stavu vypnutý. Zapnete jej v **IPTV.ER → zelené tlačítko → Trakt.tv scrobbling v IPTV**. Dříve uložená volba se zachová. Při vypnutí se aplikace pokusí pozastavit již zahájené sledování v Traktu; může tam zůstat rozkoukaná pozice. Scrobbling PLAY.ER funguje samostatně po přihlášení k Traktu. Doba načítání a čekání na obnovení streamu se nezapočítává do sledování potřebného pro zahájení scrobblingu.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:3f0aa0bfe63ef170a728a4dba8dac265e556cb34f5d1cee80f7d08428b47b11a -->

- V katalogu PLAY.ER vyberte film nebo seriál a modrým tlačítkem jej přidejte do Trakt Watchlistu. Ve Watchlistu se položka odebírá žlutým tlačítkem. Mimo výběr titulu modré tlačítko otevírá katalog. Pokud titul nemá známé Trakt ID, aplikace odmítne nalezený výsledek s jiným typem nebo rokem vzdáleným o více než jeden rok; může být proto nutné titul přidat přímo v Traktu.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:b5178081c7f55675c8907447f15b9827a18368728ff68851bc1e1d1802ef95d6 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:d1df71cf726565a3883f71adbe625e504214714b0c2c2b6695ec7f4830b7a35e -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:c96b3bd72326b5bc2cee961393f73564c3538c808e14eef019a4121cc156beba -->

## Stav přehrávání v Yatse

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:2d3196fbe6fdd992f68e131f5a16300bf5f20134c8a5ea641f1e1fb300db6984 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:0f73dc0bb8757383cd82ef67981afcd8feb3305c5b31d3c388d41e9018133291 -->

Fronta zachovává původní pořadí včetně opakování. U rozsáhlé fronty server uchová názvy, které už znal při spuštění seznamu nebo získal při předchozím načtení části fronty. Při zobrazení fronty kvůli nim znovu nekontaktuje TubeHaus. Položky, které ještě nezná, zobrazí podle pozice. Filmy a epizody přidané z knihovny si zachovávají dostupný název, typ, popis i grafiku. <!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:eb59b53b0e08b1b4254fa5fe97ce62f393144b19b134d19e135c852adcdb0e44 -->

U položek ze Souborů server použije informace obsažené v jejich adrese; chybějící číslo řady nedoplňuje. Pokud má položka číslo dílu bez platné řady, při spuštění TV nabídne výběr epizody místo předpokladu řady 00.

<!-- /coderabbit-ai-generated:v1 --> To upravuje zobrazení fronty; přehrání celé smíšené fronty PLAY.ER a TubeHaus zatím není podporováno.

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:504bf3727d9e8c743e32a2cc4ba92ed262192e243306a859bc38021d7e50e563 -->

U jednotlivě spuštěného videa v PLAY.ER se při prázdné video frontě zobrazí právě přehrávaný titul. Popis, žánr, hodnocení a obrázky se zobrazí, pokud je TV pro titul zná.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:601a752e5a6b47ac0d1a9f2f7470fb1369b8eba7c8ccf00c8f6968600ccbe14f -->

Od verze 1.0.348 může Yatse získat délku právě načítané skladby či klipu z TubeHaus, pokud ji TV zná. Čas zůstává při načítání na nule a posun je dostupný až po zahájení přehrávání. Pokud TV délku ještě nezná, server nepřebírá délku předchozí skladby či klipu.

Od verze 1.0.352 server v jedné dávce dotazů na čtení používá stejný stav fronty. Počet a položky tak souhlasí, i když frontu mezitím upraví jiný ovladač nebo se doplní názvy položek z TubeHaus. Další dávka už dostane nový stav.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:26a64ab26b89d8b08b064b9fb9665dfe2f190b39ff1ef01b292d0bb56027d0d0 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:272f4906135693716caa4927c22a6e5d6def4805e45a4c90e00b081ff03b2f3d -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:c1bd10d9f35715d0d3418d37f8b6bbc1cdae41e49853d5c2daa360895836e50f -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:ae05828227a1e188c5855b0738b33c4b4c36e297824feb77b1a496a4fcff94f0 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:3211d6edabed499dc8d829582ae9b49f494c120f41a50e24e707bb0d96248fd4 -->

Po obnovení sítě se TV hned pokusí obnovit příjem příkazů Yatse a odešle svůj aktuální stav. Pokračuje od posledního zpracovaného příkazu. Pokud se odeslání stavu zasekne, TV po několika sekundách zkusí odeslat nejnovější stav znovu. Opakovaný povel ze stejné relace už TV neprovede podruhé; po restartu serveru přijme povely z nové relace.

Od verze 1.0.354 TV odmítne nesprávně seřazenou dávku příkazů a zopakuje dotaz od posledního potvrzeného příkazu. Tím se neprovedený Stop neztratí při chybné odpovědi.

<!-- /coderabbit-ai-generated:v1 -->

Od verze 1.0.302 aplikace obnoví spojení i po delší pauze časovačů, pokud TV po probuzení neoznámí návrat aplikace ani sítě. Na TV to ověříte tak, že necháte TIZEN.ER otevřenou, vypnete TV do pohotovostního režimu a po opětovném zapnutí zkontrolujete stav na `/remote` a reakci na první povel z Yatse.

<!-- /coderabbit-ai-generated:v1 -->

Od verze 1.0.276 skrytá nebo opouštěná obrazovka přestane přijímat příkazy i odesílat stav. Po návratu ihned odešle aktuální stav a pokračuje ve stejné relaci. Náhled TIZEN.ER v běžném prohlížeči ve výchozím nastavení stav neposílá a příkazy Yatse nepřebírá. Pro test s odděleným serverem lze v souboru `TIZEN.ER/lan.js` nastavit `LAN_YATSE_PREVIEW = true`. Pokud máte otevřený náhled starší verze, zavřete ho nebo načtěte novou verzi.

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:fe302b311a9350236d4feb1d9b5350ae4d04b50d5bb5afd5ff3b71d79fca8c84 -->

Při potížích s posuvníkem nebo stavem přehrávání obsahuje `/health` položka `tvBridge` stáří posledního hlášení TV (`stateAgeSeconds`), časový limit (`stateTimeoutSeconds`) a posledních nejvýše 24 hlášení (`recentReports`). `connected` vyjadřuje čerstvost hlášení TV, nikoliv připojení aplikace Yatse. `sessionChanged` upozorňuje na změnu relace, `accepted` na přijetí hlášení a `durationKnown` na známou délku. Výpis neobsahuje názvy médií ani identifikátory zařízení.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:8de28f6629bff68422f75f34c280b44839a0ed0c1a340b18ab1a8ecce0e48472 -->

Pokud se TV znovu ohlásí po uplynutí limitu, `lastStateGap` ukáže délku mezery mezi přijatými hlášeními a počet sekund od obnovení. Poslední taková mezera zůstane viditelná do další mezery nebo restartu serveru, i když je `connected` opět `true`.

### Co zaznamenat při odpojení

1. Poznamenejte si přibližný čas výpadku a co běželo na TV: IPTV.ER, PLAY.ER, hudba nebo videoklip v TubeHaus. Zkontrolujte, zda TV přehrávala dál a zda Yatse označilo celý server za odpojený, nebo jen skrylo posuvník.
2. Na telefonu s Yatse otevřete `/health` na stejné adrese a portu, které má Yatse nastavené pro server (například `http://192.168.200.100:58082/health`). Stačí uložit část `tvBridge`. Pokud se stránka nenačte, poznamenejte si, zda byla nedostupná i po návratu Yatse.
3. Vyhodnoťte stav podle okamžiku výpadku:

   - `connected: false` se stářím hlášení nad limitem znamená, že server stále odpovídá telefonu, ale stav TV už vypršel.
   - `lastStateGap.durationSeconds` udává délku poslední mezery. Jestli `endedAgeSeconds` odpovídá době od výpadku, zachytil server chybějící hlášení i přesto, že je TV už znovu připojená.
   - Pokud server odpovídá a TV se během výpadku pravidelně hlásí, výpis nepotvrzuje ztrátu spojení TV se serverem. Pro další rozlišení pomůže, zda zmizel jen posuvník nebo Yatse označilo celý server za odpojený. Krátká mezera pod limitem se v `lastStateGap` neukládá.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:c45ca5a51a147791e48012c73fca44b08b72410d15dbf88d55197d00c827332a -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:682088d69eed75b531cc815edaad191d61b0c67074d1473a08220368a2a1321a -->

Pokud si všimnete výpadku pozdě, `lastStateGap` je pořád použitelný do další mezery nebo restartu serveru. Starší záznam s odlišným časem nepřiřazujte novému výpadku. `serverUptimeSeconds` ukazuje, jak dlouho běží aktuální proces EPG. Pokud je nižší než čas od začátku výpadku, proces mezitím nastartoval a předchozí historie už ve výpisu není.

### Záznam opakovaných výpadků

Na počítači ve stejné síti spusťte z rozbaleného balíčku (adresu upravte podle nastavení Yatse):

```sh
python3 TIZEN-EPG/watch_yatse.py http://192.168.200.100:58082 > yatse-health.jsonl
```

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:13fdfb1c8f9bda213ebb94c2742e7d8b51819ffa691e47871a6e8e983374c8e8 -->

Záznam končí po 300 vzorcích (přibližně deset minut při rychlé odpovědi), případně klávesami Ctrl+C. Obsahuje čas v UTC, dostupnost serveru a údaje o hlášení TV, bez názvů přehrávaných položek nebo identifikátorů zařízení. Poznamenejte si, kdy výpadek nastal a co běželo na TV. Záznam měří dostupnost z počítače; případný výpadek omezený na telefon bude potřeba ověřit přímo v Yatse.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:14281ccd83fd287192b9dc9612654402b4360ff4aa51cd7975c264e6d1ea10cd -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:97471390a4e74ebfabf428bf0e06375da3706c289377840add3d8b4524e893f8 -->

Každý řádek obsahuje také `jsonRpc`: samostatně měří odpověď na stejný typ dotazu na aktivní přehrávače, jaký používá rozhraní Kodi. Pokud je stav `ok`, server odpověděl a `activePlayerCount: 0` znamená, že v daný okamžik nehlásil žádný aktivní přehrávač. Pokud je `/health` dostupný, ale tento dotaz selže, záznam umožní rozlišit chybu rozhraní od nedostupnosti celého serveru.

Pokud je aktivní přehrávač, `jsonRpc.timeline` zaznamená také polohu a délku v sekundách a údaj `canSeek`. Hodnoty pocházejí ze stejné dávky odpovědí jako počet přehrávačů. U živého IPTV je `canSeek: false` očekávané. U filmu či klipu pomůže porovnat, zda ve chvíli mizení posuvníku server stále hlásil známou délku a možnost posunu.

<!-- /coderabbit-ai-generated:v1 -->

`tvBridge.lastAcceptedReport` přidává režim TV a informaci o posledním přijatém stavu přehrávání do záznamu. Při `connected: false` jde o poslední známý stav před výpadkem, nikoli o potvrzení, že TV stále přehrává. Odmítnutá opožděná hlášení tuto položku nepřepíšou.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:dfe5739952d14581157528ae81c875717618c263bf78a9dcf3eb6e81eeef0cd7 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:1ca486f1aed056a011f0fbe1c63f4b694627d1d2315825c62b8481836d0c178c -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:1385b7296efe17245a2997b2425df819fb407eb8ef39e0be37bc8167509490b5 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:b9742b08bdbc64d8178ce2b8287151471429bb9bc44fddfd5746abc451819392 -->

Aplikace posílá stav průběžně ze všech tří obrazovek. Server odmítá opožděné zprávy z téže relace i z předchozí relace, kterou již nahradila novější. Pokud TV 20 sekund nic neohlásí, server přestane zobrazovat poslední přehrávanou položku. Po návratu aplikace se přehrávání znovu zobrazí podle čerstvého stavu. Detail přehrávané položky a obal přehrávače používají stejný výběr grafiky. Po přepnutí mezi hudbou a videem se opožděný dotaz na předchozí přehrávač nespojí s novou položkou. Při startu server drží povely od prvního dotazu TV na příkazy nebo od prvního hlášení stavu, podle toho, co dorazí dřív. Pokud se odpověď ztratí, TV při opakování dotazu dostane i mezitím odeslané povely, které ještě nevypršely.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:06c4722fcb7229bdecfeb40392786f4e12df848928a2a209e080289bcb91bc0f -->

Od verze 1.0.313 server při ladění nebo obnově IPTV streamu nabízí Yatse název a logo vybrané stanice. Čas a název pořadu ohlásí až po spuštění streamu. Webový ovladač mezitím ukazuje „Připojuji“ a název stanice.

Od verze 1.0.350 použije IPTV.ER při obnově aktuální adresu stanice, pokud se mezitím načetl nový seznam ze stejného zdroje a ID stanice je v obou seznamech jednoznačné. Obnova zachová stejnou relaci pro Yatse i Stop. Samotná aktualizace playlistu přehrávání nepřeruší.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:b99f20ef0141472597d45421495f334c36a64cabf1d5d1d43fb49f4dc7eec479 -->

Když se hlášení stavu nezdaří, TV zkusí odeslat čerstvý stav znovu. Při delším výpadku pokusy zpomalí a po obnově spojení odešle aktuální stav hned. Server omezuje počet současně čekajících dotazů TV na příkazy. Pokud jsou všechna místa obsazená, odpoví dalšímu čekajícímu dotazu HTTP 503; aplikace ho automaticky opakuje od posledního potvrzeného příkazu. Příkazy mají na serveru omezenou platnost 15 sekund.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:0342ebabe2648245943379a078a5ad06eda68ffeb315772f66607d3975d7cad2 -->

## Webový ovladač

Na adrese serveru TIZEN-EPG otevřete v domácí síti cestu `/remote`. Ovladač ukazuje aktivní sekci TV, přípravu položky nebo probíhající přehrávání. <!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:ff027562e01150ceac0efaabc7440c3ea9e931e3c01540e2cc383591d499b80a -->

Pokud server neobdržel čerstvý stav TV, ovladač čeká a nabídne otevření TIZEN.ER na televizi. Při chybě spojení se serverem zobrazí chybu načtení stavu.

<!-- /coderabbit-ai-generated:v1 --> <!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:18024c30f1ea67d34e0e1a1592c17347d982b1a7dc23380f5e19b09e0de841bf -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:09dd814fc563e6155ab3b7f49c7a1d4830a9a44cac579ef661a8478272ea755b -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:503c33f4641524130bf4fc048daa567081ef0a5c3712d863362ea9c1f7648dc4 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:27536289fe5b50817303862112e6a5100026d0bfcbd58866abb8df9ada1375a5 -->

Samostatné tlačítko **0** nahoře pod stavem TV otevře TubeHaus přímo z PLAY.ER nebo IPTV.ER, i když je otevřené hledání nebo program. Pokud už jste v TubeHaus, vrátí vás do části, ze které jste přišli. **STOP** ukončí přehrávání a **PLAY** ho spustí nebo obnoví. Tlačítka **VOL −**, **MUTE** a **VOL +** ovládají systémový zvuk TV. Stav hlasitosti se aktualizuje podle hlášení TV; při výpadku spojení se příkazy čekající za neúspěšným povelem zahodí.

Webový ovladač odesílá stisky tlačítek a textové hledání v pořadí, v jakém jste je zadali. Pokud se některý povel nepotvrdí nebo čekání trvá příliš dlouho, čekající stisky se zahodí. Sdílený odkaz se může načítat souběžně, takže mezitím dál funguje například Stop.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 --> Text se hledá v otevřené sekci; vložené odkazy používají stávající sdílení.

## Místní ověření

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

Z kořene repozitáře:

```sh
PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=TIZEN-EPG python3 -m unittest discover -s TIZEN-EPG/tests -v
node --test TIZEN.ER/tests/yatse.test.js
```

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:48f23044f861c58ba7f542b8b17651b20966fec2d28c7d662023d9615d39de8c -->

Na skutečné TV ověřte Volume +/− a Mute z obou obrazovek, poté v Yatse vyberte známou epizodu z druhé řady. Ověřte shodný díl, plakát, pozadí, dostupné stopy a chování po přepnutí režimu automatického spuštění.

## TV program v Yatse

Varianty SD a HD sdílejí program, pokud playlist neposkytne vlastní program pro konkrétní variantu. Volba právě běžícího pořadu naladí stanici v té variantě, ze které jste pořad vybrali. Přehrání dřívějších ani budoucích pořadů IPTV.ER nenabízí.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:8d72620b787b6936ddfd50d445aa6db9d03b445d5de3c064755a7ae249a1231d -->

Po aktualizaci z verze 1.0.39 nebo starší jednou obnovte TV program v Yatse. Nová ID pořadů se při přeskupení playlistu ani po odstranění starých pořadů z programu nemění.

### Obnova seznamu stanic

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:7f3c4d63a8ecd3cc068449c85fefe164543426eea08d7b069b70fbeeebf5fc74 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:4ca043f13d38ac2de9f86a115c7ff8388768e19bf0e76bce5d6afd42f12c5927 -->

Při výpadku zdroje playlistu server dál používá poslední uložený seznam. Po obnově všech zdrojů se seznam aktualizuje. Na nové instalaci lze při prvním spuštění použít i částečný seznam.

Od verze 1.0.305 si IPTV.ER při kontrole uloženého LAN playlistu ověří, zda se seznam změnil. Pokud má server stejný obsah, TV ho znovu nestahuje ani nepřekresluje stabilní seznam. Pro tuto úsporu aktualizujte aplikaci i TIZEN-EPG; při kombinaci se starší verzí se playlist nadále stáhne běžným způsobem.

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:8000378c56906bf73d10b82271ff8beb4de26115ce08ba4ad46ff4a3fa5bf7b3 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:c238050f20d22adad9fdead0a4c7eb6226eca155818833ac4b6f433fff417cc8 -->

Ruční požadavek na serveru (`GET /refresh`) vrací HTTP 202. Hodnota `started: true` znamená, že server spustil novou obnovu. Pokud už obnova běží nebo od posledního ručního spuštění neuplynulo 30 sekund, vrátí `started: false` a další úlohu nezařadí. Během obnovy Yatse používá poslední zveřejněný seznam a program.

Pokud selže ukládání nebo jiné zpracování českého programu, server přesto zkusí slovenský program, a naopak. Nezdařená část je v `/health` označená jako neúspěšná a uvede důvod chyby. Server další obnovu zkusí znovu.

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:d454651126ed163f7d1c36be1973ac095b0d39df76f27a79d44ea533241c6715 -->

Pokud se TV program nebo seznam stanic bez programu nezměnil, server příslušný soubor nepřepíše. Čas poslední kontroly sledujte přes `updated` a úspěch přes `epg_ok` v části `cz` nebo `sk` na `/health`. Čas změny souboru označuje poslední změnu jeho obsahu.

Od verze 1.0.306 si IPTV.ER při další kontrole může ponechat český nebo slovenský LAN program, který už má v paměti. Pokud se obsah nezměnil, server znovu neposílá data a TV je nemusí zpracovat. Při změně zdroje, po restartu aplikace nebo se starším serverem zůstává běžné načtení programu.

Server při importu i obnově uloženého programu vynechává pořady, které končí před začátkem nebo ve stejný čas. Pokud zdroj obsahuje jen neplatné pořady, uložený program jimi nepřepíše.

Pokud při obnově jeden ze zdrojů programu selže, server může k nově načteným pořadům připojit přesně navazující uložené pořady stejné stanice. Uložený program může být neaktuální; po úspěšné obnově všech zdrojů se znovu použijí čerstvá data.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:73ea9dccc24d7bb52e3201df25ec81f7175d60f8e855553e50cbf38ab3ce5c34 -->

Při prvním spuštění naváže server na stávající ID stanic. Další změny pořadí playlistu mění jen zobrazená čísla stanic, nikoli jejich ID v Yatse. Soubor `DATA/pvr-channel-ids.json` ponechte při aktualizaci i v zálohách. Odstraněná stanice si ponechá rezervované ID, aby stará položka v Yatse nespustila jinou stanici.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:f35e71301ff8cb36e33828707c47f4e9ffa19aad65da3f72e20d20ef26b689e0 -->

### Návrat z PLAY.ER k živé TV

Pokud jste do PLAY.ER přepnuli při sledování živé TV, IPTV.ER po návratu obnoví stejnou stanici. Od verze 1.0.304 na ni podle potřeby počká, než se načte zvolený playlist. Pokud v seznamu už není, zůstane nabídka stanic. Stisk tlačítka při čekání nebo jiná volba z Yatse čekání zruší.

## NOVA TV v Yatse

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:a1f985279414d7d3c5ec83e3a53303890169c39cd109e09ab5e939175030f25f -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:d2209b625d051e4ba07e1f39a0e1a0e969ae379e3d6ac572d9f7cac4d1aa5d15 -->

V IPTV.ER otevřete zeleným tlačítkem nastavení playlistů a zapněte **NOVA TV seznam**. V Yatse pak obnovte TV stanice a zdroje. Stanice najdete v TV seznamu, v **Soubory → IPTV : TV Stanice** mezi ostatními a také v **Soubory → IPTV : NOVA TV**. Přepínač platí pro všechny tyto nabídky; po jeho vypnutí znovu obnovte TV stanice a zdroje. TV musí alespoň jednou odeslat nastavení serveru.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:71063d7b9cb5786ac69d8adaf6fd2482ee31f9b8064f970a3fa57f7064bdc6f7 -->

Playlist NOVA TV je součástí aplikace i odpovídajícího serverového ZIPu. Po zapnutí jsou jeho stanice v IPTV.ER mezi ostatními ve skupině **Vše** a v příslušných kategoriích. Skupina **NOVA TV** zobrazí pouze tyto stanice. Stejnojmenné stanice z různých playlistů zůstávají samostatné; položky z tohoto playlistu mají označení NOVA TV.

TIZEN-EPG při obnově českého programu vyhledá pořady i pro stanice dostupné jen v NOVA TV, pokud je zdroj XMLTV obsahuje. Program načítá i při vypnutém playlistu, aby byl připravený po zapnutí. Běžný LAN playlist zůstává samostatný. Po aktualizaci serveru počkejte na další obnovu programu nebo ji spusťte přes `/refresh`. Potom v Yatse obnovte TV program.

<!-- /coderabbit-ai-generated:v1 -->


<!-- /coderabbit-ai-generated:v1 -->


<!-- /coderabbit-ai-generated:v1 -->


<!-- /coderabbit-ai-generated:v1 -->
