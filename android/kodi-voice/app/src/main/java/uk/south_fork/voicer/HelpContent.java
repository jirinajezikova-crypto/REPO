package uk.south_fork.voicer;

final class HelpContent {
    private HelpContent() {}

    static final String TEXT = """
            ZAČÍNÁME

            Telefon a Kodi připoj ke stejné domácí síti. V Kodi zapni vzdálené ovládání přes HTTP. V Nastavení VOICERu vyplň klíč Gemini API a u každého používaného Kodi adresu a případné přihlášení; spojení můžeš jednotlivě ověřit. Nepoužívané profily vypni.

            GEMINI A KVÓTY

            Klíč získáš v Google AI Studiu. Na výběr jsou Gemini Live 1 a Gemini 4 Live; Google u obou uvádí bezplatnou úroveň, dostupnost a skutečné limity závisejí na projektu. Modely se nepřepínají automaticky a jiný model nemusí mít dostupnou samostatnou kvótu. Gemini Live používá kvótu projektu: limity se liší podle modelu a účtu. Hlas, text, historie rozhovoru, nástroje a vyšší úroveň přemýšlení spotřebovávají prostředky. Vyhledávání Google může mít samostatné limity. Aktuální limit a využití zjistíš v AI Studiu; číslo zobrazené v rozhovoru je poslední údaj od Gemini, nikoliv zbývající kvóta.

            https://aistudio.google.com/rate-limit
            https://ai.google.dev/gemini-api/docs/pricing
            https://ai.google.dev/gemini-api/docs/rate-limits

            Po chybě limitu chvíli počkej nebo zkontroluj kvótu projektu. Tlačítko Místní ovládání Kodi v Rozhovoru otevře místní povely. Na vybraném Kodi můžeš říct či napsat „nastav hlasitost na 30“ nebo „posuň o 2 minuty zpět“. Mluvené povely vyžadují místní rozpoznávání češtiny v Androidu. Nevyžaduje Gemini API, telefon a Kodi ale musí být propojené. Nový klíč ve stejném projektu nezvyšuje kvótu. V Nastavení může mít každý člen rodiny svůj profil Gemini. Před novým rozhovorem vyber svůj profil a ulož nastavení. V nastavení lze zapnout ukončení rozhovoru po dvou minutách bez rozpoznané řeči a odpovědi. Aktivní hlasové spojení může účtovat i ticho; samotné čekání na oslovení Gemini nepoužívá.

            GROK (xAI)

            V Nastavení vyber Grok (xAI), vyplň vlastní klíč xAI API a ulož nastavení. Při použití Groku se zvuk, text a výsledky potřebné pro odpověď posílají xAI. U Groku můžeš zvolit model, hlas, rychlost řeči a přemýšlení. Hlasové API může být zpoplatněné. Čeština u hlasu Grok není zaručená; můžeš poslat text česky. Přehled tokenů zobrazuje pomlčky, pokud poskytovatel počty nedodá.

            GROQ

            Vyber Groq a zadej klíč z console.groq.com do pole Klíč Groq API. Po domluvení VOICER odešle nahranou větu k přepisu přes Whisper a text zpracuje jazykový model Groq. Odpověď přečte český hlas Androidu; musí být v telefonu dostupný. Rozhovor běží po větách a čekání na „Hey Jarvis“ zůstává místní. Groq má vlastní limity a klíč není zaměnitelný s xAI. Ukázka hlasu u Groqu používá hlas telefonu bez volání Groq. Přenos textu a výsledků vybraných povelů do Groq vyžaduje internet.

            ZAPLACENÉ SLUŽBY A SOUKROMÍ

            Gemini API a aplikace Gemini jsou oddělené služby. Předplatné aplikace automaticky nezaručuje kvótu API. Ceník a limity závisejí na projektu. Při rozhovoru posílá VOICER Gemini hlas, text a výsledky potřebných dotazů. Neodesílej svůj API klíč jiným lidem.

            HLAS A PROBUZENÍ

            V Nastavení vyber hlas, hlasitost, délku odpovědi a styl. „Vyzkoušet hlas“ přehraje ukázku. U Gemini a Groku používá API; u Groqu používá český hlas Androidu bez volání Groq. Dlaždice, widget nebo zkratka umí spustit rozhovor. Pro pokračování po zamčení zapni režim na pozadí a povol oznámení.

            Experimentální „Čekat na Hey Jarvis“ spusť v otevřené aplikaci. Čekání pokračuje i po odebrání VOICERu z přehledu aplikací. Zastavíš ho tlačítkem Ukončit v oznámení. Po vynuceném zastavení Androidem je třeba čekání zapnout znovu. Fráze se rozpoznává v telefonu; po pípnutí řekni požadavek. Rozhovor pak běží až do ukončení. V Nastavení lze zapnout opětovné čekání po dvou minutách bez řeči a odpovědi. Po chybě spojení se čekání samo znovu nezapíná; oznámení zobrazí důvod. Před aktivací neodchází zvuk do Gemini. Trvalé poslouchání a běh na pozadí mohou znatelně vybíjet baterii. Probuzení a přenos mikrofonu závisejí na zařízení.

            KODI, YATSE A DOPLŇKY

            Pro hledání a přehrávání musí být na Kodi nainstalované a nastavené příslušné doplňky PLAY.ER, TUBE.ER nebo IPTV.ER. Osobní nabídky Traktu vyžadují přihlášení v PLAY.ER. V PLAY.ER můžeš požádat o trailer k vybranému filmu, další filmy z kolekce nebo o přidání filmu do oblíbených na TMDb. V TUBE.ER zkus „ukaž místní playlisty“ nebo „přehraj první playlist náhodně“. Povel „ulož to na později v TUBE.ER“ potřebuje vybrané video a TUBEHAUS. NAS hudbu musí mít vybrané Kodi ve své hudební knihovně.

            Pro přepínání center Yatse zadej v profilech jejich číselná ID z Yatse. Přenos hudby do telefonu je určen pro ověřenou frontu YATSE CONNECT; předem zvol stejné Kodi v Yatse i VOICERu. Úspěšné odeslání povelu nemusí potvrdit přehrávání.

            Údaje o funkcích a příklady najdeš také v README projektu:
            https://github.com/jirinajezikova-crypto/REPO/tree/coderabbit/gemini-kodi-voice-integration/3ef5b4bf/android/kodi-voice
            """;
}
