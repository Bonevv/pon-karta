package bg.ponkarta;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanner;
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

import javax.net.ssl.SSLException;

/**
 * PON Карта — основният екран.
 * Цялото приложение е уеб страница (папка assets/www), показана в WebView.
 * Тук са само нещата, които изискват Android: GPS, камера, запис на файлове, споделяне.
 */
public class MainActivity extends Activity {
    /** Езикът, избран в приложението (сменя се от JS) */
    static volatile boolean EN = false;

    static String tr(String bg, String en) {
        return EN ? en : bg;
    }


    static final String HOST = "appassets.androidplatform.net";
    static final String START_URL = "https://" + HOST + "/www/index.html";

    private static final int REQ_FILE = 101;
    private static final int REQ_SAVE = 102;
    private static final int REQ_LOCATION = 103;
    private static final int REQ_INSTALL_PERM = 104;

    private WebView web;

    private ValueCallback<Uri[]> fileCallback;
    private boolean cameraLaunched;
    private Uri cameraUri;
    private File cameraFile;

    private GeolocationPermissions.Callback geoCallback;
    private String geoOrigin;

    private byte[] pendingSave;
    private File pendingInstall;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        web = new WebView(this);
        web.setBackgroundColor(Color.WHITE);
        setContentView(web);

        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setGeolocationEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setUserAgentString(s.getUserAgentString() + " PONKarta/" + BuildConfig.VERSION_NAME);

        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        web.addJavascriptInterface(new Bridge(), "AndroidBridge");

        web.loadUrl(START_URL);
    }

    // ---------------------------------------------------------------- зареждане на файловете

    private class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            Uri u = req.getUrl();
            if (!HOST.equals(u.getHost())) return null; // картата и синхронизацията отиват в интернет
            String path = u.getPath();
            if (path == null || path.equals("/") || path.isEmpty()) path = "/www/index.html";
            String asset = path.substring(1);
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-cache");
            try {
                InputStream in = getAssets().open(asset);
                String mime = mimeOf(asset);
                boolean text = mime.startsWith("text/") || mime.contains("javascript") || mime.contains("json") || mime.contains("svg");
                WebResourceResponse r = new WebResourceResponse(mime, text ? "utf-8" : null, in);
                r.setResponseHeaders(headers);
                return r;
            } catch (IOException e) {
                return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", headers,
                        new ByteArrayInputStream(new byte[0]));
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
            Uri u = req.getUrl();
            if (HOST.equals(u.getHost())) return false;
            openExternal(u);
            return true;
        }
    }

    private static String mimeOf(String name) {
        String n = name.toLowerCase(Locale.ROOT);
        if (n.endsWith(".html") || n.endsWith(".htm")) return "text/html";
        if (n.endsWith(".js")) return "application/javascript";
        if (n.endsWith(".css")) return "text/css";
        if (n.endsWith(".json")) return "application/json";
        if (n.endsWith(".svg")) return "image/svg+xml";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
        if (n.endsWith(".webp")) return "image/webp";
        if (n.endsWith(".woff2")) return "font/woff2";
        if (n.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    // ---------------------------------------------------------------- GPS и избор на снимки

    private class Chrome extends WebChromeClient {
        @Override
        public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
            if (hasLocationPermission()) {
                callback.invoke(origin, true, false);
                return;
            }
            geoOrigin = origin;
            geoCallback = callback;
            requestPermissions(new String[]{
                    Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_LOCATION);
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = callback;
            cameraLaunched = false;

            boolean image = false;
            String[] types = params.getAcceptTypes();
            if (types != null) {
                for (String t : types) {
                    if (t != null && t.startsWith("image")) image = true;
                }
            }

            Intent intent = null;
            if (image && params.isCaptureEnabled()) {
                intent = cameraIntent();
                if (intent != null) cameraLaunched = true;
            }
            if (intent == null) {
                Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
                pick.addCategory(Intent.CATEGORY_OPENABLE);
                pick.setType(image ? "image/*" : "*/*");
                if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                    pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }
                intent = Intent.createChooser(pick, image ? tr("Избери снимка", "Choose a photo") : tr("Избери файл", "Choose a file"));
            }
            try {
                startActivityForResult(intent, REQ_FILE);
            } catch (ActivityNotFoundException e) {
                fileCallback = null;
                cameraLaunched = false;
                callback.onReceiveValue(null);
                toast(tr("Няма приложение за това действие", "No app can do this"));
            }
            return true;
        }
    }

    private Intent cameraIntent() {
        try {
            File dir = new File(getCacheDir(), "camera");
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
            File[] old = dir.listFiles();
            if (old != null) {
                long now = System.currentTimeMillis();
                for (File f : old) {
                    //noinspection ResultOfMethodCallIgnored
                    if (now - f.lastModified() > 24L * 3600L * 1000L) f.delete();
                }
            }
            cameraFile = new File(dir, "photo_" + System.currentTimeMillis() + ".jpg");
            cameraUri = PhotoProvider.uriFor(this, cameraFile);
            Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            i.putExtra(MediaStore.EXTRA_OUTPUT, cameraUri);
            i.setClipData(ClipData.newRawUri("photo", cameraUri));
            i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            return i;
        } catch (Exception e) {
            return null;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE) {
            if (fileCallback == null) return;
            Uri[] result = null;
            if (resultCode == RESULT_OK) {
                if (cameraLaunched) {
                    if (cameraFile != null && cameraFile.exists() && cameraFile.length() > 0) {
                        result = new Uri[]{cameraUri};
                    }
                } else if (data != null) {
                    ClipData clip = data.getClipData();
                    if (clip != null && clip.getItemCount() > 0) {
                        result = new Uri[clip.getItemCount()];
                        for (int i = 0; i < clip.getItemCount(); i++) result[i] = clip.getItemAt(i).getUri();
                    } else if (data.getData() != null) {
                        result = new Uri[]{data.getData()};
                    }
                }
            }
            fileCallback.onReceiveValue(result);
            fileCallback = null;
            cameraLaunched = false;
            return;
        }
        if (requestCode == REQ_INSTALL_PERM) {
            File f = pendingInstall;
            pendingInstall = null;
            if (f != null && canInstall()) installApk(f);
            else js("window.__updateDone && window.__updateDone(false, 'Не е разрешено инсталиране от PON Карта')");
            return;
        }
        if (requestCode == REQ_SAVE) {
            boolean ok = false;
            if (resultCode == RESULT_OK && data != null && data.getData() != null && pendingSave != null) {
                ok = writeTo(data.getData(), pendingSave);
            }
            pendingSave = null;
            js("window.onNativeSaved && window.onNativeSaved(" + ok + ")");
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    private boolean writeTo(Uri uri, byte[] bytes) {
        for (String mode : new String[]{"wt", "w"}) {
            try (OutputStream out = getContentResolver().openOutputStream(uri, mode)) {
                if (out == null) continue;
                out.write(bytes);
                out.flush();
                return true;
            } catch (Exception ignored) {
                // опитай следващия режим
            }
        }
        return false;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == REQ_LOCATION && geoCallback != null) {
            geoCallback.invoke(geoOrigin, hasLocationPermission(), false);
            geoCallback = null;
            geoOrigin = null;
        }
    }

    private boolean hasLocationPermission() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    // ---------------------------------------------------------------- връзка с уеб частта

    private class Bridge {
        @JavascriptInterface
        public void saveFile(final String name, final String mime, String base64) {
            final byte[] bytes;
            try {
                bytes = Base64.decode(base64, Base64.DEFAULT);
            } catch (Exception e) {
                js("window.onNativeSaved && window.onNativeSaved(false)");
                return;
            }
            runOnUiThread(() -> {
                pendingSave = bytes;
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType(mime);
                i.putExtra(Intent.EXTRA_TITLE, name);
                try {
                    startActivityForResult(i, REQ_SAVE);
                } catch (ActivityNotFoundException e) {
                    pendingSave = null;
                    js("window.onNativeSaved && window.onNativeSaved(false)");
                }
            });
        }

        @JavascriptInterface
        public void shareText(final String title, final String text) {
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_SEND);
                i.setType("text/plain");
                i.putExtra(Intent.EXTRA_SUBJECT, title);
                i.putExtra(Intent.EXTRA_TEXT, text);
                try {
                    startActivity(Intent.createChooser(i, tr("Сподели", "Share")));
                } catch (Exception e) {
                    toast(tr("Няма приложение за споделяне", "No app to share with"));
                }
            });
        }

        @JavascriptInterface
        public void openUrl(final String url) {
            runOnUiThread(() -> openExternal(Uri.parse(url)));
        }

        /**
         * HTTP заявка от Android частта (за синхронизацията с Google).
         * Следва пренасочванията сама и връща резултата с window.__nativeHttpDone(id, код, текст, грешка).
         */
        @JavascriptInterface
        public void http(final String id, final String method, final String url, final String body, final int timeoutMs) {
            new Thread(() -> {
                int status = 0;
                String text = "";
                String err = "";
                try {
                    String u = url;
                    String m = method == null ? "GET" : method;
                    byte[] data = body == null ? null : body.getBytes(StandardCharsets.UTF_8);
                    int timeout = timeoutMs > 0 ? timeoutMs : 90000;
                    for (int hop = 0; hop < 8; hop++) {
                        HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
                        c.setInstanceFollowRedirects(false);
                        c.setConnectTimeout(Math.min(timeout, 30000));
                        c.setReadTimeout(timeout);
                        c.setRequestMethod(m);
                        c.setRequestProperty("User-Agent", "PONKarta/" + BuildConfig.VERSION_NAME + " (Android)");
                        c.setRequestProperty("Accept", "application/json, text/plain, */*");
                        if ("POST".equals(m) && data != null) {
                            c.setDoOutput(true);
                            c.setRequestProperty("Content-Type", "text/plain;charset=utf-8");
                            c.setFixedLengthStreamingMode(data.length);
                            try (OutputStream o = c.getOutputStream()) {
                                o.write(data);
                            }
                        }
                        status = c.getResponseCode();
                        String loc = c.getHeaderField("Location");
                        if (status >= 300 && status < 400 && loc != null) {
                            u = new URL(new URL(u), loc).toString();
                            if (status != 307 && status != 308) {
                                m = "GET";
                                data = null;
                            }
                            c.disconnect();
                            continue;
                        }
                        InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                        text = in == null ? "" : readAll(in);
                        c.disconnect();
                        break;
                    }
                } catch (UnknownHostException e) {
                    err = "nohost";
                } catch (SocketTimeoutException e) {
                    err = "timeout";
                } catch (SSLException e) {
                    err = "ssl:" + e.getMessage();
                } catch (Exception e) {
                    err = "other:" + e.getClass().getSimpleName() + (e.getMessage() != null ? ": " + e.getMessage() : "");
                }
                final String js = "window.__nativeHttpDone && window.__nativeHttpDone("
                        + JSONObject.quote(id) + "," + status + "," + JSONObject.quote(text) + "," + JSONObject.quote(err) + ")";
                runOnUiThread(() -> {
                    if (web != null) web.evaluateJavascript(js, null);
                });
            }).start();
        }

        /**
         * Сваля новата версия (APK) и отваря инсталатора на Android.
         * token е по желание — нужен е само ако хранилището в GitHub е частно.
         */
        @JavascriptInterface
        public void downloadUpdate(final String url, final String token) {
            new Thread(() -> {
                String err = "";
                File out = new File(new File(getCacheDir(), "update"), "pon-karta-update.apk");
                try {
                    File dir = out.getParentFile();
                    //noinspection ResultOfMethodCallIgnored
                    if (dir != null) dir.mkdirs();
                    String u = url;
                    boolean done = false;
                    for (int hop = 0; hop < 8 && !done; hop++) {
                        HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
                        c.setInstanceFollowRedirects(false);
                        c.setConnectTimeout(30000);
                        c.setReadTimeout(120000);
                        c.setRequestProperty("User-Agent", "PONKarta/" + BuildConfig.VERSION_NAME + " (Android)");
                        if (u.startsWith("https://api.github.com/")) {
                            c.setRequestProperty("Accept", "application/octet-stream");
                            if (token != null && !token.trim().isEmpty()) c.setRequestProperty("Authorization", "Bearer " + token.trim());
                        }
                        int st = c.getResponseCode();
                        String loc = c.getHeaderField("Location");
                        if (st >= 300 && st < 400 && loc != null) {
                            u = new URL(new URL(u), loc).toString();
                            c.disconnect();
                            continue;
                        }
                        if (st != 200) {
                            err = "GitHub отговори с код " + st;
                            c.disconnect();
                            break;
                        }
                        long total = c.getContentLengthLong();
                        try (InputStream in = c.getInputStream(); OutputStream o = new FileOutputStream(out)) {
                            byte[] buf = new byte[65536];
                            long got = 0;
                            int n, last = -1;
                            while ((n = in.read(buf)) > 0) {
                                o.write(buf, 0, n);
                                got += n;
                                if (total > 0) {
                                    int pct = (int) (got * 100 / total);
                                    if (pct / 10 != last) {
                                        last = pct / 10;
                                        js("window.__updateProgress && window.__updateProgress(" + pct + ")");
                                    }
                                }
                            }
                        }
                        c.disconnect();
                        done = true;
                    }
                    if (!done && err.isEmpty()) err = "Твърде много пренасочвания";
                } catch (Exception e) {
                    err = e.getClass().getSimpleName() + (e.getMessage() != null ? ": " + e.getMessage() : "");
                }
                final String fErr = err;
                runOnUiThread(() -> {
                    if (!fErr.isEmpty()) {
                        js("window.__updateDone && window.__updateDone(false, " + JSONObject.quote(fErr) + ")");
                        return;
                    }
                    if (!canInstall()) {
                        pendingInstall = out;
                        toast(tr("Разрешете инсталиране от PON Карта и се върнете назад", "Allow installing from PON Map and go back"));
                        try {
                            startActivityForResult(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                    Uri.parse("package:" + getPackageName())), REQ_INSTALL_PERM);
                        } catch (Exception e) {
                            installApk(out);
                        }
                        return;
                    }
                    installApk(out);
                });
            }).start();
        }

        @JavascriptInterface
        public int versionCode() {
            return BuildConfig.VERSION_CODE;
        }

        @JavascriptInterface
        public void print(final String title) {
            runOnUiThread(() -> {
                try {
                    String name = (title == null || title.trim().isEmpty()) ? getString(R.string.app_name) : title.trim();
                    PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                    PrintDocumentAdapter adapter = web.createPrintDocumentAdapter(name);
                    pm.print(name, adapter, new PrintAttributes.Builder()
                            .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                            .build());
                } catch (Exception e) {
                    toast(tr("Печатът не може да започне", "Printing cannot start"));
                }
            });
        }

        @JavascriptInterface
        public String version() {
            return BuildConfig.VERSION_NAME;
        }

        @JavascriptInterface
        public void exitApp() {
            runOnUiThread(MainActivity.this::finish);
        }

        /**
         * Сканиране на QR код или баркод (скенерът на Google Play услугите — без разрешение за камерата).
         * Резултатът: window.__scanDone(id, текст, грешка)
         */
        @JavascriptInterface
        public void setLang(String lang) {
            EN = "en".equals(lang);
        }

        /** Подготвените заявки се пращат от Android, когато има интернет (и приложението е затворено) */
        @JavascriptInterface
        public void queueUpload(final String urlsJson) {
            UploadJob.queue(getApplicationContext(), urlsJson);
        }

        @JavascriptInterface
        public void clearUpload() {
            UploadJob.clear(getApplicationContext());
        }

        @JavascriptInterface
        public double lastBackgroundUpload() {
            return (double) UploadJob.lastDone(getApplicationContext());
        }

        @JavascriptInterface
        public void scanCode(final String id) {
            runOnUiThread(() -> {
                try {
                    GmsBarcodeScannerOptions opts = new GmsBarcodeScannerOptions.Builder()
                            .setBarcodeFormats(Barcode.FORMAT_ALL_FORMATS)
                            .enableAutoZoom()
                            .build();
                    GmsBarcodeScanner scanner = GmsBarcodeScanning.getClient(MainActivity.this, opts);
                    scanner.startScan()
                            .addOnSuccessListener(b -> scanDone(id, b.getRawValue(), null))
                            .addOnCanceledListener(() -> scanDone(id, null, "cancel"))
                            .addOnFailureListener(e -> scanDone(id, null, e.getMessage() == null ? "error" : e.getMessage()));
                } catch (Throwable t) {
                    scanDone(id, null, "Скенерът не е наличен на това устройство");
                }
            });
        }
    }

    private void scanDone(String id, String value, String err) {
        js("window.__scanDone && window.__scanDone(" + JSONObject.quote(id) + ", "
                + (value == null ? "null" : JSONObject.quote(value)) + ", "
                + (err == null ? "null" : JSONObject.quote(err)) + ")");
    }

    private boolean canInstall() {
        if (Build.VERSION.SDK_INT < 26) return true;
        return getPackageManager().canRequestPackageInstalls();
    }

    private void installApk(File f) {
        try {
            Uri uri = PhotoProvider.uriFor(this, "update", f.getName());
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
            js("window.__updateDone && window.__updateDone(true, '')");
        } catch (Exception e) {
            js("window.__updateDone && window.__updateDone(false, " + JSONObject.quote("Инсталаторът не се отвори: " + e.getMessage()) + ")");
        }
    }

    private static String readAll(InputStream in) throws IOException {
        try (InputStream is = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = is.read(buf)) > 0) out.write(buf, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private void openExternal(Uri u) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, u);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Exception e) {
            toast(tr("Не може да се отвори връзката", "Cannot open the link"));
        }
    }

    private void js(final String code) {
        final WebView w = web;
        if (w == null) return;
        w.post(() -> w.evaluateJavascript(code, null));
    }

    private void toast(String msg) {
        Toast.makeText(this, msg, Toast.LENGTH_SHORT).show();
    }

    // ---------------------------------------------------------------- жизнен цикъл

    @Override
    public void onBackPressed() {
        web.evaluateJavascript(
                "(function(){try{return (window.handleBack && window.handleBack()) ? 1 : 0}catch(e){return 0}})()",
                value -> {
                    if (!"1".equals(value)) finish();
                });
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (web != null) {
            web.evaluateJavascript("window.onAppPause && window.onAppPause()", null);
            web.onPause();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) {
            web.onResume();
            web.evaluateJavascript("window.onAppResume && window.onAppResume()", null);
        }
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
