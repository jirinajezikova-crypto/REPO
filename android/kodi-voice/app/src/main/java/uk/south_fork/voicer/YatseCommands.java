package uk.south_fork.voicer;

import java.util.regex.Pattern;
import okhttp3.HttpUrl;

final class YatseCommands {
    private static final Pattern AUDIO = Pattern.compile(
            "/tubeer-audio/([0-9]{5})/([0-9]{10})/[a-f0-9]{64}/(?:\\1-)?[A-Za-z0-9_-]{11}\\.m4a");

    private YatseCommands() {}

    static boolean isConnectAudio(HttpUrl link, long now) {
        if (link == null || !link.username().isEmpty() || !link.password().isEmpty()
                || link.query() != null || link.fragment() != null) return false;
        String host = link.host();
        if (host.equals("localhost") || host.endsWith(".localhost") || host.startsWith("127.")
                || host.startsWith("0.") || host.equals("::") || host.equals("::1")) return false;
        var match = AUDIO.matcher(link.encodedPath());
        if (!match.matches()) return false;
        long expires = Long.parseLong(match.group(2));
        return expires > now && expires <= now + 86_400;
    }

    static boolean isConnectSource(HttpUrl audio, String candidate) {
        HttpUrl source = HttpUrl.parse(candidate);
        return source != null && source.scheme().equals(audio.scheme())
                && source.host().equals(audio.host()) && source.port() == audio.port()
                && source.query() == null && source.fragment() == null && source.username().isEmpty()
                && source.password().isEmpty()
                && (source.encodedPath().equals("/tubeer-audio/") || source.encodedPath().equals("/tubeer-audio"));
    }
}
