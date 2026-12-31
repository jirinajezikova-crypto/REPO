<!-- coderabbit-ai-generated:v1 -->

# Sestavení a podpis balíčku TIZEN.ER

Hotový nepodepsaný balíček je ve složce [packages](../packages/). Obsahuje části IPTV.ER, PLAY.ER i TubeHaus. Nový balíček lze ze stejného zdrojového kódu reprodukovat příkazem:

```sh
python3 tools/build_wgt.py --out-dir ./packages
```

Před sestavením případně upravte adresu svého serveru v `TIZEN.ER/lan.js`. Párovací klíč mostu TubeHaus se zadává až v TV; soubor s účtem serveru ani místní nastavení se do balíčku nepřidávají.

## Instalace na Samsung TV

Balíček s příponou `-unsigned.wgt` je určený k podpisu. Rozbalte jej do samostatné složky a pomocí Tizen Studio nebo jeho CLI vytvořte podepsaný balíček z rozbalených souborů. Například s již nastaveným profilem `MujProfil`:

```sh
tizen package -t wgt -s MujProfil -- /cesta/k/rozbalenemu/widgetu
```

Pro aktualizaci již nainstalované aplikace použijte stejný autorský certifikát jako při předchozím sestavení a Samsung distribuční certifikát pro cílovou TV. Pokyny: [Samsung Certificate Manager](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/creating-certificates.html), [příkazová řádka Tizen Studio](https://developer.samsung.com/smarttv/develop/getting-started/using-sdk/command-line-interface.html).
