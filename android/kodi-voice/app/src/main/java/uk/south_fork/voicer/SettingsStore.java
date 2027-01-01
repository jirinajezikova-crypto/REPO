package uk.south_fork.voicer;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

final class SettingsStore {
    private static final String ENTRY = "voicer-settings-v1";
    private final android.content.SharedPreferences preferences;

    SettingsStore(Context context) {
        preferences = context.getSharedPreferences("voicer_config", Context.MODE_PRIVATE);
    }

    JSONObject read() throws Exception {
        String sealed = preferences.getString(ENTRY, null);
        if (sealed == null) return new JSONObject();
        String[] parts = sealed.split(":", -1);
        if (parts.length != 2) throw new IllegalArgumentException("Neplatný formát nastavení");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
        return new JSONObject(new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8));
    }

    void save(JSONObject config) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key(true));
        byte[] content = cipher.doFinal(config.toString().getBytes(StandardCharsets.UTF_8));
        preferences.edit().putString(ENTRY, Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP)
                + ":" + Base64.encodeToString(content, Base64.NO_WRAP)).apply();
    }

    private SecretKey key(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.getKey(ENTRY, null) instanceof SecretKey existing) return existing;
        if (!create) throw new IllegalStateException("Chybí klíč nastavení");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ENTRY, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }
}
