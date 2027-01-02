<!-- coderabbit-ai-generated:v1 -->

# Čeština pro TubeHaus Desktop na Linuxu

Přebalením originálního balíku `tubehaus-next` pro amd64 vznikne varianta s češtinou. Nástroj používá [slovník ze serveru 3.1.1](../cs.js), vlastní [doplněk pro desktop](desktop-cs.js) a běžný systém jazyků TubeHaus. Pro testovaný `4.0.0~dev` pokrývá všech 1 042 položek anglického slovníku. Názvy videí, titulky, volný text ze serveru a hlášky mimo systém překladů se tím nemění.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:730ab5813c32db4abf6ca3cbe35d30d2cafe1e6f5c524e95e595b570aafb16fe -->

## Stažení

- [Český instalační balík pro Linux x64](releases/TubeHaus-desktop-4.0.0-dev-linux-x64-cs.deb)
- [Nástroj pro další aktualizace](releases/TubeHaus-cs-nastroj.zip)

## Instalace a další aktualizace

Stažený český balík nainstalujete na Debianu nebo Ubuntu příkazem:

```sh
sudo apt install ./TubeHaus-desktop-4.0.0-dev-linux-x64-cs.deb
```

Případně vytvořte český balík z originálu. Z kořene tohoto repozitáře nebo rozbaleného archivu nástroje (Python 3.11+, `dpkg-deb`, bez dalších knihoven pro sestavení):

<!-- /coderabbit-ai-generated:v1 -->

```sh
python3 tubehaus-cs/build.py ./TubeHaus-desktop-4.0.0-dev-linux-x64.deb
sudo apt install ./TubeHaus-desktop-4.0.0-dev-linux-x64-cs.deb
```

V TubeHaus vyberte **Nastavení → Jazyk · Language → Čeština**. Pokud je čeština prvním podporovaným jazykem systému a v aplikaci ještě není uložená jiná volba, vybere se automaticky.

Po aktualizaci stáhněte originální `.deb` a znovu spusťte oba příkazy s názvem nové verze. Příkaz sestavení originál nemění, nepotřebuje správce a nepřepisuje existující výstup. Pro nové sestavení do stejné složky přidejte například `-o ./tubehaus-cs-nove.deb`. Pokud obě vydání mají v balíku shodné interní číslo verze a APT hlásí, že verzi už máte, použijte `sudo apt install --reinstall ./tubehaus-cs-nove.deb`.

Balík používá stejné jméno a závislosti jako originál, s místním dodatkem `+cs1` k verzi. Aktualizace instalovaná přímo z originálu může češtinu nahradit. Chcete-li používat češtinu i po aktualizaci, instalujte vždy výsledek sestavení. Návrat ke stejné originální verzi: `sudo apt install --allow-downgrades ./TubeHaus-desktop-4.0.0-dev-linux-x64.deb`.

Sestavení se při změně rozložení souborů nebo míst pro registraci jazyka zastaví s chybou. Pokud přibudou jen nové texty, nástroj vypíše pokrytí a TubeHaus použije pro chybějící položky běžný anglický překlad.

## Slovník a vlastní úpravy

- `--dictionary ./vlastni-cs.js` dává u shodných klíčů přednost vašemu překladu. Vezme také JSON objekt ve formátu `{"původní klíč":"český překlad"}`. Pro JS použijte formát souboru [cs.js](../cs.js): `export default {`, jedna položka na řádek s dvojitými uvozovkami, a `};`. Klíče se musí shodovat s anglickým slovníkem nové verze. Parametry jako `{0}` musí zůstat zachované.
- `--patch /cesta/uprava.patch` přidá samostatnou úpravu po lokalizaci (vyžaduje Git). Cesty v běžném Git diffu `a/web/…` a `b/web/…` jsou relativní ke kořeni aplikace `usr/lib/tubehaus-next`. Při více volbách `--patch` rozhoduje jejich pořadí. Pokud některý patch nesedí na nové soubory, výstupní balík se nevytvoří.
- Server a desktop mají vlastní soubory rozhraní. Společný slovník sjednotí překlady, ale sám nepropojí účty, historii ani funkční úpravy z Dockeru. Pro portování konkrétní funkce bude potřeba porovnat její soubory a případná volání serveru s cílovou verzí desktopu.
