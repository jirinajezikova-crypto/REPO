package uk.south_fork.voicer;

enum VoiceProvider {
    GEMINI("Gemini"),
    GROK("Grok");

    final String title;

    VoiceProvider(String title) { this.title = title; }

    static VoiceProvider read(String value) {
        return GROK.name().equals(value) ? GROK : GEMINI;
    }

    String modelName(int geminiModel) {
        return this == GROK ? GrokProtocol.MODEL : LiveProtocol.MODELS[geminiModel];
    }
}
