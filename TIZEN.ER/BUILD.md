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

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:b3de6925c04eb5bc4fc4a5e5ea36498fca1351a7d88066e3730f744afd8bd7bb -->

## Rychlé spuštění na TV

- **Z ovladače:** pokud Smart Hub nabízí u TIZEN.ER volbu **Přidat na domovskou obrazovku**, připněte si aplikaci na lištu a spouštějte ji přes **Home**. Na některých modelech se nabídka otevírá v **Aplikace → Nastavení**. Viz [návod Samsungu ke správě aplikací](https://www.samsung.com/us/support/answer/ANS00062169/). Nabídka u aplikací instalovaných přes Apps2Samsung se může lišit.
- **Po zapnutí:** pokud má TV volbu **Automaticky spustit poslední aplikaci**, zapněte ji. Otevřete TIZEN.ER, vypněte TV do pohotovostního režimu bez opuštění aplikace a znovu ji zapněte. Ověřte, zda se aplikace znovu objeví a zda webový ovladač na adrese serveru `/remote` po připojení zobrazí její aktivní sekci. Podporu tohoto postupu pro konkrétní Samsung s Tizen 2.3 je potřeba vyzkoušet.
- **Z telefonu:** Yatse i `/remote` ovládají otevřenou TIZEN.ER. Hostitel v Yatse je server EPG, takže dostupný hostitel sám o sobě nepotvrzuje, že aplikace na TV běží. Pokud `/remote` čeká na TV, otevřete TIZEN.ER na televizi. Tato integrace aplikaci na dálku nespouští.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:c3b0b7f174ec97c3e06ab217bc54c96fb6926a4a49565f67105f07ce470a1719 -->

### Zkušební varianta Samsung ticker

Vedle běžného balíčku je k dispozici nepodepsaný WGT s příponou `-ticker-unsigned.wgt`. Obsahuje kategorii `http://samsung.com/category/ticker`. Podle [dobové zprávy vývojáře](https://stackoverflow.com/questions/38430513/is-it-possible-to-create-ticker-application-on-tizen-tv-web-project) mohl ticker fungovat v režimu vývojáře, ale při kontrole pro obchod Smart Hub mohl být odmítnut. Automatický start s Apps2Samsung na konkrétní TV nebyl ověřen.

1. Zkušební WGT nainstalujte přes Apps2Samsung. Má stejné ID aplikace a při použití stejného autorského certifikátu cílí na stávající instalaci.
2. V nastavení TV hledejte volbu automatického spuštění tickeru. Pokud ji televizor nabízí, vyberte TIZEN.ER a vyzkoušejte zapnutí z pohotovostního režimu. Pro ověření sledujte obrazovku TV a stav na `/remote`.
3. Pokud volba chybí nebo varianta nefunguje, použijte běžný WGT. Ten ticker neobsahuje.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:4cbe71327af982ffa2efeafb3a1a47d5b0716528eaee858a0efee7baa686f801 -->

Zkušební WGT můžete stáhnout samostatně nebo v ZIPu označeném `-ticker-server-`. ZIP rozbalte do samostatné složky, aby se nepřepsal ukazatel `app/WIDGET.txt` běžného balíčku. Pro TubeHaus použijte párování z tohoto ZIPu podle jeho `README.md`; osobní WGT si kategorii ticker ponechá. Serverové soubory obou variant jsou stejné. Pokud už máte server ze stejného vydání, kvůli tickeru jej nemusíte znovu nasazovat.

Zkušební variantu sestavíte příkazem:

```sh
python3 tools/build_wgt.py --out-dir ./packages --ticker
python3 tools/build_release.py --out-dir ./packages --ticker
```

<!-- /coderabbit-ai-generated:v1 -->

## Sestavení v Tizen Studio

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

Alternativně můžete nepodepsaný balíček rozbalit do samostatné složky a podepsat jej vlastním profilem:

```sh
tizen package -t wgt -s MujProfil -- /cesta/k/rozbalenemu/widgetu
```

Pro aktualizaci již nainstalované aplikace použijte stejný autorský certifikát jako při předchozím sestavení. Pokyny: [Samsung Certificate Manager](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/creating-certificates.html), [příkazová řádka Tizen Studio](https://developer.samsung.com/smarttv/develop/getting-started/using-sdk/command-line-interface.html).

<!-- /coderabbit-ai-generated:v1 -->
