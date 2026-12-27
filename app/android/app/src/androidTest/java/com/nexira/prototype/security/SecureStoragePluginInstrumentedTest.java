package com.nexira.prototype.security;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;

import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.ext.junit.runners.AndroidJUnit4;

import com.getcapacitor.JSObject;
import com.getcapacitor.MessageHandler;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginResult;

import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.ArgumentCaptor;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.SecretKey;

@RunWith(AndroidJUnit4.class)
public class SecureStoragePluginInstrumentedTest {
    private static final String KEY_ALIAS = "com.nexira.prototype.session.v1";
    private static final String PREFS = "nexira_secure_session_v1";
    private static final String SESSION_KEY = "nexira.session.state.v1";
    private static final String REFRESH_KEY = "nexira.session.refresh.v1";
    private static final String RECORD_VERSION_PREFIX = "v2:";
    private static final String SESSION_VALUE =
        "{\"refreshToken\":\"abcdefghijklmnopqrstuvwxyz_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789\","
        + "\"pendingRefreshAttempt\":null,\"pendingGuestConversion\":null}";

    private Context context;

    private static final class ContextBoundPlugin extends SecureStoragePlugin {
        private final Context testContext;

        ContextBoundPlugin(Context context) {
            this.testContext = context;
        }

        @Override
        public Context getContext() {
            return testContext;
        }
    }

    @Before
    public void setUp() {
        context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().commit();
    }

    private PluginCall call(MessageHandler handler, String method, String key, String value) {
        JSObject data = new JSObject().put("key", key);
        if (value != null) data.put("value", value);
        return new PluginCall(
            handler, "NexiraSecureStorage", PluginCall.CALLBACK_ID_DANGLING, method, data
        );
    }

    private String store(String key, String value) {
        MessageHandler handler = mock(MessageHandler.class);
        PluginCall pluginCall = call(handler, "set", key, value);
        new ContextBoundPlugin(context).set(pluginCall);
        verify(handler).sendResponseMessage(eq(pluginCall), isNull(), isNull());
        verifyNoMoreInteractions(handler);
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(key, null);
    }

    private PluginResult readResult(String key) {
        MessageHandler handler = mock(MessageHandler.class);
        PluginCall pluginCall = call(handler, "get", key, null);
        new ContextBoundPlugin(context).get(pluginCall);
        ArgumentCaptor<PluginResult> result = ArgumentCaptor.forClass(PluginResult.class);
        verify(handler).sendResponseMessage(eq(pluginCall), result.capture(), isNull());
        verifyNoMoreInteractions(handler);
        return result.getValue();
    }

    private void assertReadRejected(String key) {
        PluginResult result = readResult(key);
        assertNotNull("Invalid or unauthenticated records must be rejected", result);
        assertFalse("Rejected reads must not return a value",
            new JSObject(result.toString()).has("value"));
    }

    private void assertOperationRejected(String method, String key, String value) {
        MessageHandler handler = mock(MessageHandler.class);
        PluginCall pluginCall = call(handler, method, key, value);
        ContextBoundPlugin plugin = new ContextBoundPlugin(context);
        if ("set".equals(method)) plugin.set(pluginCall);
        else if ("remove".equals(method)) plugin.remove(pluginCall);
        else plugin.get(pluginCall);

        ArgumentCaptor<PluginResult> result = ArgumentCaptor.forClass(PluginResult.class);
        verify(handler).sendResponseMessage(eq(pluginCall), result.capture(), isNull());
        assertNotNull("Invalid operation must return a rejected PluginResult", result.getValue());
        if ("get".equals(method)) {
            assertFalse("Rejected get operations must not return a value",
                new JSObject(result.getValue().toString()).has("value"));
        }
        verifyNoMoreInteractions(handler);
    }

    private String createLegacyCiphertext(String value) throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        SecretKey key = (SecretKey) keyStore.getKey(KEY_ALIAS, null);
        assertNotNull("Test must use the existing Android Keystore key", key);

        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key);
        byte[] iv = cipher.getIV();
        byte[] encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
        ByteBuffer buffer = ByteBuffer.allocate(iv.length + encrypted.length);
        buffer.put(iv);
        buffer.put(encrypted);
        return Base64.encodeToString(buffer.array(), Base64.NO_WRAP);
    }

    @Test
    public void storesAadBoundCiphertextAndMigratesLegacyRecordsOnRead() throws Exception {
        String ciphertext = store(SESSION_KEY, SESSION_VALUE);
        assertNotNull(ciphertext);
        assertTrue("New records must carry an explicit version", ciphertext.startsWith(RECORD_VERSION_PREFIX));
        assertFalse("SharedPreferences must not contain the plaintext session record",
            ciphertext.contains(SESSION_VALUE));
        assertFalse("SharedPreferences must not contain the refresh token",
            ciphertext.contains("abcdefghijklmnopqrstuvwxyz_"));

        PluginResult response = readResult(SESSION_KEY);
        assertNotNull(response);
        JSObject decoded = new JSObject(response.toString());
        assertEquals(SESSION_VALUE, decoded.getString("value"));

        String legacyCiphertext = createLegacyCiphertext(SESSION_VALUE);
        SharedPreferences preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        assertTrue("Legacy fixture must not use the v2 marker",
            preferences.edit().putString(SESSION_KEY, legacyCiphertext).commit());

        PluginResult legacyResponse = readResult(SESSION_KEY);
        assertNotNull(legacyResponse);
        assertEquals(SESSION_VALUE, new JSObject(legacyResponse.toString()).getString("value"));
        String migrated = preferences.getString(SESSION_KEY, null);
        assertNotNull(migrated);
        assertTrue("A successful legacy read must migrate the record to v2",
            migrated.startsWith(RECORD_VERSION_PREFIX));
    }

    @Test
    public void rejectsCiphertextCopiedToAnotherAllowedStorageKey() {
        String ciphertext = store(SESSION_KEY, SESSION_VALUE);
        SharedPreferences preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        assertTrue(preferences.edit().putString(REFRESH_KEY, ciphertext).commit());
        assertReadRejected(REFRESH_KEY);
    }

    @Test
    public void rejectsTamperedMalformedAndUnsupportedVersionRecords() {
        String ciphertext = store(SESSION_KEY, SESSION_VALUE);
        SharedPreferences preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        byte[] packed = Base64.decode(
            ciphertext.substring(RECORD_VERSION_PREFIX.length()), Base64.NO_WRAP
        );
        packed[packed.length - 1] = (byte) (packed[packed.length - 1] ^ 0x01);
        String tampered = RECORD_VERSION_PREFIX + Base64.encodeToString(packed, Base64.NO_WRAP);
        assertTrue(preferences.edit().putString(SESSION_KEY, tampered).commit());
        assertReadRejected(SESSION_KEY);

        assertTrue(preferences.edit().putString(SESSION_KEY, "v2:not-base64!").commit());
        assertReadRejected(SESSION_KEY);

        assertTrue(preferences.edit().putString(SESSION_KEY, "v3:unsupported").commit());
        assertReadRejected(SESSION_KEY);
    }

    @Test
    public void rejectsInvalidKeysAndOversizedValuesAndRemovesRecords() {
        assertOperationRejected("set", "unexpected.key", "value");
        assertOperationRejected("get", "unexpected.key", null);
        assertOperationRejected("remove", "unexpected.key", null);

        StringBuilder oversized = new StringBuilder();
        for (int i = 0; i <= 8192; i++) oversized.append('x');
        assertOperationRejected("set", SESSION_KEY, oversized.toString());

        store(SESSION_KEY, "");
        PluginResult emptyResponse = readResult(SESSION_KEY);
        assertNotNull(emptyResponse);
        assertEquals("", new JSObject(emptyResponse.toString()).getString("value"));

        MessageHandler removeHandler = mock(MessageHandler.class);
        PluginCall removeCall = call(removeHandler, "remove", SESSION_KEY, null);
        new ContextBoundPlugin(context).remove(removeCall);
        verify(removeHandler).sendResponseMessage(eq(removeCall), isNull(), isNull());
        verifyNoMoreInteractions(removeHandler);

        PluginResult removedResponse = readResult(SESSION_KEY);
        assertNotNull(removedResponse);
        assertTrue(new JSObject(removedResponse.toString()).isNull("value"));
    }

    @Test
    public void rejectsCiphertextAfterKeystoreKeyReplacement() throws Exception {
        store(SESSION_KEY, SESSION_VALUE);

        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        if (keyStore.containsAlias(KEY_ALIAS)) keyStore.deleteEntry(KEY_ALIAS);

        assertReadRejected(SESSION_KEY);
    }
}
