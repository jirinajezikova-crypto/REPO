<!-- coderabbit-ai-generated:v1 -->

# IPTV.ER pro Kodi

Samostatný doplněk založený na `plugin.video.iptv_er.zip` z hlavní větve (10.10.01). Zachovává stejné ID doplňku, profil, oblíbené, historii a nastavení IPTV Simple. Nepotřebuje server TIZEN-EPG.

## Verze 10.10.02

- Deset log českých a slovenských stanic je přibaleno jako PNG. Původní adresy SVG jsou v `plugin.video.iptv_er/resources/media/stations/sources.json`. Po stažení platného loga ze zdroje má stažené logo přednost.
- Po obnově katalogu si doplněk uchová až tři další adresy loga pro stejnou stanici. Pokud služba nemůže načíst první obrázek, zkusí další. Pro stanice bez použitelného loga se stále použije karta s názvem.
- V Kodi nainstaluj nový ZIP přes **Doplňky → Instalovat ze souboru ZIP**. Pro okamžitou obnovu automatického exportu vyber v IPTV.ER **PVR · LIVE TV → OBNOVIT PVR PLAYLIST A EPG**. Widgety načtou nové logo po další obnově seznamu.

## Sestavení a ověření

Z kořene repozitáře spusť `python3 tools/build_kodi_addon.py --out-dir packages` a `python3 -B -m unittest discover -s Kodi/tests`. Testy používají lokální SQLite a simulované Kodi API.