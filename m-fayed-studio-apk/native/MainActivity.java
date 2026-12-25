package com.mfayed.studio;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(MFNativePlugin.class);
        super.onCreate(savedInstanceState);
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
