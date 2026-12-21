package com.jackvreck.cdjloop;

import android.Manifest;
import android.app.Activity;
import android.content.ContentUris;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.Settings;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * CDJ Loop: muestra la página que viene dentro del APK y le da acceso (solo lectura) al audio del celular
 * y a la carpeta de rekordbox. Si hay internet, baja la versión nueva de la página para la próxima vez.
 */
public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String HOME = "https://" + HOST + "/loop/index.html";
    private static final String UPDATE = "https://jackvreck.github.io/cdj-mixer/loop/index.html";
    private static final Pattern VER = Pattern.compile("name=\"loop-version\" content=\"(\\d{10})\"");
    private static final int REQ_PERM = 1, REQ_DIR = 2, REQ_XML = 3;

    private WebView web;
    private SharedPreferences prefs;
    private long lastBack = 0;
    private boolean hadPerm;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("loop", MODE_PRIVATE);
        hadPerm = hasPerm();
        Window w = getWindow();
        w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportZoom(false);
        s.setTextZoom(100);
        web.addJavascriptInterface(new Bridge(), "LoopNative");
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return !HOST.equals(r.getUrl().getHost()); // nada de fuera entra a esta ventana
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                try {
                    return serve(u);
                } catch (Exception e) {
                    return reply("text/plain", 404, "No encontrado", null, new ByteArrayInputStream(new byte[0]));
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                Toast.makeText(MainActivity.this, "El tema era muy pesado para la memoria. Reabriendo…", Toast.LENGTH_LONG).show();
                recreate();
                return true;
            }
        });
        web.loadUrl(HOME);
        immersive();
        new Thread(this::update).start();
    }

    /* ---------- lo que la página puede pedir ---------- */
    private class Bridge {
        @JavascriptInterface
        public void askPerm() {
            runOnUiThread(() -> {
                if (hasPerm()) { event("perm", true); return; }
                boolean asked = prefs.getBoolean("asked", false);
                if (asked && !shouldShowRequestPermissionRationale(perm())) {
                    Toast.makeText(MainActivity.this, "Entra a Permisos y activa Música y audio", Toast.LENGTH_LONG).show();
                    startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getPackageName(), null)));
                    return;
                }
                prefs.edit().putBoolean("asked", true).apply();
                requestPermissions(new String[]{perm()}, REQ_PERM);
            });
        }

        @JavascriptInterface
        public void pickFolder() {
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                i.putExtra(DocumentsContract.EXTRA_INITIAL_URI, DocumentsContract.buildDocumentUri(
                        "com.android.externalstorage.documents", "primary:Download/CDJ Mixer"));
                launch(i, REQ_DIR);
            });
        }

        @JavascriptInterface
        public void pickXml() {
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"text/xml", "application/xml", "application/octet-stream"});
                launch(i, REQ_XML);
            });
        }
    }

    private void launch(Intent i, int code) {
        try {
            startActivityForResult(i, code);
        } catch (Exception e) {
            Toast.makeText(this, "Este celular no tiene un explorador de archivos", Toast.LENGTH_LONG).show();
        }
    }

    private void event(String k, boolean v) {
        web.evaluateJavascript("window.nativeEvent&&nativeEvent('" + k + "'," + v + ")", null);
    }

    private static String perm() {
        return Build.VERSION.SDK_INT >= 33 ? Manifest.permission.READ_MEDIA_AUDIO : Manifest.permission.READ_EXTERNAL_STORAGE;
    }

    private boolean hasPerm() {
        return checkSelfPermission(perm()) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] p, int[] g) {
        super.onRequestPermissionsResult(req, p, g);
        if (req == REQ_PERM) { hadPerm = hasPerm(); event("perm", hadPerm); }
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (res != RESULT_OK || data == null || data.getData() == null) return;
        Uri u = data.getData();
        try {
            getContentResolver().takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (SecurityException ignored) { }
        if (req == REQ_DIR) prefs.edit().putString("tree", u.toString()).remove("xml").apply();
        else if (req == REQ_XML) prefs.edit().putString("xml", u.toString()).apply();
        else return;
        event("src", true);
    }

    @Override
    protected void onResume() {
        super.onResume();
        boolean now = hasPerm();
        if (now != hadPerm) { hadPerm = now; event("perm", now); }
    }

    /* ---------- servidor interno ---------- */
    private WebResourceResponse serve(Uri u) throws Exception {
        String p = u.getEncodedPath() == null ? "" : u.getEncodedPath();
        if (p.equals("/loop/index.html")) return ok("text/html", page());
        if (p.equals("/native/status")) {
            synchronized (this) { scan = null; }
            JSONObject o = new JSONObject();
            o.put("perm", hasPerm());
            o.put("tree", prefs.getString("tree", null) == null ? JSONObject.NULL : "carpeta");
            o.put("src", prefs.getString("tree", null) != null || prefs.getString("xml", null) != null);
            return json(o.toString());
        }
        if (p.equals("/native/list")) return json(mediaList().toString());
        if (p.equals("/native/tree")) {
            JSONArray a = new JSONArray();
            for (Doc d : scan()) {
                JSONObject o = new JSONObject();
                o.put("id", d.id); o.put("name", d.name); o.put("size", d.size); o.put("folder", d.folder);
                a.put(o);
            }
            return json(a.toString());
        }
        if (p.equals("/native/rb")) return rekordbox();
        if (p.startsWith("/native/audio/m/")) {
            long id = Long.parseLong(p.substring(16));
            return ok("application/octet-stream", open(ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, id)));
        }
        if (p.startsWith("/native/audio/t/"))
            return ok("application/octet-stream", open(DocumentsContract.buildDocumentUriUsingTree(tree(), Uri.decode(p.substring(16)))));
        throw new IOException("404");
    }

    private InputStream open(Uri u) throws IOException {
        InputStream in = getContentResolver().openInputStream(u);
        if (in == null) throw new IOException("vacío");
        return in;
    }

    private Uri tree() throws IOException {
        String t = prefs.getString("tree", null);
        if (t == null) throw new IOException("sin carpeta");
        return Uri.parse(t);
    }

    private static WebResourceResponse reply(String mime, int code, String why, Map<String, String> h, InputStream in) {
        Map<String, String> m = h == null ? new HashMap<>() : h;
        m.put("Cache-Control", "no-store");
        return new WebResourceResponse(mime, mime.startsWith("application/octet") ? null : "utf-8", code, why, m, in);
    }

    private static WebResourceResponse ok(String mime, InputStream in) { return reply(mime, 200, "OK", null, in); }

    private static WebResourceResponse json(String s) {
        return ok("application/json", new ByteArrayInputStream(s.getBytes(StandardCharsets.UTF_8)));
    }

    /* ---------- audio del celular (MediaStore) ---------- */
    private JSONArray mediaList() throws Exception {
        JSONArray out = new JSONArray();
        if (!hasPerm()) return out;
        boolean q = Build.VERSION.SDK_INT >= 29;
        String path = q ? MediaStore.Audio.Media.RELATIVE_PATH : MediaStore.Audio.Media.DATA;
        String[] cols = {MediaStore.Audio.Media._ID, MediaStore.Audio.Media.DISPLAY_NAME, MediaStore.Audio.Media.TITLE,
                MediaStore.Audio.Media.ARTIST, MediaStore.Audio.Media.DURATION, MediaStore.Audio.Media.SIZE, path};
        try (Cursor c = getContentResolver().query(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, cols, null, null, null)) {
            while (c != null && c.moveToNext()) {
                String name = c.getString(1);
                if (name == null) continue;
                String f = c.getString(6);
                if (f == null) f = "";
                if (!q) {
                    int k = f.lastIndexOf('/');
                    f = (k > 0 ? f.substring(0, k) : f).replaceFirst("^/storage/(emulated/0|[^/]+)/?", "");
                }
                if (f.endsWith("/")) f = f.substring(0, f.length() - 1);
                JSONObject o = new JSONObject();
                o.put("id", c.getLong(0)); o.put("name", name);
                o.put("title", c.getString(2) == null ? "" : c.getString(2));
                o.put("artist", c.getString(3) == null ? "" : c.getString(3));
                o.put("dur", c.getLong(4) / 1000.0); o.put("size", c.getLong(5)); o.put("folder", f);
                out.put(o);
            }
        }
        return out;
    }

    /* ---------- carpeta de rekordbox ---------- */
    private static class Doc { String id, name, folder; long size, mod; }

    private List<Doc> scan;

    private synchronized List<Doc> scan() throws IOException {
        if (scan != null) return scan;
        List<Doc> l = new ArrayList<>();
        Uri t = tree();
        String root = DocumentsContract.getTreeDocumentId(t);
        walk(t, root, root.substring(Math.max(root.lastIndexOf('/'), root.lastIndexOf(':')) + 1), 0, l);
        return scan = l;
    }

    private void walk(Uri t, String id, String folder, int depth, List<Doc> l) {
        if (depth > 8) return;
        String[] cols = {DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE, DocumentsContract.Document.COLUMN_SIZE, DocumentsContract.Document.COLUMN_LAST_MODIFIED};
        try (Cursor c = getContentResolver().query(DocumentsContract.buildChildDocumentsUriUsingTree(t, id), cols, null, null, null)) {
            while (c != null && c.moveToNext()) {
                String cid = c.getString(0), name = c.getString(1);
                if (name == null) continue;
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(c.getString(2))) { walk(t, cid, name, depth + 1, l); continue; }
                Doc d = new Doc();
                d.id = cid; d.name = name; d.folder = folder; d.size = c.getLong(3); d.mod = c.getLong(4);
                l.add(d);
            }
        } catch (RuntimeException e) {
            if (depth == 0) throw e; // una subcarpeta ilegible no impide leer las demás
        }
    }

    private WebResourceResponse rekordbox() throws Exception {
        Uri u = null;
        String name = "rekordbox.xml";
        String x = prefs.getString("xml", null);
        if (x != null) {
            u = Uri.parse(x);
            try (Cursor c = getContentResolver().query(u, new String[]{MediaStore.MediaColumns.DISPLAY_NAME}, null, null, null)) {
                if (c != null && c.moveToFirst() && c.getString(0) != null) name = c.getString(0);
            }
        } else {
            Doc best = null;
            for (Doc d : scan()) {
                if (!d.name.toLowerCase(Locale.ROOT).endsWith(".xml")) continue;
                if (best == null || rank(d) > rank(best) || (rank(d) == rank(best) && d.mod > best.mod)) best = d;
            }
            if (best == null) throw new IOException("sin xml");
            u = DocumentsContract.buildDocumentUriUsingTree(tree(), best.id);
            name = best.name;
        }
        Map<String, String> h = new HashMap<>();
        h.put("X-Name", Uri.encode(name));
        return reply("text/xml", 200, "OK", h, open(u));
    }

    private static int rank(Doc d) { return d.name.toLowerCase(Locale.ROOT).contains("rekordbox") ? 1 : 0; }

    /* ---------- página: la del APK o una más nueva ya descargada ---------- */
    private File saved() { return new File(getFilesDir(), "index.html"); }

    private static byte[] all(InputStream in) throws IOException {
        try (InputStream i = in) {
            ByteArrayOutputStream o = new ByteArrayOutputStream();
            byte[] b = new byte[65536];
            for (int n; (n = i.read(b)) > 0; ) o.write(b, 0, n);
            return o.toByteArray();
        }
    }

    private static long version(byte[] b) {
        Matcher m = VER.matcher(new String(b, 0, Math.min(b.length, 2000), StandardCharsets.UTF_8));
        return m.find() ? Long.parseLong(m.group(1)) : 0;
    }

    private InputStream page() throws IOException {
        byte[] in = all(getAssets().open("index.html"));
        if (saved().exists()) {
            try {
                byte[] f = all(new FileInputStream(saved()));
                if (version(f) > version(in)) return new ByteArrayInputStream(f);
            } catch (IOException ignored) { }
        }
        return new ByteArrayInputStream(in);
    }

    private void update() {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(UPDATE).openConnection();
            c.setConnectTimeout(8000);
            c.setReadTimeout(20000);
            String tag = prefs.getString("etag", null);
            if (tag != null && saved().exists()) c.setRequestProperty("If-None-Match", tag);
            if (c.getResponseCode() != 200) return;
            byte[] b = all(c.getInputStream());
            String s = new String(b, StandardCharsets.UTF_8);
            if (version(b) == 0 || !s.contains("loop-player") || !s.trim().endsWith("</html>")) return;
            File tmp = new File(getFilesDir(), "index.tmp");
            try (FileOutputStream o = new FileOutputStream(tmp)) { o.write(b); }
            if (tmp.renameTo(saved())) prefs.edit().putString("etag", c.getHeaderField("ETag")).apply();
        } catch (Exception ignored) { } // sin internet: se usa la que hay
    }

    /* ---------- pantalla completa ---------- */
    private void immersive() {
        Window w = getWindow();
        if (Build.VERSION.SDK_INT >= 30) {
            w.setDecorFitsSystemWindows(false);
            WindowInsetsController c = w.getInsetsController();
            if (c != null) {
                c.hide(WindowInsets.Type.systemBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean f) {
        super.onWindowFocusChanged(f);
        if (f) immersive();
    }

    /** Atrás: primero cierra lo que esté abierto; para salir hay que presionar dos veces. */
    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.nativeBack?nativeBack():false", v -> {
            if ("true".equals(v)) return;
            long now = System.currentTimeMillis();
            if (now - lastBack < 2000) finish();
            else {
                lastBack = now;
                Toast.makeText(this, "Presiona atrás otra vez para salir", Toast.LENGTH_SHORT).show();
            }
        });
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }
}
