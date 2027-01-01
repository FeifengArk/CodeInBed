package io.github.feifengark.codeinbed;

import java.net.URI;
import java.util.regex.Pattern;

final class Endpoint {
    final String origin, code;
    final boolean remote;
    private Endpoint(String host,int port,boolean tail,String pin) {
        origin="http://"+host+":"+port;
        code=pin;
        remote=tail;
    }
    private static final Pattern OCTET=Pattern.compile("0|[1-9][0-9]{0,2}");
    static Endpoint parse(String value) {
        String raw=value.trim();
        if(raw.isEmpty())throw new IllegalArgumentException("请输入电脑地址");
        if(!raw.contains("://"))raw="http://"+raw;
        URI uri;
        try{uri=URI.create(raw);}catch(Exception e){throw invalid();}
        String host=uri.getHost();
        if(!"http".equalsIgnoreCase(uri.getScheme())||host==null||uri.getRawUserInfo()!=null||
            uri.getRawQuery()!=null||!(uri.getRawPath().isEmpty()||"/".equals(uri.getRawPath())))throw invalid();
        String[] parts=host.split("\\.",-1);
        if(parts.length!=4)throw invalid();
        int[] n=new int[4];
        for(int i=0;i<4;i++){
            if(!OCTET.matcher(parts[i]).matches()||(n[i]=Integer.parseInt(parts[i]))>255)throw invalid();
        }
        boolean tail=n[0]==100&&n[1]>=64&&n[1]<=127;
        boolean home=n[0]==10||(n[0]==172&&n[1]>=16&&n[1]<=31)||(n[0]==192&&n[1]==168);
        if(!home&&!tail)throw new IllegalArgumentException("只支持家庭局域网或 Tailscale 私网地址");
        int port=uri.getPort();
        if(port==-1)port=47831;
        if(port<1024||port>65535||!(uri.getRawAuthority().equals(host)||uri.getRawAuthority().equals(host+":"+port)))throw invalid();
        String pin=uri.getRawFragment();
        if(pin!=null&&!pin.matches("[0-9]{8}"))throw invalid();
        return new Endpoint(host,port,tail,pin==null?"":pin);
    }
    boolean allows(String url) {
        if(url==null||!url.startsWith(origin+"/")||url.indexOf('\\')>=0)return false;
        try{
            URI uri=URI.create(url);
            return ("http://"+uri.getRawAuthority()).equals(origin)&&uri.getRawUserInfo()==null;
        }catch(Exception error){return false;}
    }
    // A saved Activity can only reopen the last verified address for this mode.
    // Neither pasted pairing fragments nor arbitrary WebView URLs are restorable.
    static Endpoint restore(String origin,String savedHost,boolean remote) {
        if(origin==null||savedHost==null||!origin.equals("http://"+savedHost))return null;
        try {
            Endpoint endpoint=parse(origin);
            return endpoint.remote==remote&&endpoint.origin.equals(origin)&&endpoint.code.isEmpty()?endpoint:null;
        }catch(IllegalArgumentException invalid){return null;}
    }
    private static IllegalArgumentException invalid(){
        return new IllegalArgumentException("请填写电脑「连接手机」页面显示的 IPv4 地址和端口");
    }
}
