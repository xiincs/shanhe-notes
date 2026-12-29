package io.github.xiincs.shanhe.notes;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Build;
import android.print.PrintManager;
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.*;
import android.widget.Toast;
import android.widget.FrameLayout;
import android.view.WindowInsetsController;
import java.io.*;
import java.util.Locale;

public final class Notebook extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static WebResourceResponse downloadWechat(String raw) {
        java.net.HttpURLConnection conn = null;
        try {
            if (raw == null || raw.length() > 4096 ||
                !raw.matches("https://(?:(?:mmecoa|mmbiz)\\.qpic|(?:mmbiz|wx|thirdwx)\\.qlogo)\\.cn/.*"))
                throw new IOException();
            conn = (java.net.HttpURLConnection)new java.net.URL(raw).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(15000);
            if (conn.getResponseCode() != 200 || conn.getContentType() == null) throw new IOException();
            String mime = conn.getContentType().split(";")[0].trim().toLowerCase(Locale.ROOT);
            if (!mime.matches("image/(gif|png|jpeg|webp)")) throw new IOException();
            try (InputStream input = conn.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buffer = new byte[32768];
                int n;
                while ((n = input.read(buffer)) > 0) {
                    if (out.size() + n > 20 * 1024 * 1024) throw new IOException();
                    out.write(buffer, 0, n);
                }
                return new WebResourceResponse(mime, null, new ByteArrayInputStream(out.toByteArray()));
            }
        } catch (IOException ex) {
            return new WebResourceResponse("text/plain", "UTF-8", null);
        } finally {
            if (conn != null) conn.disconnect();
        }
    }
    private static final int OPEN = 41, SAVE = 42;
    private WebView web;
    private android.widget.ImageView launch;
    private final Runnable startupTimeout = () -> {
        if (launch == null) return;
        reveal();
        notifyUser("启动超时，请重新打开笔记");
    };

    private void reveal() {
        if (launch == null) return;
        frame.removeCallbacks(startupTimeout);
        frame.removeView(launch);
        launch = null;
    }
    private FrameLayout frame;
    private ValueCallback<Uri[]> chooser;
    private final Exporter exporter = new Exporter();

    private void notifyUser(String message) {
        runOnUiThread(() -> Toast.makeText(Notebook.this, message, Toast.LENGTH_LONG).show());
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        frame = new FrameLayout(this);
        launch = new android.widget.ImageView(this);
        launch.setBackgroundColor(0xff0d1224);
        launch.setScaleType(android.widget.ImageView.ScaleType.CENTER);
        launch.setImageResource(R.drawable.launch_motion);
        frame.addView(launch, -1, -1);
        setContentView(frame);
        ((android.graphics.drawable.Animatable)launch.getDrawable()).start();
        frame.postDelayed(startupTimeout, 15000);
        web = new WebView(this);
        // Let WebView provide selection handles and clipboard actions for text.
        // WebView draws through its own padding. Inset the containing view so
        // system bars, display cutouts and the keyboard never cover editor chrome.
        frame.addView(web, 0, new FrameLayout.LayoutParams(-1, -1));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            frame.setOnApplyWindowInsetsListener((v,insets) -> {
                android.graphics.Insets pad = insets.getInsets(WindowInsets.Type.systemBars() |
                    WindowInsets.Type.ime() | WindowInsets.Type.displayCutout());
                frame.setPadding(pad.left,pad.top,pad.right,pad.bottom);
                return WindowInsets.CONSUMED;
            });
            frame.requestApplyInsets();
        }
        exporter.setNight(false);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setBlockNetworkLoads(false);
        web.addJavascriptInterface(exporter,"ShanheFiles");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri uri=req.getUrl();
                if (local(uri)) return false;
                if (req.isForMainFrame() && req.hasGesture() && "https".equals(uri.getScheme())) {
                    try {startActivity(new Intent(Intent.ACTION_VIEW,uri));}
                    catch(Exception ex) {notifyUser("未找到浏览器");}
                }
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest req) {
                Uri uri=req.getUrl();
                if (SyncSite.AUTHORITY.equals(uri.getEncodedAuthority()) &&
                    "https".equals(uri.getScheme()) && !req.isForMainFrame() &&
                    uri.getEncodedPath().startsWith("/api/v1/device/")) return null;
                if (!local(uri)) return new WebResourceResponse("text/plain","UTF-8",null);
                String path = uri.getPath();
                if ("/api/v1/admin/wechat-image".equals(path) && "POST".equals(req.getMethod()) && !req.isForMainFrame())
                    return downloadWechat(uri.getQueryParameter("url"));
                if(path==null || path.contains("..") || path.contains("\\")) return new WebResourceResponse("text/plain","UTF-8",null);
                String file = req.isForMainFrame() ? "index.html" : path.substring(1);
                String ext=file.substring(file.lastIndexOf('.')+1).toLowerCase(Locale.ROOT);
                String mime=MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                switch(ext) {
                    case "js": mime="application/javascript"; break;
                    case "css": mime="text/css"; break;
                    case "html": mime="text/html"; break;
                    case "woff2": mime="font/woff2"; break;
                    case "svg": mime="image/svg+xml"; break;
                    case "webmanifest": mime="application/manifest+json"; break;
                }
                try {
                    return new WebResourceResponse(mime==null?"application/octet-stream":mime, "UTF-8",getAssets().open(file));
                } catch(IOException ex) {return new WebResourceResponse("text/plain","UTF-8",null);}
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage m) {
                if (m.messageLevel()==ConsoleMessage.MessageLevel.ERROR) {
                    android.util.Log.e("NotesWeb","Renderer error at line "+m.lineNumber());
                }
                return true;
            }
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> result, FileChooserParams params) {
                if (chooser!=null) chooser.onReceiveValue(null);
                chooser=result;
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
                boolean multiple=params.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE;
                pick.setType(multiple?"*/*":"image/*");
                pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,multiple);
                try {startActivityForResult(pick,OPEN);} catch(Exception e) {
                    chooser=null;result.onReceiveValue(null);notifyUser("无法打开系统文件选择器");
                }
                return true;
            }
        });
        web.loadUrl("https://"+HOST+"/index.html");
    }

    private boolean local(Uri uri) {
        return HOST.equals(uri.getHost()) && "https".equals(uri.getScheme()) && uri.getPort()==-1;
    }

    public final class Exporter {
        private ByteArrayOutputStream buffer;
        private String filename;
        private byte[] ready;
        @JavascriptInterface public synchronized void begin(String name) {
            if (ready!=null || name.length()>180 || !name.matches("[^/\\\\]+\\.(zip|md|pdf|svg|png)")) return;
            buffer=new ByteArrayOutputStream();
            filename=name;
        }
        @JavascriptInterface public synchronized void append(String part) {
            if (buffer==null) return;
            if (buffer.size()>68*1024*1024) {buffer=null;notifyUser("文件过大，请分篇导出");return;}
            byte[] bytes=Base64.decode(part,Base64.DEFAULT);
            buffer.write(bytes,0,bytes.length);
        }
        @JavascriptInterface public synchronized void finish() {
            if (buffer==null) return;
            ready=buffer.toByteArray();
            buffer=null;
            runOnUiThread(() -> {
                Intent save=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
                save.setType(filename.endsWith(".pdf") ? "application/pdf" :
                    filename.endsWith(".svg") ? "image/svg+xml" : filename.endsWith(".png") ? "image/png" :
                    filename.endsWith(".zip") ? "application/zip" : "text/markdown");
                save.putExtra(Intent.EXTRA_TITLE,filename);
                try {startActivityForResult(save,SAVE);}
                catch(Exception e){ready=null;notifyUser("无法打开系统保存窗口");}
            });
        }
        @JavascriptInterface public void painted() {
            runOnUiThread(() -> {
                if (launch == null || isDestroyed()) return;
                web.postVisualStateCallback(1, new WebView.VisualStateCallback() {
                    @Override public void onComplete(long id) { reveal(); }
                });
            });
        }
        @JavascriptInterface public void setNight(boolean dark) {
            runOnUiThread(() -> {
                int surface = dark ? 0xff161b23 : 0xffffffff;
                frame.setBackgroundColor(surface);
                // Earlier Android versions draw opaque bars above the inset frame.
                if (Build.VERSION.SDK_INT < 35) {
                    getWindow().setStatusBarColor(surface);
                    getWindow().setNavigationBarColor(surface);
                }
                if (Build.VERSION.SDK_INT >= 30) {
                    WindowInsetsController controller = getWindow().getInsetsController();
                    int bars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS |
                        WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                    if (controller != null) controller.setSystemBarsAppearance(dark ? 0 : bars, bars);
                } else {
                    View decor = getWindow().getDecorView();
                    int bars = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                    int flags = decor.getSystemUiVisibility();
                    decor.setSystemUiVisibility(dark ? flags & ~bars : flags | bars);
                }
            });
        }
        @JavascriptInterface public void printDocument() {
            runOnUiThread(() -> {
                PrintManager print=(PrintManager)getSystemService(PRINT_SERVICE);
                String name="山河笔记";
                print.print(name,web.createPrintDocumentAdapter(name),null);
            });
        }
        synchronized void write(Uri target) {
            final byte[] data=ready;
            ready=null;
            if (target==null || data==null || !"content".equals(target.getScheme())) return;
            new Thread(() -> {
                try(OutputStream out=getContentResolver().openOutputStream(target,"wt")){
                    if(out==null) throw new IOException();
                    out.write(data);
                    notifyUser("文件已导出");
                } catch(IOException ex) {notifyUser("导出失败，请检查可用空间");}
            }).start();
        }
    }

    @Override protected void onActivityResult(int request,int result,Intent intent) {
        super.onActivityResult(request,result,intent);
        if(request==OPEN && chooser!=null) {
            Uri[] uris=null;
            if(result==RESULT_OK && intent!=null) {
                if(intent.getClipData()!=null) {
                    int count=intent.getClipData().getItemCount();
                    uris=new Uri[count];
                    for(int i=0;i<count;i++) uris[i]=intent.getClipData().getItemAt(i).getUri();
                } else if(intent.getData()!=null) uris=new Uri[]{intent.getData()};
            }
            if(uris!=null) for(Uri item:uris) if(item==null || !"content".equals(item.getScheme())) {uris=null;break;}
            chooser.onReceiveValue(uris);
            chooser=null;
        } else if(request==SAVE) exporter.write(result==RESULT_OK && intent!=null ? intent.getData() : null);
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("!!document.querySelector('.context-menu,.menu,.dialog,.mobile-tree,.search-layer,.zen,.cm-search')", value -> {
            if("true".equals(value)) web.evaluateJavascript("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))",null);
            else if(web.canGoBack()) web.goBack();
            else moveTaskToBack(true);
        });
    }
    @Override protected void onResume() {
        super.onResume();
        if(web!=null) web.evaluateJavascript("window.dispatchEvent(new Event('afterprint'))",null);
    }
    @Override protected void onDestroy() {
        reveal();
        web.destroy();
        super.onDestroy();
    }
}
