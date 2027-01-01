package io.github.feifengark.codeinbed;

public class EndpointTest {
    public static void main(String[] args){
        String[] allowed={"100.64.0.1","100.127.255.254:51234","http://192.168.1.20:47831/#12345678","10.0.1.2","172.16.0.1","172.31.255.254"};
        String[] rejected={"http://127.0.0.1:47831","100.63.1.1","100.128.0.1","172.15.0.1","172.32.1.1","192.169.1.1",
            "https://example.com","file:///etc/passwd","javascript:alert(1)","10.0.0.1:80","10.0.0.1:65536","10.0.0.1:47831/path",
            "192.168.1.2@8.8.8.8","user@192.168.1.2","10.0.0.1?x","10.0.0.1#123","10.00.0.2","192.168.1.1:","10.0.0.1.evil.invalid"};
        for(String s:allowed){
            Endpoint e=Endpoint.parse(s);
            if(e.remote!=s.startsWith("100.")||!e.allows(e.origin+"/api/events")||e.allows(e.origin+"@evil.test/")||
                e.allows("file:///etc/hosts")||e.allows(e.origin+"0/")||e.allows("https://example.invalid/"))throw new AssertionError(s);
        }
        if(!Endpoint.parse(allowed[2]).code.equals("12345678"))throw new AssertionError("pairing URL");
        for(String s:allowed){
            Endpoint dest=Endpoint.parse(s);
            String host=dest.origin.substring(7);
            Endpoint restored=Endpoint.restore(dest.origin,host,dest.remote);
            if(restored==null||!restored.code.isEmpty()||!restored.origin.equals(dest.origin))throw new AssertionError("resume "+s);
            if(Endpoint.restore(null,host,dest.remote)!=null||Endpoint.restore(dest.origin,"",dest.remote)!=null||
                Endpoint.restore(dest.origin,host,!dest.remote)!=null||Endpoint.restore(dest.origin,host+"0",dest.remote)!=null)
                throw new AssertionError("stale state "+s);
            for(String suffix:new String[]{"/#12345678","#12345678","/api/local/status","?query","/"}){
                if(Endpoint.restore(dest.origin+suffix,host+suffix,dest.remote)!=null)throw new AssertionError("unsafe restore "+suffix);
            }
        }
        for(String s:rejected){
            try{Endpoint.parse(s);throw new AssertionError(s);}catch(IllegalArgumentException correct){}
        }
        System.out.println("Validated "+allowed.length+" accepted and "+rejected.length+" rejected endpoints, pairing fragment, navigation and PIN-free restore rules.");
    }
}
