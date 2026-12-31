package com.mfayed.mhrwv.test;

import android.app.Activity;
import android.os.Bundle;
import android.os.Debug;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.net.Uri;

import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

// Test harness: loads the real aligner engine in an Android WebView and measures it.
// Assets are served from https://appassets.test/assets/... ; model and audio are read from the app's
// app-private files dir (copied there by CI with run-as). The model is never packaged in the APK.
public class MainActivity extends Activity {
    static final String TAG = "MHR";
    static final String HOST = "appassets.test";
    private WebView wv;
    private final Handler handler = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WebView.setWebContentsDebuggingEnabled(true);
        wv = new WebView(this);
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        wv.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                Log.i(TAG, "JS " + m.message());
                return true;
            }
        });
        wv.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                return serve(u.getPath());
            }
        });
        setContentView(wv);
        wv.loadUrl("https://" + HOST + "/assets/index.html");
        handler.post(memLogger);
    }

    private final Runnable memLogger = new Runnable() {
        @Override
        public void run() {
            Debug.MemoryInfo mi = new Debug.MemoryInfo();
            Debug.getMemoryInfo(mi);
            Log.i(TAG, "MEM total_pss_kb=" + mi.getTotalPss() + " native_pss_kb=" + mi.nativePss + " java_pss_kb=" + mi.dalvikPss);
            handler.postDelayed(this, 2000);
        }
    };

    private WebResourceResponse serve(String path) {
        try {
            InputStream in;
            String mime;
            if (path.startsWith("/data/")) {
                File f = new File(getFilesDir(), path.substring(1));
                if (!f.exists()) {
                    Log.i(TAG, "MISSING " + path);
                    return notFound();
                }
                in = new BufferedInputStream(new FileInputStream(f));
                mime = "application/octet-stream";
                Log.i(TAG, "SERVED " + path + " bytes=" + f.length());
            } else {
                // aapt2 puts the -A folder at the root of the assets: "/assets/x" maps to asset "x"
                in = getAssets().open(path.replaceFirst("^/assets/", ""));
                mime = mimeOf(path);
            }
            Map<String, String> hd = new HashMap<>();
            hd.put("Access-Control-Allow-Origin", "*");
            WebResourceResponse r = new WebResourceResponse(mime, "utf-8", in);
            r.setResponseHeaders(hd);
            return r;
        } catch (IOException e) {
            Log.i(TAG, "ERR serve " + path + " " + e);
            return notFound();
        }
    }

    private WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<String, String>(),
                new ByteArrayInputStream(new byte[0]));
    }

    private static String mimeOf(String p) {
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "application/javascript";
        if (p.endsWith(".wasm")) return "application/wasm";
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".json")) return "application/json";
        return "application/octet-stream";
    }
}
