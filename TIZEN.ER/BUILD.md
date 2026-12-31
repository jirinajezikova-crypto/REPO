<!-- coderabbit-ai-generated:v1 -->

# Sestavení a podpis balíčku TIZEN.ER

Hotový nepodepsaný balíček je ve složce [packages](../packages/). Obsahuje části IPTV.ER, PLAY.ER i TubeHaus. Nový balíček lze ze stejného zdrojového kódu reprodukovat příkazem:

```sh
python3 tools/build_wgt.py --out-dir ./packages
```

Před sestavením případně upravte adresu svého serveru v `TIZEN.ER/lan.js`. Párovací klíč mostu TubeHaus se zadává až v TV; soubor s účtem serveru ani místní nastavení se do balíčku nepřidávají.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:81d445926897744bedd10f6733ac5ab94e8aeab7994218d7ad0d6738888c79ce -->

## Instalace pomocí Apps2Samsung

V Apps2Samsung vyberte svou TV a použijte instalaci vlastního souboru `.wgt`. Vyberte balíček s příponou `-unsigned.wgt` po rozbalení společného ZIPu. Apps2Samsung podle své [dokumentace](https://github.com/Apps2Samsung/Apps2Samsung#how-it-works) vytvoří certifikát a aplikaci při instalaci podepíše; řiďte se pokyny instalační aplikace. Při aktualizaci existující instalace záleží na použitém autorském certifikátu. Instalace na konkrétní TV Tizen 2.3 nebyla ověřena.

## Sestavení v Tizen Studio

Alternativně můžete nepodepsaný balíček rozbalit do samostatné složky a podepsat jej vlastním profilem:

```sh
tizen package -t wgt -s MujProfil -- /cesta/k/rozbalenemu/widgetu
```

Pro aktualizaci již nainstalované aplikace použijte stejný autorský certifikát jako při předchozím sestavení. Pokyny: [Samsung Certificate Manager](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/creating-certificates.html), [příkazová řádka Tizen Studio](https://developer.samsung.com/smarttv/develop/getting-started/using-sdk/command-line-interface.html).

<!-- /coderabbit-ai-generated:v1 -->
