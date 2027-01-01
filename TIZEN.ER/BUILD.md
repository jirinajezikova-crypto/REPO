<!-- coderabbit-ai-generated:v1 -->

# Sestavení a podpis balíčku TIZEN.ER

Hotový nepodepsaný balíček je ve složce [packages](../packages/). Obsahuje části IPTV.ER, PLAY.ER i TubeHaus. Nový balíček lze ze stejného zdrojového kódu reprodukovat příkazem:

```sh
python3 tools/build_wgt.py --out-dir ./packages
```

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:1543ee71d37ddb7f18703554e270441f9e696e7baa900303c22b82c2e7e16d54 -->

Před sestavením případně upravte adresu svého serveru v `TIZEN.ER/lan.js`. Párovací klíč mostu TubeHaus se zadává až v TV; soubor s účtem serveru ani místní nastavení se do balíčku nepřidávají.

## Místní kontrola příjmu z Androidu

Z kořene zdrojového repozitáře spusťte:

```sh
python3 -m unittest discover -s ZMRD-TV/tests -p test_bridge_cast.py -v
```

Test potřebuje Node.js s funkcí `fetch`, FFmpeg s enkodérem H.264 `libx264` a ffprobe. Vytvoří krátké video ve složce s dočasnými soubory. Místní náhrada TubeHaus odešle hudební a video příkaz přes skutečný most ZMRD-TV; test zkontroluje vybraný stream, potvrzení z TV i Stop. ffprobe ověří samostatný AAC zvuk a H.264 se zvukem AAC. Přehrávač Samsung je simulovaný, takže test nenahrazuje zkoušku na televizi. Nevyžaduje účet ani přístup k vašemu serveru.

<!-- /coderabbit-ai-generated:v1 -->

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
