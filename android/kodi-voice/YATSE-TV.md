<!-- coderabbit-ai-generated:v1 -->

# Yatse, Samsung a TV program ve VOICERu

## Hudba do telefonu

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:9993bab91a70e69f103046f0f2a494e6f6e5a5461b725ac51134ec766ec390a1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:a1fdb8b2d8398bf556a13d1d3051378165741c4cc21f583b804c354b66d9f377 -->

1. V Kodi nastav v TUBE.ER funkci **HUDBA: YATSE CONNECT** a přidej její síťový zdroj do zdrojů hudby. Telefon musí mít k této adrese přístup.
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:74a0ed176ea6a1e86307f76a089a40ac575abc02f2987a32db9c0568f766d280 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:ebc0248a50f5f6effa38b9bad691cb9755c3b9c570543bfb9a79ddd825c29fe5 -->

2. V Yatse vyber Kodi jako aktuální mediální centrum; VOICER toto nastavení zatím neumí ověřit. Při přehrávání hudby řekni „Pokračuj na telefonu“ nebo „Přenes frontu do telefonu“. VOICER ověří, že položky přehrávané fronty mají platné adresy registrovaného zdroje YATSE CONNECT, a požádá Yatse o její přenos.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->
3. Pro změnu bez přenosu řekni „Přepni přehrávač Yatse na telefon bez fronty“. „Přepni výstup na výchozí přehrávač bez fronty“ vybere výchozí přehrávač aktuálního mediálního centra. U nejasného zadání se VOICER doptá.

Yatse 12.0.0 používá při přenosu nedokumentovaný parametr `MIGRATE`. Uživatel ověřil jeho předání fronty do telefonu pomocí ADB. Odeslání povelu ve VOICERu není samo o sobě potvrzením dokončení; pozici ani zastavení Kodi v aplikaci neověřujeme. Smíšenou, neúplnou nebo nedostupnou frontu VOICER nepřenáší. Zpětný přenos na výchozí přehrávač zatím není ověřený.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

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