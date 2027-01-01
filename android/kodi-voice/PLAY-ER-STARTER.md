<!-- coderabbit-ai-generated:v1 -->

# PLAY.ER v aplikaci VOICER

Ověřeno ve zdroji `plugin.video.play_er.zip` na revizi [5401e998](https://github.com/jirinajezikova-crypto/REPO/tree/5401e99819cc20348c60be2233b7dc2a3104b547). Některé položky nemusejí existovat ve starších verzích doplňku.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:5f42d3a20edcd302e66d643afbf03cedf3ad2a6402900d80f4d60f764d75626e -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:2218bdf1fb88023a14ecad3ef93382e25e33a42c1baac178c3881021b0fa9964 -->

| Oblast | Co lze udělat z VOICERu |
| --- | --- |
| PLAY-BACK | Přečíst místní historii a najít poslední rozpoznaný film v načtené části historie. Záznam neověřuje dokoukání. |
| PLAY-MOVIE / PLAY-SHOW | Zobrazit doporučené filmy nebo seriály podle historie přehrávání. |
| WATCH-LATER | Načíst seznam či doporučení z něj a přidat konkrétní film nebo seriál. Pro přidání je nutný výsledek z PLAY.ER s ID TMDb. |
| STARTER | Otevřít hlavní nabídku a používat jednotlivé navigační povely. `settings.xml` nabízí také podnabídky pro přehrávač, systém, nastavení, poskytovatele, nástroje, mezipaměť, streamy, přihlašování a diagnostiku. VOICER neposkytuje přímé povely pro shell, mazání, reset knihovny ani odesílání diagnostiky. |
| Klipy | Otevřít editor během přehrávání nebo nabídku uložených klipů. Nastavení značek, uložení a export používají ovládací prvky PLAY.ER na TV. Hlasový požadavek typu „vystřihni od 1:20 do 1:40“ zatím není podporovaný. |
| BROADCAST | Otevřít složku komunitního sdílení titulů a klipů. Pro odeslání titulu ručně použij jeho kontextovou akci v PLAY.ER, která při povoleném sdílení odesílá přímo na server. Odeslání klipu spusť v knihovně klipů a potvrď v dialogu PLAY.ER; upozorňuje i na možné doručení přes Telegram. VOICER nic přímo neodesílá. |
| Telegram | Povely jako „Otevři odeslání klipu na Telegram“ otevřou přímo dialog PLAY.ER. Vyber klip na TV a potvrď odeslání do chatu nastaveného v PLAY.ER. VOICER do dialogu neposílá cestu k souboru ani nepotvrzuje odeslání. |

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->