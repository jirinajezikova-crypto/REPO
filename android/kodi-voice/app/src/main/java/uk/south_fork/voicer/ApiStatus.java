package uk.south_fork.voicer;

import java.util.Locale;
import org.json.JSONObject;

final class ApiStatus {
    private ApiStatus() {}

    static boolean quota(int code, String detail) {
        String text = detail == null ? "" : detail.substring(0, Math.min(detail.length(), 2000))
                .toLowerCase(Locale.ROOT);
        return code == 429 || text.contains("resource_exhausted") || text.contains("quota")
                || text.contains("rate limit") || text.contains("rate_limit");
    }

    static String error(int code, String detail) {
        if (quota(code, detail)) return "Gemini hlásí vyčerpaný limit. Zkontroluj kvótu v AI Studiu; "
                + "základní ovládání najdeš ve Volbách bez Gemini.";
        if (code == 0) return "Gemini se nepodařilo připojit. Zkontroluj internet a nastavení API.";
        return "Spojení s Gemini skončilo (kód " + code + "). Zkontroluj model, klíč a kvótu.";
    }

    static String usage(JSONObject data) {
        StringBuilder result = new StringBuilder();
        add(result, data, "promptTokenCount", "vstup");
        add(result, data, "responseTokenCount", "výstup");
        add(result, data, "thoughtsTokenCount", "přemýšlení");
        add(result, data, "totalTokenCount", "celkem");
        return result.length() == 0 ? "" : "Gemini uvedlo tokeny: " + result + ". Není to zbývající kvóta.";
    }

    private static void add(StringBuilder result, JSONObject data, String key, String label) {
        Object value = data.opt(key);
        if (!(value instanceof Number)) return;
        long count = ((Number) value).longValue();
        if (count < 0 || count > Integer.MAX_VALUE) return;
        if (result.length() > 0) result.append(", ");
        result.append(label).append(' ').append(count);
    }
}
