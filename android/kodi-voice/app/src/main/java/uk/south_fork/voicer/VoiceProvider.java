package uk.south_fork.voicer;

enum VoiceProvider {
    GEMINI("Gemini"),
    GROK("Grok"),
    GROQ("Groq");

    final String title;

    VoiceProvider(String title) { this.title = title; }

    static VoiceProvider read(String value) {
        if (GROK.name().equals(value)) return GROK;
        if (GROQ.name().equals(value)) return GROQ;
        return GEMINI;
    }

}
