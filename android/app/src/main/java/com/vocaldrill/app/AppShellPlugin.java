package com.vocaldrill.app;

import android.view.View;
import android.view.WindowManager;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * App shell behaviour the WebView cannot provide: hardware BACK, keep-screen-on and WebView overscroll.
 * BACK goes to the web app as the window event "vocaldrill:back" once the web app reports its handler ready;
 * before that, and whenever the web app has nothing to go back to, the task moves to the background.
 */
@CapacitorPlugin(name = "AppShell")
public class AppShellPlugin extends Plugin {

    // Written from the plugin call thread, read on the UI thread when BACK is pressed.
    private volatile boolean backHandlerReady = false;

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
}
