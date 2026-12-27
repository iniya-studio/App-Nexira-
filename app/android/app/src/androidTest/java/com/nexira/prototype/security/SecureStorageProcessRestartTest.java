package com.nexira.prototype.security;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

import android.content.Context;
import android.os.Process;

import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.ext.junit.runners.AndroidJUnit4;

import com.getcapacitor.JSObject;
import com.getcapacitor.MessageHandler;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginResult;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.ArgumentCaptor;

@RunWith(AndroidJUnit4.class)
public class SecureStorageProcessRestartTest {
    private static final String PREFS = "nexira_secure_session_v1";
    private static final String TEST_PREFS = "nexira_secure_session_process_test";
    private static final String SESSION_KEY = "nexira.session.state.v1";
    private static final String RECORD_VERSION_PREFIX = "v2:";
    private static final String SESSION_VALUE =
        "{\"refreshToken\":\"process_restart_refresh_token_fixture\","
        + "\"pendingRefreshAttempt\":null,\"pendingGuestConversion\":null}";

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

    @Test
    public void persistSessionForProcessRestart() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().commit();
        context.getSharedPreferences(TEST_PREFS, Context.MODE_PRIVATE).edit().clear().commit();

        MessageHandler handler = mock(MessageHandler.class);
        PluginCall pluginCall = new PluginCall(
            handler, "NexiraSecureStorage", PluginCall.CALLBACK_ID_DANGLING,
            "set", new JSObject().put("key", SESSION_KEY).put("value", SESSION_VALUE)
        );
        new ContextBoundPlugin(context).set(pluginCall);
        verify(handler).sendResponseMessage(eq(pluginCall), isNull(), isNull());

        String ciphertext = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(SESSION_KEY, null);
        assertNotNull(ciphertext);
        assertTrue("Persisted session must use versioned authenticated encryption",
            ciphertext.startsWith(RECORD_VERSION_PREFIX));
        assertFalse("Persisted session must not expose plaintext",
            ciphertext.contains(SESSION_VALUE));

        boolean saved = context.getSharedPreferences(TEST_PREFS, Context.MODE_PRIVATE)
            .edit().putInt("writer_pid", Process.myPid()).commit();
        assertTrue(saved);
    }

    @Test
    public void restoreSessionAfterProcessRestart() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        int writerPid = context.getSharedPreferences(TEST_PREFS, Context.MODE_PRIVATE)
            .getInt("writer_pid", -1);
        assertTrue("The first instrumentation invocation must have stored its process ID",
            writerPid > 0);
        assertTrue("The Android app process must be different after force-stop and relaunch",
            writerPid != Process.myPid());

        MessageHandler handler = mock(MessageHandler.class);
        PluginCall pluginCall = new PluginCall(
            handler, "NexiraSecureStorage", PluginCall.CALLBACK_ID_DANGLING,
            "get", new JSObject().put("key", SESSION_KEY)
        );
        new ContextBoundPlugin(context).get(pluginCall);

        ArgumentCaptor<PluginResult> result = ArgumentCaptor.forClass(PluginResult.class);
        verify(handler).sendResponseMessage(eq(pluginCall), result.capture(), isNull());
        assertNotNull(result.getValue());
        assertEquals(SESSION_VALUE, new JSObject(result.getValue().toString()).getString("value"));
    }
}
