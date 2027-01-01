<!-- coderabbit-ai-generated:v1 -->

# ZMRD|HAUS

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:4a00fc7e6cc4c1b9d3ea9e05233367311598b240c7536e99f3bca4ee6092772d -->

- [Instalace TV, serveru TIZEN-EPG, Yatse, Kodi a doplňků Chrome](INSTALACE.md)
- [Instalační balíčky](packages/)
- [TubeHaus na Samsung TV a odesílání z Androidu](TIZEN-EPG/TUBEHAUS.md)
- [Ovládání TIZEN.ER přes Yatse](TIZEN-EPG/YATSE.md)

## Kontrola instalačního ZIPu Redirectoru

Před zveřejněním spusť z kořene repozitáře (v příkladu nahraď verzi aktuálním číslem):

```sh
python3 tools/check_redirector_zip.py packages/ZMRD-HAUS-Redirector-1.5.5.zip
```

Kontrola porovná ZIP se zdrojovými soubory a spustí testy Node.js nad rozbaleným doplňkem, včetně otevření nabídky CONNECT.

<!-- /coderabbit-ai-generated:v1 -->
