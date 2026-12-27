package com.mfayed.studio;

import android.os.Bundle;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(MFNativePlugin.class);
        super.onCreate(savedInstanceState);
        keepWebViewAlive();
    }

    // منع الشاشة البيضاء عند الرجوع من قائمة التطبيقات المستعملة
    private void keepWebViewAlive() {
        try {
            WebView wv = getBridge().getWebView();
            if (wv != null) {
                wv.setBackgroundColor(0xFF191B22);
                wv.getSettings().setDomStorageEnabled(true);
                wv.getSettings().setCacheMode(android.webkit.WebSettings.LOAD_DEFAULT);
            }
        } catch (Exception ignored) {}
    }


    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        com.getcapacitor.PluginHandle h = getBridge().getPlugin("MFNative");
        if (h != null && h.getInstance() instanceof MFNativePlugin) {
            ((MFNativePlugin) h.getInstance()).onNotifResult(requestCode, permissions, grantResults);
        }
    }
}
