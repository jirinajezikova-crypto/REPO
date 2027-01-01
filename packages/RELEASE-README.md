<!-- coderabbit-ai-generated:v1 -->

# TIZEN.ER – aplikace a server

Tento ZIP obsahuje nepodepsanou aplikaci pro TV a odpovídající soubory serveru TIZEN-EPG. Hudba, videoklipy, IPTV.ER a PLAY.ER používají jeden hostitel Yatse.

## Aplikace

1. Rozbalte ZIP a v Apps2Samsung vyberte **vlastní soubor .wgt** ve složce `app/`.
2. Apps2Samsung při instalaci vytvoří nebo použije podpisový certifikát. Řiďte se pokyny aplikace a podmínkami pro aktualizaci existující instalace. Viz [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung#how-it-works).
3. Aplikace je určena pro Tizen 2.3 a novější. V tomto prostředí nebyla instalace na skutečné TV ani kompatibilita konkrétní verze Apps2Samsung s vaší TV ověřena.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:e06edd21db4ce0d4b02db7533513b677149280bd86583a2990633a4a7dfa470c -->

ZIP s označením `-ticker-server-` obsahuje zkušební aplikaci pro automatické spuštění na podporovaných TV. Rozbalte jej do jiné složky než běžný ZIP. Postup zkoušky a návratu k běžné aplikaci je v `app/BUILD.md`. Obě varianty používají stejné serverové soubory.

Výchozí adresa EPG serveru v aplikaci je `http://192.168.200.100:58082`. Pokud ji potřebujete změnit, upravte `TIZEN.ER/lan.js` ve zdrojovém repozitáři a vytvořte vlastní WGT podle `app/BUILD.md`.

<!-- /coderabbit-ai-generated:v1 -->

## Server

Serverové soubory jsou ve složce `TIZEN-EPG/`. Před aktualizací si zálohujte současný `docker-compose.yml` a soubory serveru. Zachovejte stávající `.env`, adresář `DATA` a jeho obsah. Nejsou součástí tohoto ZIPu.

Zkontrolujte a případně přeneste svá nastavení do dodaného `docker-compose.yml` — zejména porty, síť, adresy, úložiště, restart a časové pásmo. Nahrajte oba soubory `epg_server.py` a `tubehaus.py` a upravený Compose do stávající složky služby. Až po kontrole konfigurace službu znovu vytvořte, aby načetla novou verzi a bind mounty. Návod pro připojení Yatse a TubeHaus je ve stejné složce.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:5faa1a6832c30df1aa07bc3bc192ead02bcc937bfc3501a88dfe6d77f2b49be5 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:4f34ac302cc5bdb0a46c35476fe09405f7ee8ffbd8c409851fad49ed01e31160 -->

TubeHaus je volitelný. Dokud nenastavíte `TUBEHAUS_URL` a `TUBEHAUS_AUTH_FILE`, IPTV.ER a PLAY.ER fungují samostatně. Most ZMRD-TV pro přehrávání TubeHaus zůstává samostatnou službou. Pro zapnutí TubeHaus použijte existující účet a párování podle `TIZEN-EPG/TUBEHAUS.md`. Aktualizované zdroje mostu jsou ve složce `ZMRD-TV/`. Při jeho aktualizaci zachovejte stávající konfiguraci, síť, `TV_IP` a připojený soubor `/run/zmrd-tv.json`; postup je v návodu TubeHaus.

### TubeHaus bez opisování klíče

Na serveru rozbalte tento ZIP a v jeho složce spusťte příkaz. Cestu za `--config` upravte podle hostitelského JSON souboru, který je v Compose připojen k mostu ZMRD-TV jako `/run/zmrd-tv.json`:

```sh
python3 app/pair_tubehaus.py --config /cesta/k/access.json
```

Nástroj vybere aplikaci z tohoto balíčku a vypíše cestu k vytvořenému osobnímu WGT. Výstup s příponou `-private.wgt` nepřepisuje; pokud už existuje, zvolte jinou cestu pomocí `--out`. Vstupní WGT lze zvolit pomocí `--widget`.

Pokud je most na jiné adrese než EPG server na portu 58081, přidejte například `--address http://192.168.1.10:58081`. Při chybě čtení JSON použijte účet, který k souboru má přístup. Osobní WGT ze složky `app/` bezpečně přeneste na počítač a nainstalujte přes Apps2Samsung. **Tento soubor obsahuje klíč mostu: neposílejte jej na GitHub ani veřejně.** Účet a heslo TubeHaus se do WGT nekopírují; most je dál používá ze svého JSON souboru. Změnu IP televize nastavte v `TV_IP` mostu. Ověření mostu je určeno pro televizi; přístup z běžného počítače může být odmítnut i při správném klíči.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

## Kontrola

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:c538d19589c6a8cd072e00fdcaa37e1fadcd4919dcf59ca2171a509be3a70374 -->

`SHA256SUMS.txt` obsahuje kontrolní součty souborů v ZIPu. Archiv neobsahuje existující `.env`, `DATA`, účty ani certifikáty. Uchovejte si předchozí verzi serverových souborů pro návrat.

Pro sestavení stejného balíčku z odpovídajícího zdrojového kódu spusťte v kořeni repozitáře:

```sh
python3 tools/build_release.py --out-dir ./packages
```

Název ZIPu obsahuje verzi aplikace a zkrácený otisk kontrolních součtů.

<!-- /coderabbit-ai-generated:v1 -->
