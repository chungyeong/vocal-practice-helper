package com.vocaldrill.app;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.view.WindowManager;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.atomic.AtomicReference;

/**
 * App shell behaviour the WebView cannot provide: hardware BACK, keep-screen-on, WebView overscroll, a text shared to
 * the app and the clipboard.
 * BACK goes to the web app as the window event "vocaldrill:back" once the web app reports its handler ready;
 * before that, and whenever the web app has nothing to go back to, the task moves to the background.
 * A text shared to the app (ACTION_SEND of text/plain, redesign §7 R2-2) is kept, one at a time, until the web app
 * takes it; the window event "vocaldrill:share" tells the web app once it reports its share handler ready.
 */
@CapacitorPlugin(name = "AppShell")
public class AppShellPlugin extends Plugin {

    // Written from the plugin call thread, read on the UI thread when BACK is pressed.
    private volatile boolean backHandlerReady = false;
    // Written from the plugin call thread, read on the UI thread when a share arrives.
    private volatile boolean shareHandlerReady = false;
    // The one share the web app has not taken: a newer share replaces it on the UI thread, a take on the plugin call
    // thread empties it as it reads it, so no share is lost or handed over twice.
    private final AtomicReference<String> sharedText = new AtomicReference<>(null);

    @Override
    public void load() {
        bridge.getWebView().setOverScrollMode(View.OVER_SCROLL_NEVER);
        getActivity().getOnBackPressedDispatcher().addCallback(
            getActivity(),
            new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    if (backHandlerReady) {
                        bridge.triggerWindowJSEvent("vocaldrill:back");
                    } else {
                        getActivity().moveTaskToBack(true);
                    }
                }
            }
        );
    }

    // The intent the activity was created with (load() hands it over) and every later one of the singleTask activity.
    @Override
    protected void handleOnNewIntent(Intent intent) {
        keepShare(intent);
    }

    /**
     * Keeps the text of a share and tells the web app. The activity's intent becomes a launch without the share, so a
     * recreated activity does not hand it over again. A share without EXTRA_TEXT keeps nothing.
     */
    private void keepShare(Intent intent) {
        try {
            if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) {
                return;
            }
            getActivity().setIntent(new Intent(Intent.ACTION_MAIN));
            CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (text == null) {
                return;
            }
            sharedText.set(text.toString());
            announceShare();
        } catch (RuntimeException error) {
            Logger.error(getLogTag(), "The shared text could not be kept", error);
        }
    }

    // Tells the web app a share waits, once it listens.
    private void announceShare() {
        if (shareHandlerReady && sharedText.get() != null) {
            bridge.triggerWindowJSEvent("vocaldrill:share");
        }
    }

    @PluginMethod
    public void setBackHandlerReady(PluginCall call) {
        Boolean ready = call.getBoolean("ready");
        if (ready == null) {
            call.reject("setBackHandlerReady requires a boolean 'ready' option");
            return;
        }
        backHandlerReady = ready;
        call.resolve();
    }

    @PluginMethod
    public void moveToBackground(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            getActivity().moveTaskToBack(true);
            call.resolve();
        });
    }

    @PluginMethod
    public void setKeepScreenOn(PluginCall call) {
        Boolean on = call.getBoolean("on");
        if (on == null) {
            call.reject("setKeepScreenOn requires a boolean 'on' option");
            return;
        }
        getActivity().runOnUiThread(() -> {
            if (on) {
                getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } else {
                getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
            call.resolve();
        });
    }

    // setShareHandlerReady and takeSharedText need no try: they call no Android API that throws. The event is only
    // posted to the main thread, and JSObject.put(String, String) handles its own JSONException.
    @PluginMethod
    public void setShareHandlerReady(PluginCall call) {
        Boolean ready = call.getBoolean("ready");
        if (ready == null) {
            call.reject("setShareHandlerReady requires a boolean 'ready' option");
            return;
        }
        shareHandlerReady = ready;
        announceShare();
        call.resolve();
    }

    @PluginMethod
    public void takeSharedText(PluginCall call) {
        JSObject result = new JSObject();
        String text = sharedText.getAndSet(null);
        if (text != null) {
            result.put("text", text);
        }
        call.resolve(result);
    }

    // Only the clip description: Android shows no paste notice for it. Android 10 and later answer only while the app
    // has the window focus, and no text then.
    @PluginMethod
    public void hasClipboardText(PluginCall call) {
        boolean value = false;
        try {
            ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            ClipDescription description = clipboard == null ? null : clipboard.getPrimaryClipDescription();
            value = description != null && description.hasMimeType("text/*");
        } catch (RuntimeException error) {
            Logger.error(getLogTag(), "The clipboard could not be checked", error);
        }
        JSObject result = new JSObject();
        result.put("value", value);
        call.resolve(result);
    }

    // The first clip item as text; Android may show its paste notice.
    @PluginMethod
    public void readClipboardText(PluginCall call) {
        JSObject result = new JSObject();
        try {
            ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            ClipData clip = clipboard == null ? null : clipboard.getPrimaryClip();
            CharSequence text = clip == null || clip.getItemCount() == 0 ? null : clip.getItemAt(0).coerceToText(getContext());
            if (text != null) {
                result.put("text", text.toString());
            }
        } catch (RuntimeException error) {
            Logger.error(getLogTag(), "The clipboard could not be read", error);
        }
        call.resolve(result);
    }
}
