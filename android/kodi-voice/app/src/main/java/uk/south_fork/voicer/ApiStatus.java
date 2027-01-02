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
        if (quota(code, detail)) return "Gemini hlásí vyčerpaný limit. Zkontroluj kvótu vybraného projektu v AI Studiu; "
                + "můžeš použít Místní ovládání Kodi.";
        if (code == 0) return "Gemini se nepodařilo připojit. Zkontroluj internet a nastavení API.";
        return "Spojení s Gemini skončilo (kód " + code + "). Zkontroluj model, klíč a kvótu.";
    }

    static final String EMPTY_USAGE = layout("—", "—", "—", "—");

    static String usage(JSONObject data) {
        String input = count(data, "promptTokenCount");
        String output = count(data, "responseTokenCount");
        String thinking = count(data, "thoughtsTokenCount");
        String total = count(data, "totalTokenCount");
        return input == null && output == null && thinking == null && total == null
                ? "" : layout(input, output, thinking, total);
    }

    static String inlineUsage(String report) {
        return report.replace("\n", "    ").replace("   |   ", "    ")
                .replace("CELKEM", "TOTAL").replace("—", "----");
    }

    static String compactInlineUsage(String report) {
        return inlineUsage(report).replace("  :  ", ": ").replace("    ", "  ");
    }

    private static String layout(String input, String output, String thinking, String total) {
        return "VSTUP  :  " + value(input) + "   |   VÝSTUP  :  " + value(output)
                + "\nTHINK  :  " + value(thinking) + "   |   CELKEM  :  " + value(total);
    }

    private static String value(String count) { return count == null ? "—" : count; }

    private static String count(JSONObject data, String key) {
        if (!(data.opt(key) instanceof Number value)) return null;
        long count = value.longValue();
        if (count < 0 || count > Integer.MAX_VALUE || count != value.doubleValue()) return null;
        return String.format(Locale.ROOT, "%05d", count);
    }
}
