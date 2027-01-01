package io.github.feifengark.codeinbed;

import android.app.*;
import android.content.*;
import android.content.res.ColorStateList;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.*;
import android.text.*;
import android.view.*;
import android.view.inputmethod.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.Proxy;
import java.util.concurrent.*;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final int GREEN=0xff176451, DARK=0xff18352e, MUTED=0xff57716a, PAPER=0xfff6f8f5, WHITE=0xffffffff;
    private SharedPreferences prefs;
    private LinearLayout connectionPanel;
    private final ExecutorService executor=Executors.newSingleThreadExecutor();
    private int attempt;
    private boolean remote, busy;
    private boolean foreground,rendererRetried;
    private String chatOrigin;
    private Endpoint pendingRestore;
    private int navigation;
    private EditText address;
    private TextView tip, status, tail, lan, openTail, connect;
    private WebView web;
    private LinearLayout browser;
    private ProgressBar progress;
    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    private GradientDrawable surface(int color,int radius){
        GradientDrawable b=new GradientDrawable();b.setColor(color);b.setCornerRadius(dp(radius));return b;
    }
    private LinearLayout col(boolean horizontal){
        LinearLayout v=new LinearLayout(this);v.setOrientation(horizontal?LinearLayout.HORIZONTAL:LinearLayout.VERTICAL);
        v.setGravity(horizontal?Gravity.CENTER_VERTICAL:Gravity.START);return v;
    }
    private TextView text(String s,int size,int color,boolean bold){
        TextView v=new TextView(this);v.setText(s);v.setTextSize(size);v.setTextColor(color);v.setIncludeFontPadding(false);
        v.setLineSpacing(dp(2),1);if(bold)v.setTypeface(Typeface.DEFAULT_BOLD);return v;
    }
    private TextView action(String title,View.OnClickListener fn){
        TextView v=text(title,15,GREEN,true);v.setGravity(Gravity.CENTER);v.setMinHeight(dp(46));v.setPadding(dp(10),0,dp(10),0);
        v.setFocusable(true);v.setOnClickListener(fn);v.setBackground(surface(0x00000000,13));return v;
    }
    private void add(LinearLayout box,View child,int gap){
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.topMargin=dp(gap);box.addView(child,lp);
    }
    private void flex(LinearLayout box,View child){box.addView(child,new LinearLayout.LayoutParams(0,-2,1));}
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        prefs=getSharedPreferences("computers",MODE_PRIVATE);
        remote=prefs.getBoolean("remote",true);
        CookieManager.getInstance().setAcceptCookie(true);
        WebView.setWebContentsDebuggingEnabled(false);
        home();
        if(state!=null){
            pendingRestore=restorable(state.getString("chatOrigin"));
            rendererRetried=state.getBoolean("rendererRetried");
        }
    }
    @Override protected void onSaveInstanceState(Bundle state){
        super.onSaveInstanceState(state);
        // Do not serialize the WebView, its history, a pairing URL or form fields.
        String origin=pendingRestore==null?chatOrigin:pendingRestore.origin;
        if(origin!=null){
            state.putString("chatOrigin",origin);
            state.putBoolean("rendererRetried",rendererRetried);
        }
    }
    private Endpoint restorable(String origin){
        return Endpoint.restore(origin,prefs.getString(remote?"tail":"lan",""),remote);
    }
    private void restoreIfVisible(){
        if(!foreground||pendingRestore==null||web!=null||busy||isFinishing()||isDestroyed())return;
        Endpoint dest=pendingRestore;
        pendingRestore=null;
        startConnection(dest);
    }
    private void releaseWebView(){
        WebView old=web;
        web=null;chatOrigin=null;
        if(old!=null){browser.removeView(old);old.destroy();}
    }
    private void home(){
        ++attempt;busy=false;pendingRestore=null;
        releaseWebView();
        ScrollView scroll=new ScrollView(this);scroll.setFillViewport(true);scroll.setBackgroundColor(PAPER);
        LinearLayout outer=col(false);outer.setGravity(Gravity.CENTER_HORIZONTAL);scroll.addView(outer);
        LinearLayout root=col(false);connectionPanel=root;
        int width=Math.min(getResources().getDisplayMetrics().widthPixels,dp(500));
        outer.addView(root,new LinearLayout.LayoutParams(width,-2));
        root.setPadding(dp(22),dp(30),dp(22),dp(20));
        LinearLayout brand=col(true);
        ImageView icon=new ImageView(this);icon.setImageResource(R.drawable.launcher);
        brand.addView(icon,new LinearLayout.LayoutParams(dp(46),dp(46)));
        TextView name=text("CodeInBed",23,DARK,true);name.setPadding(dp(12),0,0,0);flex(brand,name);
        TextView badge=text("Android",12,GREEN,true);badge.setBackground(surface(0xffe1eee6,16));
        badge.setPadding(dp(11),dp(6),dp(11),dp(6));brand.addView(badge);add(root,brand,0);
        add(root,text("连接你的电脑",29,DARK,true),34);
        add(root,text("在手机上继续电脑里的 Codex 对话",15,MUTED,false),9);
        LinearLayout tabs=col(true);tabs.setBackground(surface(0xffe6ede8,16));tabs.setPadding(dp(4),dp(4),dp(4),dp(4));
        tail=action("远程连接",v->choose(true));lan=action("局域网",v->choose(false));flex(tabs,tail);flex(tabs,lan);add(root,tabs,26);
        LinearLayout card=col(false);card.setPadding(dp(18),dp(20),dp(18),dp(18));card.setBackground(surface(WHITE,21));add(root,card,18);
        add(card,text("电脑地址",14,DARK,true),0);
        address=new EditText(this);address.setSingleLine(true);address.setTextSize(17);address.setTextColor(DARK);
        address.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_URI|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        address.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);address.setSaveEnabled(false);
        address.setImeOptions(EditorInfo.IME_ACTION_GO|EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        address.setOnEditorActionListener((v,i,e)->{if(i==EditorInfo.IME_ACTION_GO){startConnection();return true;}return false;});
        address.setBackground(surface(PAPER,12));address.setPadding(dp(12),dp(15),dp(12),dp(15));add(card,address,10);
        status=text("",14,MUTED,false);add(card,status,12);
        connect=action("连接电脑",v->startConnection());connect.setTextSize(17);connect.setMinHeight(dp(54));connect.setTextColor(WHITE);
        connect.setBackground(surface(GREEN,15));add(card,connect,17);
        tip=text("",14,MUTED,false);tip.setLineSpacing(dp(5),1);add(root,tip,19);
        openTail=action("打开 Tailscale  ↗",v->{
            Intent it=getPackageManager().getLaunchIntentForPackage("com.tailscale.ipn");
            if(it==null)it=new Intent(Intent.ACTION_VIEW,Uri.parse("https://tailscale.com/download/android"));
            try{startActivity(it);}catch(ActivityNotFoundException ex){notice("请先安装并打开 Tailscale");}
        });
        openTail.setBackground(surface(0xffe4efe8,14));add(root,openTail,14);
        TextView foot=action("清除本机配对记录",v->forget());foot.setTextSize(13);foot.setTextColor(MUTED);add(root,foot,18);
        setContentView(scroll);choose(remote);
    }
    private void choose(boolean r){
        if(busy)return;
        remote=r;
        tail.setBackground(surface(r?WHITE:0,12));lan.setBackground(surface(r?0:WHITE,12));
        tail.setTextColor(r?GREEN:MUTED);lan.setTextColor(r?MUTED:GREEN);
        tail.setSelected(r);lan.setSelected(!r);
        address.setHint(r?"100.x.x.x:47831":"192.168.x.x:47831");
        address.setText(prefs.getString(r?"tail":"lan",r?Defaults.TAIL:Defaults.LAN));address.setSelection(address.length());
        status.setTextColor(MUTED);status.setText("进入后按电脑提示配对。可直接粘贴配对链接。");
        tip.setText(r?"手机和电脑需接入同一 Tailscale 私网。在电脑端启用「远程连接」，保持电脑在线。":"手机和电脑需连接同一可信家庭网络。请在电脑上启用局域网连接。局域网使用明文 HTTP。");
        openTail.setVisibility(r?View.VISIBLE:View.GONE);
    }
    private void notice(String msg){status.setTextColor(0xffad4734);status.setText(msg);}
    private void startConnection(){
        if(busy)return;
        final Endpoint dest;
        try{dest=Endpoint.parse(address.getText().toString());}
        catch(IllegalArgumentException e){notice(e.getMessage());return;}
        if(dest.remote!=remote){notice(dest.remote?"这是 Tailscale 地址，请选择远程连接":"这是家庭网络地址，请选择局域网");return;}
        rendererRetried=false;
        startConnection(dest);
    }
    private void startConnection(Endpoint dest){
        ((InputMethodManager)getSystemService(INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(address.getWindowToken(),0);
        busy=true;address.setEnabled(false);connect.setAlpha(.7f);connect.setText("正在连接…");
        status.setTextColor(MUTED);status.setText("正在检查 CodeInBed 服务");
        final int token=++attempt;
        executor.execute(()->{
            String error=probe(dest);
            runOnUiThread(()->{
                if(isDestroyed()||isFinishing()||attempt!=token)return;
                busy=false;address.setEnabled(true);connect.setAlpha(1);connect.setText("连接电脑");
                if(error!=null){notice(error);return;}
                String host=dest.origin.substring(7);
                prefs.edit().putBoolean("remote",remote).putString(remote?"tail":"lan",host).apply();
                address.setText(host);showChat(dest);
            });
        });
    }
    // Validate the current service before sending any pasted pairing fragment.
    private static String probe(Endpoint dest){
        HttpURLConnection c=null;
        String wrong="该地址未返回 CodeInBed 配对信息，请核对入口和端口。";
        try{
            c=(HttpURLConnection)new URL(dest.origin+"/pair/mode").openConnection(Proxy.NO_PROXY);
            c.setConnectTimeout(dest.remote?12000:6000);
            c.setReadTimeout(dest.remote?10000:5000);
            c.setInstanceFollowRedirects(false);c.setUseCaches(false);
            int status=c.getResponseCode();
            if(status!=200)return "电脑返回 HTTP "+status+"，请检查 CodeInBed 的连接设置和端口。";
            try(InputStream in=c.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
                byte[] buf=new byte[512];int n;
                while((n=in.read(buf))!=-1){if(out.size()+n>2048)return wrong;out.write(buf,0,n);}
                JSONObject json=new JSONObject(out.toString("UTF-8"));
                return json.opt("pairCode") instanceof Boolean && json.opt("remember") instanceof Boolean?null:wrong;
            }
        }catch(java.net.SocketTimeoutException timeout){
            return dest.remote?"连接超时。请在 Tailscale 中确认电脑在线，再检查电脑端的远程入口。":"局域网连接超时，请检查 Wi-Fi 和电脑防火墙。";
        }catch(java.net.ConnectException refused){
            return "无法连接指定端口，请确认电脑端服务已启动，地址和端口与「连接手机」页面一致。";
        }catch(org.json.JSONException invalid){
            return wrong;
        }catch(Exception error){
            return dest.remote?"无法访问远程地址，请确认两端 Tailscale 均已连接同一私网。":"无法访问局域网地址，请检查手机 Wi-Fi 和电脑网络。";
        }finally{if(c!=null)c.disconnect();}
    }
    @SuppressWarnings("deprecation")
    private void showChat(Endpoint requested){
        final Endpoint dest=Endpoint.parse(requested.origin);
        connectionPanel=null;
        browser=col(false);browser.setBackgroundColor(WHITE);
        LinearLayout bar=col(true);bar.setBackgroundColor(PAPER);
        TextView back=action("‹  连接",v->leave());back.setTextSize(14);bar.addView(back);
        TextView label=text((remote?"Tailscale":"局域网")+"  ·  "+dest.origin.substring(7),12,MUTED,false);
        label.setSingleLine(true);label.setEllipsize(TextUtils.TruncateAt.END);label.setGravity(Gravity.CENTER);flex(bar,label);
        TextView retry=action("刷新",v->{
            WebView current=web;
            if(current==null)return;
            new AlertDialog.Builder(this).setMessage("新版网页在开启「记住已配对的手机」时可恢复本机保存的草稿。刷新前请先复制重要内容。")
                .setNegativeButton("取消",null).setPositiveButton("刷新",(d,i)->{
                    if(web==current)current.loadUrl(dest.origin+"/");
                }).show();
        });
        retry.setTextSize(14);bar.addView(retry);add(browser,bar,0);
        progress=new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);
        progress.setProgressTintList(ColorStateList.valueOf(GREEN));
        browser.addView(progress,new LinearLayout.LayoutParams(-1,dp(2)));
        web=new WebView(this);web.setBackgroundColor(WHITE);web.setSaveFromParentEnabled(false);
        WebSettings s=web.getSettings();
        s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);s.setAllowFileAccess(false);s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);s.setAllowUniversalAccessFromFileURLs(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);s.setSupportMultipleWindows(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);s.setCacheMode(WebSettings.LOAD_DEFAULT);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
        web.setWebChromeClient(new WebChromeClient(){
            @Override public void onProgressChanged(WebView w,int value){
                if(w==web){progress.setProgress(value);progress.setVisibility(value==100?View.GONE:View.VISIBLE);}
            }
        });
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest req){
                return !dest.allows(req.getUrl().toString());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest req){
                if(dest.allows(req.getUrl().toString()))return null;
                return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",null,new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageStarted(WebView w,String url,Bitmap favicon){
                if(w==web){++navigation;chatOrigin=null;}
            }
            @Override public void onPageFinished(WebView w,String url){
                if(w!=web||!dest.allows(url))return;
                CookieManager.getInstance().flush();w.clearHistory();
                final int page=navigation;
                w.evaluateJavascript("!!document.getElementById('promptInput')",value->{
                    if(w==web&&page==navigation)chatOrigin="true".equals(value)?dest.origin:null;
                });
            }
            @Override public void onReceivedError(WebView w,WebResourceRequest req,WebResourceError error){
                if(w==web&&req.isForMainFrame()){home();notice("电脑连接已断开，请检查网络后重新连接。");}
            }
            @Override public boolean onRenderProcessGone(WebView w,RenderProcessGoneDetail detail){
                if(w!=web)return true;
                Endpoint retry=rendererRetried?null:restorable(chatOrigin);
                home();
                if(retry==null)notice("网页进程已退出，请重新连接。");
                else{
                    rendererRetried=true;pendingRestore=retry;
                    restoreIfVisible();
                }
                return true;
            }
        });
        browser.addView(web,new LinearLayout.LayoutParams(-1,0,1));setContentView(browser);
        web.loadUrl(dest.origin+"/"+(requested.code.isEmpty()?"":"#"+requested.code));
    }
    private void leave(){
        new AlertDialog.Builder(this).setTitle("返回连接页？").setMessage("电脑上的任务会继续。新版网页在开启「记住已配对的手机」时可恢复本机保存的草稿，重要内容请先复制。")
            .setNegativeButton("留下",null).setPositiveButton("返回",(d,i)->home()).show();
    }
    private void forget(){
        if(busy)return;
        new AlertDialog.Builder(this).setTitle("清除配对记录？").setMessage("清除这台手机中的配对、地址和网页偏好。电脑上的任务不会停止。")
            .setNegativeButton("取消",null).setPositiveButton("清除",(d,i)->{
                pendingRestore=null;chatOrigin=null;
                prefs.edit().clear().apply();WebStorage.getInstance().deleteAllData();
                CookieManager.getInstance().removeAllCookies(ok->{CookieManager.getInstance().flush();choose(remote);status.setText("已清除手机中的配对记录。");});
            }).show();
    }
    @Override public void onConfigurationChanged(android.content.res.Configuration next){
        super.onConfigurationChanged(next);
        if(connectionPanel!=null){
            ViewGroup.LayoutParams p=connectionPanel.getLayoutParams();
            p.width=Math.min(getResources().getDisplayMetrics().widthPixels,dp(500));
            connectionPanel.setLayoutParams(p);
        }
    }
    @Override public void onBackPressed(){if(web!=null)leave();else super.onBackPressed();}
    @Override protected void onPause(){foreground=false;if(web!=null)web.onPause();CookieManager.getInstance().flush();super.onPause();}
    @Override protected void onResume(){super.onResume();foreground=true;if(web!=null)web.onResume();restoreIfVisible();}
    @Override protected void onDestroy(){
        ++attempt;executor.shutdownNow();
        releaseWebView();super.onDestroy();
    }
}
