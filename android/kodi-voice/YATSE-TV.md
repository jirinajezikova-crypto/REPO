<!-- coderabbit-ai-generated:v1 -->

# Yatse, Samsung a TV program ve VOICERu

## Hudba do telefonu

1. V Kodi nastav v TUBE.ER funkci **HUDBA: YATSE CONNECT** a přidej její síťový zdroj do zdrojů hudby. Telefon musí mít k této adrese přístup.
2. Spusť v Kodi jednu skladbu z tohoto zdroje. Ve VOICERu řekni „Pošli to do telefonu“.
3. VOICER požádá Yatse s Unlockerem o nastavení místního přehrávače a přehrání skladby. Kodi přitom pokračuje. Pozice ani fronta se nepřenášejí; Yatse dostane jednu skladbu od začátku.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:f40004d963bb8030afd4855ccca00286e836b27693c00a8942abfe45c49721cc -->

Po předání zkus „Najdi mi v telefonu hudbu od Daft Punk“, „Otevři oblíbené“ nebo „Pusť tu druhou“. VOICER v rozhovoru prochází stejný katalog **HUDBA: YATSE CONNECT** přes existující TUBE.ER bridge. Posílá do Yatse jen vybranou skladbu; kvůli dalšímu poslechu na telefonu nic nespouští v Kodi. Hledání v telefonu lze použít i bez předchozího přenosu z Kodi.

Odesílání je omezené na platné audio adresy ze síťového zdroje TUBE.ER s cestou `/tubeer-audio/`. Běžné video, jiný zvukový soubor nebo expirovaný odkaz se nepředá. TUBE.ER má samostatný přenos s pozicí a frontou pro spárovaného příjemce Android Connect, který není součástí cesty přes Yatse.

<!-- /coderabbit-ai-generated:v1 -->

## Přepínání centra v Yatse

Zanes do nastavení VOICERu **ID centra Kodi v Yatse** a **ID centra Samsung v Yatse**. ID uvidíš u hostitelů v Yatse. Samsung v Yatse používá typ Kodi a adresu Docker mostu, obvykle s portem `58082`, ne adresu TV. Pak zkus „Přepni Yatse na Samsung“ nebo „Přepni Yatse na Kodi“.

Povel požádá Yatse o výběr centra a jeho výchozího přehrávače. Adresa Kodi ve VOICERu se nemění. Yatse neposílá těmto povelům potvrzení o přehrávání. [Rozhraní Yatse](https://yatse.tv/wiki/yatse-api) · [Most TIZEN.ER](https://github.com/jirinajezikova-crypto/REPO/blob/5401e99819cc20348c60be2233b7dc2a3104b547/TIZEN-EPG/YATSE.md)

## TV program

- „Co je teď v televizi?“ načte program PVR z Kodi. „Co teď dávají na ČT2?“ omezí výběr na stanici.
- „Co teď dávají na Samsungu?“ použije volitelnou **Adresu mostu Samsung** v nastavení VOICERu. Adresu zadej ve tvaru `http://192.168.1.20:58082`, podle své instalace.
- „Co bys mi doporučil a o čem to je?“ použije aktuální program a dostupný popis. „Přepni na to“ přepne na stanici z posledního seznamu na stejném zařízení.

Zdrojem je TV program PVR v Kodi nebo v mostu. Pokud stanice nemá údaje o pořadu, VOICER stále může stanici nabídnout, ale nemá z čeho ověřit její aktuální program.