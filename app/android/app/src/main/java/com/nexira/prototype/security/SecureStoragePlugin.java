package com.nexira.prototype.security;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "NexiraSecureStorage")
public class SecureStoragePlugin extends Plugin {
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String KEY_ALIAS = "com.nexira.prototype.session.v1";
    private static final String PREFS = "nexira_secure_session_v1";
    private static final String RECORD_VERSION_PREFIX = "v2:";
    private static final String AAD_NAMESPACE = "com.nexira.prototype|secure-storage|v2";
    private static final int IV_LENGTH = 12;
    private static final int TAG_LENGTH_BITS = 128;
    private static final int MAX_VALUE_LENGTH = 8192;
    private static final int MAX_PLAINTEXT_BYTES = MAX_VALUE_LENGTH * 3;
    private static final int MAX_ENCODED_RECORD_LENGTH = RECORD_VERSION_PREFIX.length()
        + (((MAX_PLAINTEXT_BYTES + IV_LENGTH + 16 + 2) / 3) * 4);
    private static final Object STORAGE_LOCK = new Object();

    private boolean isAllowedKey(String key) {
        return "nexira.session.state.v1".equals(key)
            || "nexira.session.refresh.v1".equals(key);
    }

    private SecretKey getOrCreateKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance(KEYSTORE);
        keyStore.load(null);
        java.security.Key existing = keyStore.getKey(KEY_ALIAS, null);
        if (existing instanceof SecretKey) return (SecretKey) existing;

        KeyGenerator generator = KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES, KEYSTORE
        );
        generator.init(new KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .setKeySize(256)
            .build());
        return generator.generateKey();
    }

    private byte[] associatedData(String storageKey) {
        String value = AAD_NAMESPACE + "|" + PREFS + "|" + storageKey;
        return value.getBytes(StandardCharsets.UTF_8);
    }

    private String encrypt(String plainText, String storageKey) throws Exception {
        byte[] plainBytes = plainText.getBytes(StandardCharsets.UTF_8);
        if (plainBytes.length > MAX_PLAINTEXT_BYTES) {
            throw new IllegalArgumentException("Secure storage value is too large.");
        }

        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        // Android Keystore generates the nonce while randomized encryption is required.
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
        cipher.updateAAD(associatedData(storageKey));
        byte[] iv = cipher.getIV();
        if (iv == null || iv.length != IV_LENGTH) {
            throw new IllegalStateException("Android Keystore returned an invalid AES-GCM IV.");
        }

        byte[] encrypted = cipher.doFinal(plainBytes);
        ByteBuffer buffer = ByteBuffer.allocate(iv.length + encrypted.length);
        buffer.put(iv);
        buffer.put(encrypted);
        return RECORD_VERSION_PREFIX + Base64.encodeToString(buffer.array(), Base64.NO_WRAP);
    }

    private String decrypt(String encoded, String storageKey) throws Exception {
        if (encoded == null || encoded.length() > MAX_ENCODED_RECORD_LENGTH) {
            throw new SecurityException("Invalid secure record.");
        }

        boolean hasAssociatedData = encoded.startsWith(RECORD_VERSION_PREFIX);
        if (!hasAssociatedData && encoded.indexOf(':') >= 0) {
            throw new SecurityException("Unsupported secure record version.");
        }

        String payload = hasAssociatedData
            ? encoded.substring(RECORD_VERSION_PREFIX.length())
            : encoded;
        byte[] packed = Base64.decode(payload, Base64.NO_WRAP);
        // A valid empty plaintext still contains a 12-byte IV and 16-byte GCM tag.
        if (packed.length < IV_LENGTH + 16 || packed.length > MAX_PLAINTEXT_BYTES + IV_LENGTH + 16) {
            throw new SecurityException("Invalid secure record.");
        }

        ByteBuffer buffer = ByteBuffer.wrap(packed);
        byte[] iv = new byte[IV_LENGTH];
        buffer.get(iv);
        byte[] encrypted = new byte[buffer.remaining()];
        buffer.get(encrypted);

        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), new GCMParameterSpec(TAG_LENGTH_BITS, iv));
        if (hasAssociatedData) {
            cipher.updateAAD(associatedData(storageKey));
        }
        return new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8);
    }

    @PluginMethod
    public void get(PluginCall call) {
        String key = call.getString("key");
        if (!isAllowedKey(key)) { call.reject("Unsupported secure storage key."); return; }

        try {
            synchronized (STORAGE_LOCK) {
                android.content.SharedPreferences preferences =
                    getContext().getSharedPreferences(PREFS, 0);
                String record = preferences.getString(key, null);
                if (record == null) {
                    JSObject result = new JSObject();
                    result.put("value", JSObject.NULL);
                    call.resolve(result);
                    return;
                }

                String value = decrypt(record, key);
                // Records written before v2 did not carry AAD. Migrate them on first
                // successful read so subsequent reads are bound to their logical key.
                if (!record.startsWith(RECORD_VERSION_PREFIX)) {
                    boolean migrated = preferences.edit().putString(key, encrypt(value, key)).commit();
                    if (!migrated) {
                        throw new IllegalStateException("Legacy secure record migration failed.");
                    }
                }

                JSObject result = new JSObject();
                result.put("value", value);
                call.resolve(result);
            }
        } catch (Exception error) {
            call.reject("Secure storage read failed.", "SECURE_STORAGE_READ_FAILED", error);
        }
    }

    @PluginMethod
    public void set(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (!isAllowedKey(key) || value == null || value.length() > MAX_VALUE_LENGTH) {
            call.reject("Unsupported secure storage key or invalid value."); return;
        }

        try {
            synchronized (STORAGE_LOCK) {
                boolean saved = getContext().getSharedPreferences(PREFS, 0)
                    .edit().putString(key, encrypt(value, key)).commit();
                if (!saved) throw new IllegalStateException("Secure record could not be committed.");
            }
            call.resolve();
        } catch (Exception error) {
            call.reject("Secure storage write failed.", "SECURE_STORAGE_WRITE_FAILED", error);
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String key = call.getString("key");
        if (!isAllowedKey(key)) { call.reject("Unsupported secure storage key."); return; }

        try {
            synchronized (STORAGE_LOCK) {
                boolean saved = getContext().getSharedPreferences(PREFS, 0).edit().remove(key).commit();
                if (!saved) throw new IllegalStateException("Secure record could not be removed.");
            }
            call.resolve();
        } catch (Exception error) {
            call.reject("Secure storage removal failed.", "SECURE_STORAGE_REMOVE_FAILED", error);
        }
    }
}
