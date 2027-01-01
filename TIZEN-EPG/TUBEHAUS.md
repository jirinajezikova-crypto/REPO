<!-- coderabbit-ai-generated:v1 -->

# TubeHaus v TIZEN.ER a Yatse

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:b857ca70522e8a4f31af3816c613e31fd2b2a821a363ea65c2f5ff84f2b08f20 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:f2e5bd4eede96505169192dfeed7a432c73433846adb892ad4e1dcd038814818 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:95a372f5238bc8ebc1bef406b975779a0fc69f18a85b087f68b68fb8ee06f0de -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:41e952a508e057b789ec2a0416bdbcc0ad7568e34a303fbfd508de620970e5df -->

Hudba a videoklipy mají oddělené seznamy i přehrávače. Pro ovládání stačí jeden existující hostitel Kodi v Yatse. Samostatná aplikace ZMRD.TV může na TV zůstat, pro přehrávání přes tento hostitel otevřete aktualizovanou aplikaci TIZEN.ER. Soubory `ZMRD.TV-1.0.5.wgt` a `ZMRD-TV.zip` zůstávají původní. Pokud má hudební položka pouze kompatibilní MP4 se zvukem AAC, aktualizovaný most z něj do TV předá samotný zvuk. K tomu je nutné aktualizovat aplikaci i most ZMRD-TV; při použití videa jako zdroje může most stáhnout více dat než u samostatné zvukové stopy. Most podporuje také další samostatné stopy AAC-LC v MP4, nejen variantu 140; pokud je 140 dostupná, TV ji nadále upřednostní.

Pokud seznam na TV obsahuje místo názvu skladby či klipu pouze ID, aplikace po krátkém zastavení na této položce zkusí doplnit název. Tato funkce vyžaduje aktualizaci aplikace TIZEN.ER a mostu ZMRD-TV z téhož balíčku. Pokud most nebo zdroj názvu neodpoví, položku lze dál vybrat a spustit.

<!-- /coderabbit-ai-generated:v1 -->

U videí s oddělenými stopami může TV při neúspěšném startu zkusit jiné spojení dostupného kompatibilního zvuku a videa, například obraz v nižším rozlišení. Zachová přitom zvolenou položku i požadovanou pozici.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

## Server

Aktualizujte službu `TIZEN-EPG`. Používá dva různé cíle:

| Připojení | K čemu slouží | Příklad |
| --- | --- | --- |
| TIZEN-EPG → TubeHaus | Načtení seznamů s existujícím účtem TubeHaus | `http://zmrd-haus:3010` na společné síti Docker |
| TV → most ZMRD-TV | Přehrávání streamu v Samsung AVPlay | `http://192.168.200.100:58081` |

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:29bf215572ca6ea64a2fe96a875f5f537228bc863fedb12cf9a2dce9c89bd8c6 -->

1. Nastavte v prostředí nebo v `TIZEN-EPG/.env` hodnoty `TUBEHAUS_URL` a `TUBEHAUS_AUTH_FILE`. První musí označovat přímo službu TubeHaus dostupnou z kontejneru EPG. Druhá je cesta k souboru **uvnitř** kontejneru, například `/app/data/.tubehaus-account.json`. Pokud jste EPG připojili k existující síti Docker, například Inviduous, použijte jméno nebo alias služby TubeHaus v této síti a její interní port. Při aktualizaci zdrojových souborů ponechte vlastní `docker-compose.yml`, `.env` a `DATA`.

   Volitelně nastavte v `.env` hodnotu `TUBEHAUS_UNIQUE_MUSIC_PLAYLISTS=1`. Pokud používáte vlastní Compose, doplňte do `tizen-epg.environment` také `TUBEHAUS_UNIQUE_MUSIC_PLAYLISTS: "${TUBEHAUS_UNIQUE_MUSIC_PLAYLISTS:-0}"`. Potom použijte `docker compose up -d tizen-epg`, aby služba převzala nové nastavení. V uložených hudebních playlistech ponechá EPG první výskyt každé nahrávky, se stejným ID a pořadím. Platí pro knihovnu, Soubory i spuštění celého playlistu. Nemění uložený obsah TubeHaus, historii, video ani frontu sestavenou ručně v Yatse. Výchozí hodnota `0` zachovává všechny položky.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:d6caf8441c6c3105b4592894258d3ca456a1287e2e765dedad261ceb7369d422 -->

   V Hudbě se z uložených playlistů objeví pouze ty, které TubeHaus výslovně označuje jako hudební. **Rychlý výběr**, **Poslechnout znovu** a skutečná nedávno otevřená alba vycházejí ze samostatného hudebního katalogu TubeHaus. Výsledky neobsahují video playlisty ani historii návštěv stránek interpretů.

<!-- /coderabbit-ai-generated:v1 -->


<!-- /coderabbit-ai-generated:v1 -->
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:98d974e1000c96282145480549a1fbb01205fcb1fcb9e62ce17754208ebcd17d -->

2. Do místního souboru `TIZEN-EPG/DATA/.tubehaus-account.json` uložte JSON s polem `account` se dvěma prvky: existujícím jménem a heslem TubeHaus. Soubor je ignorovaný v Gitu. Zpřístupněte jej pro čtení uživateli kontejneru EPG (UID 65534) a nezpřístupňujte jej jako veřejný soubor. EPG používá jeden účet pro katalog i jeho mezipaměť. Po úpravě účtu v souboru restartujte službu EPG, aby se načetl nový účet bez předchozích výsledků.

<!-- /coderabbit-ai-generated:v1 -->
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:9718d4b07e02a3ce443a43ef0d704cf79e5ce8ad09cfdb9f9c75c545d32cef5a -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:e50c20fc83af0792ceb868625c842645c8c3654887d4defff7fcb4ef1e0f7a21 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:71e585b137a0743e4f8180ffa93e7c1de9c404c6dbd1b92e40ed695bca5e9697 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:b4c08fd89ef267c73cda8068df9132ce1e777c585f3145fb7ba75a67045d0507 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:eafeafee4dff56fc7f7ea7438c406bc8d993801c0f5c876e33db32dca787ccc1 -->

3. Vytvořte nový kontejner EPG s aktualizovaným Compose, aby převzal příslušné proměnné a nový modul. Most ZMRD-TV na portu 58081 zůstává samostatný a přijímá přehrávání jen od své spárované TV. Zdrojové soubory mostu jsou v balíčku ve složce `ZMRD-TV/`; aktualizovaná verze předává TV i autora videa. Pro aktualizaci mostu přeneste soubory do jeho stávající sestavy a znovu vytvořte jeho kontejner se stejnou konfigurací, sítí, `TV_IP` a připojeným souborem `/run/zmrd-tv.json`. Most předává dostupná data streamu televizoru průběžně, bez čekání na naplnění celého přenosového bloku. Pokud FFmpeg při startu skončí bez dat nebo nezačne posílat data do 12 sekund, most vrátí chybu. TV pak může zkusit další formát stejné skladby nebo videa. Po zahájení přenosu most ukončí stream, který 45 sekund neposílá žádná data.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:4c84cd8bfaa3d407fca3e2d32544ad33d44a406aefaeb31990136a27afe33866 -->

Při posunu v přímo přehrávaném MP4 umí most předat i požadavek na konec souboru. Kontrola velikosti média používá požadavek HEAD, pokud ho zdroj podporuje. Pokud TV posun v přímém MP4 odmítne a TubeHaus nabízí kompatibilní obraz a zvuk zvlášť, aplikace zkusí přehrát stejné video od zadaného času přes most. Pokud přímé přehrávání fungovalo, další běžné spuštění může opět použít přímý formát.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:ee7d66326ca1dc97b949d1d6fe03225dfc90ccb404cf5dd42516713065b8e77b -->

4. Nechte hostitel Yatse a oba mosty v důvěryhodné síti. Povolením katalogu zpřístupníte názvy svých seznamů klientům, kteří se v LAN dostanou k rozhraní Kodi služby EPG. Bez obou nastavených proměnných se zdroje TubeHaus v Yatse nezobrazí.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:839a8658ba1da66c529a3cdff38571af9f05f5cd6c216e07f904d826f77dbc5c -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:edf3bdc3e2dff1facabbacb8f010dcbed086bb06d37668ddee32e56e76b2da3d -->

### Vlastní Docker Compose

Pokud vlastní `docker-compose.yml` už má nastavené sítě a svazky, z balíčku vedle něj zkopírujte jen `compose.tubehaus.yml`. Tento volitelný doplněk předá proměnné z kroku 1 do služby `tizen-epg` a při chybějící hodnotě vypíše její název. Vlastní síť, porty a svazky zůstávají v základním souboru.

```sh
docker compose -f docker-compose.yml -f compose.tubehaus.yml config --quiet
docker compose -f docker-compose.yml -f compose.tubehaus.yml up -d tizen-epg
```

Pokud má služba v Compose jiný klíč, upravte jej v doplňku podle svého souboru. Dál používejte stejnou dvojici souborů při změnách služby. Bez doplňku zůstává TubeHaus volitelný a EPG lze provozovat jen pro IPTV.ER a PLAY.ER.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:3a5912a3be998cc50474f5a399c46f8149fa1799071fd73476e28b404fdb6b59 -->

### Diagnostika prázdné Hudby v Yatse

Ze složky `TIZEN-EPG` v rozbaleném balíčku spusťte na serveru nebo na jiném počítači v LAN:

```sh
python3 check_tubehaus.py http://192.168.200.100:58082
```

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:961659801f4b81891787ad7df9db54fe85d6e632e1bcb42a2915c829f4141fe6 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:20104cc50b89e6e3484f22a8106fcc32b35683bbfc922d5a6f922ba473d6ff7b -->

Zadejte adresu EPG. Kontrola vrací dostupnost zdrojů hudby a videa v Souborech a počet alb, skladeb a interpretů v celé hudební knihovně nebo důvod chyby. Nepřehrává obsah ani nevypisuje názvy skladeb a přihlašovací údaje. Sama volá hudební JSON-RPC metody, a proto se objeví v diagnostice posledních požadavků.

Pokud po obnovení v Yatse přibývají kopie, spusťte kontrolu s volbou `--audit`:

```sh
python3 check_tubehaus.py http://192.168.200.100:58082 --audit
```

`identityAudit` porovná dva úplné průchody. `duplicateIds` počítá opakované identifikátory v odpovědích EPG. `sameIds` znamená, že v obou průchodech přišla stejná sada ID se stejným počtem výskytů. `repeatedAlbumNames` a `recordingsInMultipleAlbums` mohou být běžné: dva různé playlisty mohou mít stejný název a stejná skladba může patřit do obou. `titlesStillIds` ukáže počet skladeb, jejichž název se stále shoduje s ID videa. `repeatedWithinAlbums` počítá další výskyty nahrávky uvnitř stejného alba napříč všemi stránkami. `albumsWithRepeats` ukazuje, kolika alb se to týká. Výpis uvádí pouze souhrny.

Pokud chcete zopakovat dvě různé velikosti stránek z diagnostiky Yatse, použijte například `--audit --page-sizes 1754 1000`. Hodnota `sameOrder` porovnává také pořadí ID. Audit nepotřebuje název playlistu.

Pro kontrolu jednoho uloženého playlistu použijte jeho přesný název:

```sh
python3 check_tubehaus.py http://192.168.200.100:58082 --playlist "Název playlistu"
```

`sameFiles` porovná stejné položky v knihovně **Hudba → Alba** a v **Souborech → TUBEHAUS : Hudba**. `duplicateFiles` nebo `duplicateIds` počítá stejné cesty či ID vrácené vícekrát. `repeatedRecordings` počítá opakované nahrávky i tehdy, když mají každá vlastní položku v playlistu. Pokud existuje více playlistů stejného názvu, kontrola vypíše počet shod a žádný z nich sama nevybere. Výpis neobsahuje název ani adresy skladeb.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

Znovu načtěte hudební knihovnu v Yatse a otevřete `/health` na adrese EPG, například `http://192.168.200.100:58082/health`. Položka `tubehausMusic` uvádí poslední výsledek načtení seznamu alb:

| Stav | Význam |
| --- | --- |
| `disabled` | V `missing` jsou názvy chybějících proměnných prostředí. |
| `unchecked` | Od startu EPG ještě nikdo nepožádal o hudební alba. |
| `ready` | Katalog vrátil uvedený počet alb, případně ze své paměti. |
| `empty` | Účet nemá dostupné hudební playlisty ani skladby v oblíbených či historii. |
| `unavailable` | Katalog nešel načíst. `account_file` znamená nečitelný nebo neplatný soubor účtu, `authentication` odmítnuté přihlášení, `url` neplatnou adresu, `connection` nedostupné spojení, `upstream_http` chybu HTTP služby TubeHaus, `response` neplatná data a `busy` obsazené sloty. |

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:ef7738dd7119d09642d9b8392524906a95d5f864ee6e4f8fd726fbfe1b86cb51 -->

Samotné otevření `/health` TubeHaus nekontaktuje. Kontrola neukazuje adresu katalogu, cestu k souboru účtu ani přihlašovací údaje.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:0a31fc47220e020c9cb4423b853f4b8cb18f2675f96c9720de2865c7f931f556 -->

Položka `tubehausMusicRequests` ukazuje poslední dokončený dotaz na seznam alb, interpretů a skladeb: počet vrácených položek (`returned`), celkový počet po filtrování (`total`) nebo kód chyby (`errorCode`). `ageSeconds` udává stáří odpovědi. Pokud po obnově v Yatse žádný čerstvý výsledek nepřibude, EPG požadovaný seznam v tu dobu neobsloužil. Údaje zahrnují všechny klienty EPG a po restartu se vynulují. Čerstvé `availability` bez čerstvých výsledků seznamů znamená, že klient ověřil dostupnost hudby, ale server v té době nedokončil dotaz na seznam. `enabled` v tomto záznamu odráží nastavení EPG, ne výsledek spojení s TubeHaus.

`tubehausMusicOptions.uniqueMusicPlaylists` potvrzuje, jestli aktuální kontejner používá filtr opakovaných skladeb. `tubehausMusicTrace` obsahuje posledních 16 odpovědí. `sortMethod` ukazuje použitý způsob řazení z podporované množiny. `repeatedWithinPlaylists` počítá opakované nahrávky uvnitř téhož uloženého playlistu na vrácené stránce; `repeatedRecordings` zahrnuje také shodné nahrávky napříč playlisty. Pro srovnání napříč všemi stránkami použijte `check_tubehaus.py --audit`. Výpis neobsahuje názvy, cesty ani ID jednotlivých skladeb.


<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

### Chování při výpadku TubeHaus

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:021bd66d02f59a7939acf6ee17e2da5e391128177d3107032a95a0666ac9596f -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:e9b774020af95a4cb55d2bdf4ebdae0e8dfe8b846fbeb9571af321380de9fa35 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:7a6f0420ef327b4241f051e9955878c6a2af8464602ae1613a4a9d64888676fc -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:ee5c1313f321984dda4c3fd766e6a2e5e659174a3edc3f83f8433997fe83a814 -->

Služba EPG nemá v Compose závislost na TubeHaus. Start, kanály IPTV, knihovna PLAY.ER a příkazy TV si katalog TubeHaus nenačítají. Server omezuje počet souběžných požadavků na TubeHaus. Pokud TubeHaus neodpovídá, po krátké pauze požadavky automaticky znovu zkusí; do té doby může použít dříve načtený seznam. Neplatná odpověď pozdrží jen opakování daného dotazu, takže chyba hledání neblokuje načtení ostatních seznamů. Chybějící data se projeví jako chyba ve zdroji TubeHaus. IPTV.ER a PLAY.ER jsou nadále dostupné přes stejný hostitel Kodi. Pokud jsou všechny sloty pro TubeHaus obsazené, dříve načtená alba a složky lze až deset minut zobrazit z paměti a spustit jejich uložené položky nebo fronty. Pokud některá potřebná data chybí, server vrátí informaci o vytížení a frontu částečně nespustí. <!-- coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:d73c160cb6173733e9dd58c136960f85237b4124d946c0bd9b6e70eb0f68321c -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:d5c7a2ac6b4222141c10afd00b06afbe3787e0b473bb3262d804076fdaa4ed3a -->

Pokud jsou všechna spojení obsazená, další požadavek čeká na volný slot nejvýše 5 s. Při vytížení lze z úplné uložené knihovny procházet také skladby a interprety. Pokud některý potřebný seznam chybí, server místo neúplné knihovny vrátí chybu katalogu. Výsledky hledání mají vlastní limit uvnitř celkové kapacity mezipaměti. Vyhledávání nevytlačuje uložená alba ani seznamy.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 --> Čtení těla odpovědi má lhůtu 10 s, kontrolovanou mezi jednotlivými čteními; při překročení se použije platná mezipaměť nebo vrátí chyba katalogu.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:6ac953ab25fb20063f2179550f0e50f1ee7f7688d713da6bb3e7c3238fa7168b -->

## Odesílání z TubeHaus na Androidu

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:1c4864fede7f4ae81b96291339eb706d7047ba9ee8ecfa5c23c25db9909b8410 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:cb96bb3c4c82a214ec5676644a95f30bdb29e56aa84bdff815e89aa6174568f6 -->

Na TV v TIZEN.ER jednou otevřete **TUBE|HAUS MUSIC** nebo **TUBE|HAUS VIDEO** a nastavte stejný most jako pro ZMRD.TV. V telefonu vyberte přijímač **[ ZMRD.TV ] :: SAMSUNG**. Jeho název a párování určuje stávající most. Po výběru hudby nebo videa z telefonu se TubeHaus otevře i z IPTV.ER nebo PLAY.ER; dosavadní přehrávání na TV se ukončí. Pro příjem používejte jednu aplikaci na TV.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:f94a182e88ad689ac0ff6fd41d1c40112905686c86308b2ca5b5447ff3864c2b -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:22f773a80c4ee5a153c6f0b1109fee357a9adc27bf1d61cc55f5f3a2fd64fe8b -->

Od verze 1.0.303 aplikace po probuzení obnoví příjem i v případě, že TV neoznámí návrat sítě. Pokud TIZEN.ER po probuzení znovu běží, můžete poslat skladbu nebo klip z telefonu i při otevřené obrazovce IPTV.ER nebo PLAY.ER. Pokud se nová obrazovka TubeHaus otevře skrytá, předaný výběr z telefonu nebo Yatse počká na její zobrazení. Po 30 sekundách se čekající výběr již nespustí; nový výběr z telefonu bude fungovat dál. Novější výběr, hledání nebo Stop odložený povel zruší.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:964cdc45fed5b225f911eb3fa3c916dbb9ac7a29d27729989e88f809174c1ea6 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:23472c4a250a17be9a37f02e0df94ee6ff0dce6596d907c35cbd2f2630b49b26 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:e21ec06452143cfb105d8154cd132177e40428f3b96f502e69e1320c3fbebd24 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:2640aa84ef9b59318a56354c727019188a6c676b444564fe75dd074c50064b7f -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:5e53dcc9f5769c4ec236822cde95318d5f5ac25ced0f6c12a20d96ed4a1a287c -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:11e3ff400a549bf633e4d7a5452be3fe38b7227826299f5e73f556ec67dfe8d7 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:8f5cfe653b2706306ae0e9ec5ef876b2df5b629d19ead7b75034a44b380eb231 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:e20b15f9375f5f983d54ec86a7219c6ac46c0eaba5bc11aaf12cd913afcd9894 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:ea0bd7c86a5c99f610227db8369508619257ebc6454a908d3431e910fcd8e998 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:252324b6654c11494dbe34639550a23cea32d75654c9584ea4d53314bc6dba38 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:1af025c613ea7ea3a3fbad6343c3d2d243f6bb6277d4a2c5968157302d8b56e9 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:62add6a38bc18bcbac8b53c7ab81ef06c451fadbc4c114fca525035a87539cc0 -->

Příchozí klip přejde přímo k načtení streamu a nečeká na katalog. Hudební fronta z telefonu se přehrává jako zvuk. Když most doručí několik přeskoků najednou, TV načte jen výslednou skladbu. Telefon dostává stav přehrávání, může pozastavit, pokračovat, posunout pozici nebo přehrávání ukončit. TV předá Yatse název, interpreta a obrázek nové položky už během přípravy streamu, jakmile je zná. Přehrávání se v Yatse ohlásí až po spuštění přehrávače na TV. Posun z telefonu během přípravy streamu se použije při startu spolu s posledním příkazem k pauze nebo pokračování. <!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:b54ea0e4593118cb9a368c1242ad2814308ca312c8403371e6e6ef576e943c01 -->

Od verze 1.0.320 TV ignoruje neplatné příkazy posunu z telefonu. Poslední platnou polohu tím nepřepíše.

Od verze 1.0.321 TV doplní zjištěný název a interpreta i dalším výskytům stejné skladby ve frontě, pokud nemají vlastní údaje. Pořadí a opakování skladeb zůstanou zachované.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:33ce56596b8739c31f2b289e8e33c6ac9de135b3463b5ea2449de16144e0580e -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:60010137e6914b251ac3079138779ba2e325eac4ec72ae13c0b7fc6514a732e3 -->

Pokud se již rozběhnutý stream přeruší, TV jednou obnoví adresu a zkusí navázat na poslední potvrzenou pozici. Od verze 1.0.301 může zkusit navázat i tehdy, když se po prokazatelném rozběhu na 25 sekund zastaví čas přehrávání bez hlášení chyby. Při pauze nebo posunu TV tuto kontrolu pozastaví.

Od verze 1.0.310 po potvrzeném posunu v přímo přehrávaném klipu TV krátce podrží novou polohu, pokud přehrávač Samsung ještě hlásí starý čas. Stejnou polohu ukazuje na TV, v Yatse i na Androidu. Pokud stream v tomto okamžiku vypadne, aplikace zkusí navázat na novou pozici ve stejném klipu.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 --> Stejně postupuje, když přehrávač nahlásí konec výrazně dřív, než odpovídá známé délce skladby nebo videa. Pokud stream vypadne hned po posunu, TV naváže na pozici potvrzenou po posunu. Stop nebo nová volba pokus zruší. Po aktualizaci TV aplikace i serveru se nová volba z Androidu oznamuje serveru souběžně s načítáním streamu. Opožděné příkazy z Yatse TV před použitím ověří, aby nepřepsaly novější výběr. Pokud po Androidu ihned zvolíte položku dálkovým ovladačem TV, odešle se po dokončení předchozího oznámení; čekání lze zrušit tlačítkem Stop. Jakmile TV oznámí obnovení sítě, příjem příkazů z telefonu pokračuje od posledního zpracovaného příkazu. TV už potvrzené příkazy neprovede podruhé. Pokud po restartu TubeHaus začne číslovat příkazy od začátku, TV se znovu přihlásí k jejich příjmu. Stav příjmu je vpravo v záhlaví TUBE|HAUS MUSIC i TUBE|HAUS VIDEO. „Příjem připraven“ znamená, že most a služba TubeHaus odpověděly na žádost TV v účtu nakonfigurovaném v mostu. Při odmítnutí nebo nedostupnosti lze zeleným tlačítkem otevřít nastavení mostu a použít „Ověřit spojení“.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

Pokud při přehrávání TV déle než 20 sekund hlásí načítání a čas se neposouvá, aplikace zkusí jednou obnovit stejný stream. Během pauzy a při posunu se tato kontrola nespouští.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 --> <!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:a23c44bef9958b54e236973397b034f9b5f8091cb3ea75732e82acdbf7dfe416 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:5f7b9d67cd6ba0c550dcdd7ef7e9be00a663620e5c146cc1d092a1d1d336f528 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:445b8446bb2b0ad4dcf8ebfee18e4d1b0302fe7480da18973c45120d4add45ce -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:107c926cda3b13110057efe89f3615736f2508c215114bb878a250247fcefecc -->

Po ukončení přehrávání z telefonu se TV vrátí na stejnou položku původního seznamu. Při odchodu z obrazovky TubeHaus aplikace ukončí její čekání na příkazy; IPTV.ER a PLAY.ER pak při nastaveném mostu čekají na nový výběr z telefonu. Při otevření nastavení mostu TV pozastaví příjem a po zavření naváže od poslední přijaté pozice, pokud most příkazy dosud uchovává. Po změně adresy nebo párování začne nové spojení.

Od verze 1.0.349 TV zruší čekající ověření příkazu z Yatse, pokud mezitím přijde novější volba, stisknete Stop nebo obrazovka přejde do pozadí. Opožděná odpověď pak starou položku nespustí. Pokud server na ověření vůbec neodpoví, TV požadavek po uplynutí limitu ukončí.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

## TV a Yatse

<!-- /coderabbit-ai-generated:v1 -->

1. Aktualizujte balíček TIZEN.ER. Na TV otevřete **PLAY.ER → Nastavení → TubeHaus · Hudba a videoklipy** nebo **IPTV.ER → zelené tlačítko → TubeHaus · Hudba a videoklipy**.
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:12c32d3d07eac175ea4504448e484e1d963793e2ffdc6401a93500dd36e90eb4 -->

2. Zeleným tlačítkem na obrazovce TubeHaus otevřete nastavení mostu a uložte jeho adresu a existující párovací klíč. Při prvním přehrávání je možné klíč zadat i z výzvy na TV. Klíč se ukládá lokálně na TV a neodesílá se Yatse.

   Tlačítkem **Ověřit spojení** zkontrolujete právě zadanou adresu a párovací klíč bez jejich uložení. Kontrola rozliší nedostupný most, odmítnutý přístup, nedostupný server TubeHaus a účet, který server nepotvrdil nebo který se liší od účtu v konfiguraci mostu. Kontroluje účet mostu; nastavení účtu EPG samostatně neověřuje. Vyžaduje aktualizovanou aplikaci i most ZMRD-TV. <!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:6fcdce789f8aab0e0b7fb866bedd4870b751f5a7325ee8c29a3bb2d65c50979b -->

Nespouští přehrávání. Pokud server odpovídá příliš pomalu, kontrola ohlásí jeho nedostupnost; po obnovení spojení ji lze zopakovat.

<!-- /coderabbit-ai-generated:v1 -->

   Klíč je hodnota `key` v hostitelském JSON souboru připojeném do mostu jako `/run/zmrd-tv.json`. Například pokud Compose připojuje `./CONFIG/ZMRD-TV/access.json`, zobrazte klíč ve složce s tímto Compose příkazem:

   ```sh
   python3 -c 'import json; print(json.load(open("CONFIG/ZMRD-TV/access.json"))["key"])'
   ```

   Klíč ponechte soukromý. V TV se zadává také síťová adresa mostu, obvykle `http://ADRESA-SERVERU:58081`. Po úpravě souborů účtu restartujte EPG i most, aby načetly aktuální údaje.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:10a53b89a9d377ca7eb4a66e4dd2cbbc3411e66074ca63c2275a91700d06d924 -->

   Při dostupném serveru EPG se hlavní položky Music feedu na obrazovce TV zobrazují přímo před uloženými hudebními playlisty. Při procházení se vedle seznamu zobrazí náhled vybrané položky, pokud je její obrázek dostupný. Pro rozbalený feed aktualizujte server EPG i aplikaci. Pokud má přehrávaná položka místo názvu pouze ID, TV může po načtení streamu doplnit název a interpreta z jeho metadat; vyplněné názvy z playlistu zachová.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:438bf8ae3915cea0f81fdd744ec125f98957a9897a331ee7e6d7e6a687deb96d -->

   Od verze 1.0.319 TV při chybě nebo příliš dlouhém načítání náhledu ponechá náhradní grafiku. Po 30 sekundách může obrázek znovu načíst při návratu na stejnou položku.

   Od verze 1.0.353 TV omezí stahování náhledů při rychlém procházení, otevřeném detailu a skryté obrazovce. Po návratu znovu načte potřebný obrázek.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

   Aktualizovaná aplikace a most při velké dávce z telefonu zahodí jen povely před poslední platnou volbou a zachovají následující ovládání. Se starším mostem aplikace automaticky použije původní komunikaci. Po obnovení sítě nebo při dalším dotazu po minutě znovu ověří, zda most podporuje zkrácení. V IPTV.ER a PLAY.ER TV přeskočí dávku bez výsledné volby; příliš velkou odpověď nebo dávku s příliš mnoha povely po volbě znovu vyžádá bez potvrzení.

<!-- /coderabbit-ai-generated:v1 -->
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:1114c50122e7e0a7efcd4dd5c4d515c82ed584310b1157b70c57e794c5798fdb -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:636c4dac5abc4df28e958ac1d5e512fcacc6c4c081ad3217a0184f8b43440511 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:d4d9c4b5026fe5464dac8488fef8ed3e39f0a3fa7143d6386f7ef3c2b59c088f -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:0c6c663ac55f9cc9afca89c53bcc62cac38ea09e2d33102bcb97b904651ff155 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:fd61fac17e772ce0968f0ccbdfe890141e200386b0ec8fecd649d31215308def -->

3. V Yatse obnovte stávajícího hostitele. Ve výchozím nastavení se TubeHaus nabízí pouze v **Soubory → TUBEHAUS : Videa**. Hudbu vybírejte přímo na TV nebo ji odešlete z aplikace TubeHaus pro Android. Níže popsané hudební zdroje Yatse se zobrazí pouze při nastavení `TUBEHAUS_YATSE_MUSIC=1` v prostředí kontejneru EPG.

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:5191f14e593d0ad1d9f3ed3f3f58eb367faa356579711e61f64d26b070ecc117 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:5f2394f0b9cdd8d9184f513eae0801858a0c4334dd23dced4121c24ef8592fa8 -->

   V **Soubory → TUBEHAUS : Hudba → MUSIC FEED / DOPORUČENÉ** najdete i složky **Nedávná alba / interpreti**, **Nedávná hledání**, **Doporučené playlisty** a **Žebříčky YouTube Music**. Doporučené obsahují hudební mixy TubeHaus a případný váš playlist `NOW-FAVOURITE`, pokud je označen jako hudební. Žebříčky skladeb se přehrávají jako audio. Video playlisty, odběry, trendy a žebříčky videoklipů patří do **Soubory → TUBEHAUS : Videa**. EPG přidává oba zdroje automaticky. Ruční přidání složky není potřeba pro zobrazení Alb.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:47e5993176b242d4b5b2d15280253dc6557a9b7f9e69279744cd88321317c66c -->

   **Rychlý výběr** stejně jako v doplňku TUBE.ER **Hudba : YATSE CONNECT** použije poslední přehrávanou skladbu. Nabídne až 20 doporučení a vynechá výchozí skladbu. Pokud historie neobsahuje žádnou přehrávanou skladbu, Rychlý výběr se v Albech nezobrazí.

   Když TubeHaus dočasně nedodá doporučený mix nebo jedno nedávné album, při obnově hudební knihovny zůstanou ostatní kolekce dostupné. Pokud má server ještě uložené skladby postižené kolekce, použije je. Při přímém otevření kolekce bez uložených dat Yatse dostane chybu a může zkusit načtení znovu.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:f737699422715ea149a4e85546d3bca5410e2023f058c45bf144cd38730c71d6 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:34761cee892a1f4b34579a748f481bcaa7b8f5ef13003d13a3f3953fe79d5e83 -->

K načtení knihovny v Yatse nemusí být TV zapnutá. Pokud v **Soubory** chybí i zdroje TubeHaus, ověřte obě proměnné z části nastavení EPG. Pokud se zdroje zobrazí, ale seznamy se neotevřou, ověřte dostupnost URL z kontejneru EPG a přístup kontejneru k souboru účtu. Katalog Yatse se načítá pouze z EPG. Samotná TV při nedostupnosti EPG může procházet katalog přes spárovaný most.

<!-- /coderabbit-ai-generated:v1 -->

Hudební knihovna nabízí společný žánr **TubeHaus**. Pokud si Yatse vyžádá jen konkrétního interpreta nebo album, server vrátí odpovídající skladby před rozdělením na stránky.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:0deaf18dbc12c444b27284b8015e622b16824c3216f727b097d0a949418f3249 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:8cada548e1b194728e596d0338b8b8ccbf8456dd2d735121f219d4727688d23d -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:4c34a4fe84de59321d6a5f4ad1e3b993a6b062133293bb2b41fd2271c99ddc58 -->

4. Zkuste spustit druhou skladbu playlistu a přeskočit na další. Pak spusťte videoklip a ověřte, že se zobrazí obraz. V obou režimech ověřte hlasitost, pauzu a návrat na seznam. Na TV mezi hudbou a klipy přepínají vlevo/vpravo nebo červené tlačítko. Červené funguje i při přehrávání: stream se ukončí a otevře se druhý režim. Každý režim si během pobytu na obrazovce TubeHaus pamatuje otevřený seznam i vybranou položku. Pokud byl seznam načten před méně než 30 sekundami, TV ho použije bez dalšího požadavku na server.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:2768df2ae49d29667ed6f4e89112489c0ca8d0c1476d324b3bedf5b684c1bf98 -->

Samostatná **0** otevře TubeHaus z IPTV.ER nebo PLAY.ER; v TubeHaus stejná klávesa vrátí TV do části, ze které byl otevřen. V IPTV počká přibližně sekundu na případné další číslice stanice. V textovém poli zůstává 0 číslicí. Červené dál přepíná IPTV.ER a PLAY.ER.

Od verze 1.0.311 můžete z webového ovladače `/remote` otevřít přímo **TUBE|HAUS MUSIC** nebo **TUBE|HAUS VIDEO**. Server rozlišuje i povel Yatse k otevření hudební nabídky a povel k otevření zdroje videoklipů TubeHaus. Pokud už v TubeHaus něco hraje, samotná volba katalogu přehrávání nepřeruší. Pro změnu katalogu můžete stisknout Stop a pak zvolit druhý katalog.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:474d0fecd64ce1bb96770ce33c68eb1b2363df62de1938b2b3152c14665ff4f7 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:96daf082f6ae5f4e8055592b3c7139bf1815481186b367d7b13417ae7b1fb2af -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:9f8a9d7aedbb6e3ba49d18acc00ab092105e9936d46c02d5d3729cfd7823fd3b -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:de3a08459485a5d13ef92bd90ae7227c12df66fd753fcfd97d4c49c57377924c -->

Výchozí chování při výběru skladby nebo videoklipu z playlistu je přehrát vybranou položku a pokračovat v seznamu. Fronty Hudby a Videa v Yatse jsou nezávislé. Pokud v Yatse sestavíte vlastní frontu výhradně ze skladeb TubeHaus nebo výhradně z videoklipů TubeHaus, zachová se jejich pořadí i opakované položky. Při načítání různých zdrojů jedné fronty server zpracuje až čtyři zdroje současně; neúplnou frontu nespustí. Při výběru přes Yatse nebo sdílení přes server novější výběr či Stop z Yatse zabrání spuštění staršího, dosud vyřizovaného požadavku.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:bb1a5a8cd6dcafd583ecf3c8c8d3dc612b2c89a6931697fcea5a881bb7ca1e8f -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:3543419fcd5b30e99aaa8f03b0149875d8e96adea1d1bdcf3b8f3d3561a51a8e -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:4d5689a97c3e7906e60b78420a2c37c2b723fcbd3c1d2857394ead8931e7245d -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:1794843dcbec7de05610017c1a4b44b61597aef531d1a342d672620d6fa3de86 -->

Když TV nemůže kontaktovat EPG nebo na EPG TubeHaus není nastavený, může katalog otevřít přes spárovaný most ZMRD-TV. Použije jeho účet. Přímý režim nabízí uložené playlisty, hudební oblíbené a historii, video odběry a trendy i hledání. Při výběru skladby nebo klipu přehraje TV zbytek seznamu ve stejném pořadí. Tlačítkem PLAY na složce lze spustit celý seznam od začátku. Most posílá frontu po 50 položkách, takže TV nemusí držet celý seznam v paměti. Při rychlém listování nebo spuštění přehrávání použije most stejnou načtenou kopii seznamu nejvýše 15 sekund. <!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:bdbf1ef25717d485be7a6ed424ba13c456de7bb0f963a47271c7311fcbc4543b -->

Po uplynutí této doby načte změny při dalším požadavku. <!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:c2269de976b055d5f84496d86f83b1e6da490e79c77d9fa82eaba650f6789df2 -->

Most ukončí příliš pomalé načítání dat katalogu po pěti sekundách a odpovědí pro přehrávání po deseti sekundách. <!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:ca92a6d788c1fbc9c5ed60ab1e26ec9d9a213f1cd7149d65c1473f79f0547738 -->

Při čekání na příkaz z telefonu se limit pro data měří až od přijetí hlaviček odpovědi. <!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:7f72dde5b9956535f1b4dda7598773be06d7b133ca534040d6a251e90e668488 -->

Na hlavičky katalogu most čeká nejvýše pět sekund, u přehrávání a příkazů až 45 sekund.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 --> Pokud EPG vypadne až po načtení katalogu, TV ještě až pět minut zachová poslední zobrazenou stránku. Při spuštění položky z uloženého playlistu zkusí načíst jeho celou frontu přes most. Most musí ve svém účtu najít stejný playlist i vybraný výskyt skladby nebo klipu; pořadí fronty pak vychází z playlistu tohoto účtu. Pokud skladbu nebo playlist nenajde, most tuto funkci ještě nepodporuje nebo katalog neodpoví do pěti sekund, TV zkusí přehrát položky ze zobrazené stránky. Výslovné odmítnutí otevření položky ze serveru EPG se náhradní cestou neobchází. Pro celé fronty přes most aktualizujte WGT i most. <!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:8dd6faaed8ae482d3c0dbc38c9fd6801a1d17e6c05ece843e561d430cf8062f6 -->

Katalog a fronty otevřené přímo v Yatse dál obsluhuje EPG. Po aktualizaci TV a mostu si přímý katalog při obnově seznamu vyhledá poslední vybranou položku i po změně pořadí. Pokud položka zmizela nebo most tuto funkci nepodporuje, zobrazí původně požadovanou stránku.

<!-- /coderabbit-ai-generated:v1 -->

Od verze 1.0.316 zkusí TV po návratu do hlavního seznamu hudby nebo videoklipů znovu připojit katalog EPG. Stejnou kontrolu lze v hlavním seznamu spustit opětovnou volbou daného režimu z Yatse nebo z webového ovladače. Během kontroly zůstává seznam z mostu dostupný. Pokud mezitím otevřete položku nebo složku, kontrola se zruší. TV mezi zdroji nepřenáší výběr z playlistu, protože EPG a most mohou používat různé účty.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 --> <!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:f576bd11eaa2ee089aa5c82418529d1d85ae0392ca24160d97e221f785f6b700 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:34e60c0b59709f1bbe848363696cdacfb41d2bc474c3d186933f72005fd6bdcc -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:bfb1f3bf41a599525130b03b50c7dc06c9fa0c64c55fa43865083b0382fe34cf -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:909c8bd05afc8027f3d9f80c7f37100c94c16703ba89f5ee1d64bffe840deac6 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:b555452637249c229451b5f6ddee10b0522056df70b008142ec51e7d9844862b -->

Při procházení katalogu TV načítá po 28 položkách. Při rychlém návratu na předchozí stránku téhož seznamu ji obnoví z paměti bez čekání na server, pokud od načtení neuplynulo 30 sekund. <!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:9b6e280bdb34dd54a2ca240927243a58db01020c2705f5eeb1f4e8ee59512e49 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:39f7d390ff64353e9301a27dec5d644d1fca44f555f9175337b8d6a33dfd4afd -->

Když načítání další stránky selže, vrátí poslední zobrazenou stránku i její výběr, pokud ji ještě má uloženou. Při otevírání seznamu i obnově uložené volby TV po načtení provede směrové stisky obdržené během čekání, včetně čekání na záložní most. Při výpadku je použije v rámci poslední dostupné stránky.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 --> Pokud katalog neodpoví, lze zkusit načtení znovu tlačítkem OK nebo se vrátit tlačítkem ZPĚT. Přehrávač načítá nejvýše 500 položek fronty najednou. U vlastní fronty Yatse odpovídá zobrazená pozice celé frontě a přímý skok na pozici načte potřebný blok ze stejné fronty. Po aktualizaci aplikace i serveru sdílí rychlé přeskoky uvnitř stejného bloku jedno načtení a přehraje se až poslední zvolená položka.

Od verze 1.0.315 přepnutí mezi hudbou a klipy při obnově seznamu zachová poslední načtenou stránku pro každý režim. Pokud obnova selže kvůli nedostupnému katalogu, TV může do pěti minut od původního načtení zobrazit uloženou stránku i její výběr.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:b3e74b5df270a4ec03a3e7ce89f51b81ab2acab1a9fe36d603d99949091b52d8 -->

Od verze 1.0.56 server předá skok TV bez čekání na katalog. Pokud část fronty není dostupná, TV zobrazí chybu při načítání. Starší verze TV nadále ověřují blok na serveru před předáním skoku.

Od verze 1.0.285 TV u sousedních přímých skoků ve stejné frontě, které dorazí v jedné odpovědi, načte jen poslední zvolenou položku. <!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:6a24e2c80d667fceadfcc24b5d6bd217f5014c738bd56d98390bb4033a8c87bd -->

Další, Předchozí, pauza a Stop se dál zpracují v doručeném pořadí.

Od verze 1.0.297 lze ve frontě TubeHaus použít i klávesy **Další / Předchozí**, pokud je TV aplikaci zpřístupní. Na některých ovladačích Samsung se tyto povely vyvolají podržením tlačítek pro přetáčení. <!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:79c26c0a72441280592a05b3274972ce29abac6129a12e9873ac413609e9fe99 -->

Krátký stisk dál posouvá čas a šipky nahoru a dolů dál přepínají položky. V IPTV.ER od verze 1.0.298 tyto dvě klávesy při sledování živého vysílání přepínají stanice stejně jako CH+ a CH−.

<!-- /coderabbit-ai-generated:v1 --> Podrobnosti o klávesách uvádí [návod Samsungu](https://developer.samsung.com/smarttv/develop/guides/user-interaction/remote-control.html).

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 --> <!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:bf16e0ea0988ad6422e8f0633fa401f8e21c8fb850d1ff10f479f95d20c2ec66 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:64ecc5180d55ea1268c77c29da9f6ed4d9d5b5235ac9a03ef290dd22fd9cbc69 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:ae22ba40d6b5cf50b72a2267710e55a5f09027d4f14485b51b69b83eb86b306f -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:159efcace6fc0deab5ff23ded90381e24e3e559199d48357e852179c091284a4 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:629d49af9c1994b8aea7dbf03d488390842f29256635496eec12e3799d749c10 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:dad591101c1f6d096e3812cce636c2b345d6b0114a1ccd213ad7f2182d45ed72 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:0e0f7c9a0509d2604f9a182d7aef88c76923f6f713f7b830c6ab936b8163b567 -->

Po dohrání se načte další blok automaticky, ať jste spustili vlastní frontu Yatse, nebo položku přímo ze seznamu TubeHaus. Mezi bloky fungují i příkazy Další a Předchozí. Při ručním přechodu na další nebo předchozí položku zůstane zachována pauza. Po běžném dohrání pokračuje fronta v přehrávání. Při přehrávání přes most si TV ke konci položky může předem načíst údaje o nejbližším bloku fronty, aby přechod nečekal na stejný požadavek. Pokud je další skladba nebo klip už v načtené části fronty, může TV předem zjistit dostupný formát. Samotná zvuková nebo obrazová data se načítají až při zahájení přehrávání. Pokud při přechodu mezi bloky uloženého playlistu přestane EPG odpovídat nebo po restartu už nezná frontu, může TV převzít zbytek fronty ze spárovaného mostu. Stejně lze obnovit i frontu spuštěnou přímo přes most, pokud mezitím most restartoval nebo jeho fronta vypršela. Most musí mít stejné položky ve stejném pořadí, včetně opakovaných skladeb či klipů. Při rozdílu TV požádá o nové otevření playlistu. Funkce vyžaduje aktualizovanou TV aplikaci, EPG i most ZMRD-TV.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 --> Video frontu kombinující položky TubeHaus a PLAY.ER nelze jako celek přehrát; lze spouštět jednotlivé položky.

<!-- /coderabbit-ai-generated:v1 -->

- Na obrazovce TubeHaus otevře modré tlačítko hledání v právě vybraném režimu. Pokud Yatse pošle text na tuto obrazovku, hledá se také jen v tomto režimu.

<!-- /coderabbit-ai-generated:v1 -->
