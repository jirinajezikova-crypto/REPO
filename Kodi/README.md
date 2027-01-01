<!-- coderabbit-ai-generated:v1 -->

# IPTV.ER pro Kodi

Samostatný doplněk založený na `plugin.video.iptv_er.zip` z hlavní větve (10.10.01). Zachovává stejné ID doplňku, profil, oblíbené, historii a nastavení IPTV Simple. Nepotřebuje server TIZEN-EPG.

## Verze 10.10.02

- Deset log českých a slovenských stanic je přibaleno jako PNG. Původní adresy SVG jsou v `plugin.video.iptv_er/resources/media/stations/sources.json`. Po stažení platného loga ze zdroje má stažené logo přednost.
- Po obnově katalogu si doplněk uchová až tři další adresy loga pro stejnou stanici. Pokud služba nemůže načíst první obrázek, zkusí další. Pro stanice bez použitelného loga se stále použije karta s názvem.
- V Kodi nainstaluj nový ZIP přes **Doplňky → Instalovat ze souboru ZIP**. Pro okamžitou obnovu automatického exportu vyber v IPTV.ER **PVR · LIVE TV → OBNOVIT PVR PLAYLIST A EPG**. Widgety načtou nové logo po další obnově seznamu.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:5b73bf7369297e4a0f49113cf86be40020aea2d4c03c296917180414a5ef356a -->

## Verze 10.10.03

Přibalený playlist NOVA TV lze zapnout nebo vypnout v **Nastavení → Katalog → Playlist NOVA TV**. Je zapnutý při instalaci. Stanice se přidají do českého katalogu; existující stanice získají další stream a uchovají své oblíbené i historii.

Pokud je zapnutá automatická aktualizace PVR, doplněk po změně nastavení aktualizuje také playlist IPTV Simple. Při vypnuté automatické aktualizaci použij **PVR · LIVE TV → OBNOVIT PVR PLAYLIST A EPG**. Po obnovení znovu načti TV stanice v Kodi či Yatse.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:1bf07effbe44a43d77abe8b88e8290c49ea4d8ace7e2710d9c46b44ecce15147 -->

## Verze 10.10.05

Při vypnutí NOVA TV se automaticky aktualizuje existující export IPTV Simple i tehdy, pokud tím zmizí poslední stanice. Po opětovném zapnutí se do exportu vrátí. Při vypnuté automatické aktualizaci použij ruční obnovu PVR.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:f2803e5b176d55efd348f8fc66c811c1cbeb9ed86df16748bdf28597ebe069f7 -->

## Verze 10.10.06

Ruční obnova PVR aktualizuje playlist i tehdy, když po vypnutí NOVA TV nezůstala žádná stanice a automatická obnova je vypnutá.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:375a91a14ae8a5cbfa99b6ab69e1c27dc3e90c6979d6d0b491a6d2b0ca400bf0 -->

## Verze 10.10.07

Pokud nelze IPTV Simple obnovit během přehrávání, doplněk obnovu zaznamená a po skončení přehrávání ji zkusí znovu. Instance sledující místní soubory není nutné restartovat.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:60a310de7a9f58bf550335a8e6866fc58a11c3f928f57e7cd5e2f6b07f7fea51 -->

## Verze 10.10.08

Import XMLTV vynechává pořady bez názvu. Pokud zdroj neobsahuje žádný pojmenovaný pořad, uložený TV program se nepřepíše.

## Sestavení a ověření

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

Z kořene repozitáře spusť `python3 tools/build_kodi_addon.py --out-dir packages` a `python3 -B -m unittest discover -s Kodi/tests`. Testy používají lokální SQLite a simulované Kodi API.