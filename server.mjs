import path from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {gzip} from 'node:zlib';
import {readFile} from 'node:fs/promises';
import {getUpdates} from './updates.mjs';
import {Bridge} from './bridge.mjs';
import {cleanPath,detectCodex} from './codex-path.mjs';
import {displayText} from './activity.mjs';
import {Tasks} from './tasks.mjs';
import {root,ip,local,remoteIp,permits,networks,plannedNetwork,commitNetwork,suspendNetwork,allocate,retire,publish,validateSettings,settings,save,fail as err} from './network.mjs';
import {authorized,recoveryScope,syncCookie,queuePermission,renew,forget,resetMode,changeTrust,pairing,decide,pairAction,requests} from './access.mjs';

const initialCli=await detectCodex(settings.codexPath).catch(error=>({ok:false,error:error.message}));
let bridge=new Bridge(initialCli),switching=false,creating=0;
function cliInfo(cli){
  const {ok,file,version,source,error}=cli;
  return {ok,file,version,source,error};
}
const csrf=randomBytes(24).toString('hex');
const streams=new Set();
let listener,warning='',changing=false;
const address=host=>host?'http://'+host+':'+listener.port+'/':'';
const localUrl=()=> 'http://'+local+':'+listener.port+'/';
const count=()=>bridge.active.size+bridge.starting.size+tasks.busy.size+creating+
  [...tasks.queued.values()].filter(item=>!item.nativeId&&item.state!=='held').length;
function kick(mode){
  tasks.revokeQueue(mode);
  for(const res of streams){
    const host=res.socket?.localAddress;
    if(host!==local&&(!mode||host===(mode==='remote'?remoteIp:ip)))res.end();
  }
}
const files = new Map([['/', ['index.html','text/html']], ['/app.js',['app.js','text/javascript']], ['/style.css',['style.css','text/css']]]);
const localFiles = new Map([['/connect',['connect.html','text/html']],['/connect.css',['connect.css','text/css']],['/connect.js',['connect.js','text/javascript']]]);
localFiles.set('/updates.js',['updates.js','text/javascript']);
localFiles.set('/updates.css',['updates.css','text/css']);
files.set('/bedside.svg',['bedside.svg','image/svg+xml']);
const headers = {
  'Cache-Control':'no-store',
  'Content-Security-Policy':"default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options':'nosniff', 'X-Frame-Options':'DENY',
  'Referrer-Policy':'no-referrer', 'Cross-Origin-Resource-Policy':'same-origin',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()'
};

for(const key of ['settings.css','settings.js','surface.css','insets.css','controls.js','progress.js','connection.js','recovery.js'])files.set('/'+key,[key,key.endsWith('.css')?'text/css':'text/javascript']);
// Only public application assets are reusable across navigations. Restarting
// the service invalidates the whole module graph, including relative imports.
const assetVersion=randomBytes(8).toString('hex');
const asset=name=>readFile(path.join(root,'public',name),'utf8');
function acceptsGzip(value=''){
  const offered=value.toLowerCase().split(',').map(part=>part.trim().split(/\s*;\s*/));
  const match=offered.find(([coding])=>coding==='gzip')||offered.find(([coding])=>coding==='*');
  return !!match&&(!match[1]||/^q=(?:1(?:\.0{0,3})?|0\.[0-9]{1,3})$/.test(match[1])&&Number(match[1].slice(2))>0);
}
function respond(res,status,type,body,extra={},compress=true,scope){
  const bytes=Buffer.from(body);
  const fields={...headers,'Content-Type':type+'; charset=utf-8','Vary':'Accept-Encoding',...extra};
  const unchanged=extra.ETag&&res.req.headers['if-none-match']===extra.ETag;
  const send=(data,encoding={})=>{
    if(res.destroyed||res.writableEnded)return;
    if(scope!==undefined){
      // The grant may have changed while Codex or gzip was working. Never
      // overwrite a newer pairing with a late response from an old request.
      const current=recoveryScope(res.req);
      if(current===null)return json(res,401,{error:'请先连接电脑。'});
      if(current!==scope)return json(res,409,{error:'配对设置已变化，请刷新页面。'});
      syncCookie(res.req,res);
    }
    if(unchanged){
      res.writeHead(304,fields);
      return res.end();
    }
    res.writeHead(status,{...fields,...encoding,'Content-Length':data.length});
    res.end(data);
  };
  if(unchanged||!compress||bytes.length<1024||!acceptsGzip(res.req.headers['accept-encoding']))return send(bytes);
  gzip(bytes,{level:4},(error,out)=>{
    if(error||out.length>=bytes.length)return send(bytes);
    send(out,{'Content-Encoding':'gzip'});
  });
}
function json(res,status,data){
  const route=res.req.url.split('?')[0];
  const read=status===200&&res.req.method==='GET'&&route.startsWith('/api/')&&!route.startsWith('/api/local/');
  const extra={};
  let scope;
  if(read&&(route==='/api/bootstrap'||route==='/api/threads')){
    scope=recoveryScope(res.req);
    if(route==='/api/bootstrap')data={...data,recoveryScope:scope};
    else extra['X-Recovery-Scope']=scope;
  }
  const body=JSON.stringify(data);
  // Authenticate and read the latest state before comparing client validators.
  if(read&&/^\/api\/(?:threads(?:\/[\w-]+)?|trash)$/.test(route)){
    extra.ETag='W/"'+createHash('sha256').update(body).digest('base64url')+'"';
  }
  return respond(res,status,'application/json',body,extra,read,scope);
}
async function page(res,name,type,version){
  let data=await asset(name);
  const extra={};
  let scope;
  if(name==='pair.html'){
    // Avoid two extra round trips before an unpaired phone can enter its PIN.
    // Only include the public mode flags. The PIN stays on the computer.
    const [style,insets,script,icon]=await Promise.all(['style.css','insets.css','pair.js','bedside.svg'].map(asset));
    const nonce=randomBytes(18).toString('base64');
    extra['Content-Security-Policy']=headers['Content-Security-Policy'].replace(/(style|script)-src 'self'/g,"$& 'nonce-"+nonce+"'");
    data=data.replace('<html lang="zh-CN">','<html lang="zh-CN" data-pair-code="'+settings.pairCode+'" data-remember="'+settings.remember+'">')
      .replaceAll('/bedside.svg','data:image/svg+xml;base64,'+Buffer.from(icon).toString('base64'))
      .replace('<link rel="stylesheet" href="/style.css">',()=>'<style nonce="'+nonce+'">'+style+'</style>')
      .replace('<link rel="stylesheet" href="/insets.css">',()=>'<style nonce="'+nonce+'">'+insets+'</style>')
      .replace('<script type="module" src="/pair.js"></script>',()=>'<script type="module" nonce="'+nonce+'">'+script+'</script>');
  }else if(name==='index.html'){
    scope=recoveryScope(res.req);
    data=data.replace('<html lang="zh-CN">','<html lang="zh-CN" data-recovery-scope="'+scope+'">');
    data=data.replace(/(href|src)="(\/[\w-]+\.(?:js|css|svg))"/g,'$1="$2?v='+assetVersion+'"');
  }else if(version===assetVersion&&files.has('/'+name)){
    extra['Cache-Control']='private, max-age=86400, immutable';
    if(name.endsWith('.js'))data=data.replace(/(from ['"]\.\/[\w-]+\.js)(['"])/g,'$1?v='+assetVersion+'$2');
  }
  return respond(res,200,type,data,extra,true,scope);
}
function allowed(req) {
  const remote = req.socket.remoteAddress;
  if (!permits(req.socket.localAddress,remote)) return false;
  const hosts = req.socket.localAddress === local ? [local,'localhost'] : [req.socket.localAddress];
  if (!hosts.some(host=> req.headers.host === host + ':' + req.socket.localPort)) return false;
  const origin = 'http://' + req.headers.host;
  if (req.headers.origin && req.headers.origin !== origin) return false;
  const home = req.method==='GET' && req.url==='/' && req.headers['sec-fetch-mode']==='navigate';
  if (!home && req.headers['sec-fetch-site'] && !['none','same-origin'].includes(req.headers['sec-fetch-site'])) return false;
  if (req.headers['x-forwarded-for'] || req.headers.forwarded) return false;
  return true;
}
async function body(req) {
  if (req.headers['x-csrf-token'] !== csrf) throw err(403,'页面已过期，请刷新页面。');
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) throw err(415,'请求格式有误。');
  const chunks = [];
  let len = 0;
  for await (const chunk of req) {
    if ((len += chunk.length) > 256 * 1024) throw err(413,'请缩短消息后再发。');
    chunks.push(chunk);
  }
  try {
    const obj = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj;
  } catch {}
  throw err(400,'无法读取请求。');
}
function broadcast(event) {
  const s = 'data: ' + JSON.stringify(event) + '\n\n';
  for (const res of streams) {
    if (res.writableLength > 1024 * 1024) res.destroy();
    else res.write(s);
  }
}

let tasks=new Tasks(bridge,broadcast);
setInterval(()=>{
  for(const res of streams){
    if(res.destroyed||res.writableEnded||!res.socket){streams.delete(res);continue;}
    if(!allowed(res.req)||!authorized(res.req)){res.end();continue;}
    if(res.writableLength>1024*1024){res.destroy();continue;}
    // EventSource hides comment frames, so the client needs a named event to
    // detect a connection that is still marked OPEN after a sleep or handover.
    res.write('event: heartbeat\ndata: '+Date.now()+'\n\n');
  }
},10000).unref();
function info(){
  const net=networks(),host=net.lanIp||net.remoteIp;
  return {name:'codeinbed',version:2,pid:process.pid,lan:!!host,networks:{...net,warning},port:listener.port,address:address(host),localUrl:localUrl(),
    bundledNode:process.execPath.toLowerCase()===path.join(root,'bin','node.exe').toLowerCase(),
    active:count(),csrf,settings,warning,codex:cliInfo(bridge.cli)};
}
function notifyPort(){
  for(const stream of streams)stream.write('event: port\ndata: '+JSON.stringify({port:listener.port})+'\n\n');
}
function retireUnused(previous,next){
  retire(previous.servers.filter(s=>!next.servers.includes(s)));
}
async function applyNetwork({mode,address:target}){
  if(changing)throw err(409,'正在更改网络，请稍候。');
  changing=true;
  const previous=listener;
  let next;
  try{
    const plan=plannedNetwork(mode,target);
    next=await allocate(handle,{...settings,preferredPort:previous.port},previous,plan.hosts);
    const oldHost=mode==='remote'?remoteIp:ip;
    await commitNetwork(plan);
    listener=next;
    resetMode(mode);
    if(oldHost&&oldHost!==target){
      tasks.revokeQueue(mode);
      for(const stream of streams)if(stream.socket?.localAddress===oldHost)stream.end();
    }
    if(next!==previous){
      if(next.port!==previous.port)notifyPort();
      retireUnused(previous,next);
    }
    warning=await publish(listener.port);
    return info();
  }catch(e){
    if(next&&next!==listener)retireUnused(next,previous);
    throw e;
  }finally{changing=false;}
}
async function applySettings(body){
  if(changing)throw err(409,'正在切换端口，请稍候。');
  changing=true;
  let next,candidate,verified;
  try{
    const old={...settings};
    const prefs=validateSettings({...settings,...body});
    if(prefs.codexPath!==old.codexPath||body.recheckCodex===true){
      prefs.codexPath=cleanPath(prefs.codexPath);
      verified=await detectCodex(prefs.codexPath);
      if(verified.file!==bridge.cli.file||verified.version!==bridge.cli.version){
        if(count()||[...bridge.drafts.keys()].some(id=>!tasks.trashDrafts.has(id)))throw err(409,'请先结束网页任务，并发送或移除空白草稿，再切换 Codex。');
        switching=true;
        candidate=new Bridge(verified);
        try{await candidate.start();await candidate.models();}
        catch{throw err(400,'此路径的 Codex 无法启动对话服务，请检查版本和登录状态。');}
      }
    }
    next=await allocate(handle,prefs,listener);
    const previous=listener;
    await save('settings.json',prefs);
    Object.assign(settings,prefs);
    if(candidate){
      const oldBridge=bridge;
      bridge=candidate;candidate=null;tasks=new Tasks(bridge,broadcast);
      oldBridge.close();
      broadcast({type:'codex'});
    }else if(verified)bridge.cli=verified;
    listener=next;
    await changeTrust(old,kick);
    if(previous!==next){
      warning=await publish(listener.port);
      notifyPort();
      setTimeout(()=>retire(previous.servers),1000).unref();
    }
    return info();
  }catch(e){if(next&&next!==listener)retire(next.servers);throw e;}
  finally{candidate?.close();switching=false;changing=false;}
}
async function route(req,res){
  if(!allowed(req))throw err(403,'仅允许从本机、指定局域网或已启用的 Tailscale 私网直接访问。');
  const url=new URL(req.url,'http://localhost'),key=url.pathname;
  const get=req.method==='GET',post=req.method==='POST';
  const onPC=req.socket.localAddress===local&&req.socket.remoteAddress===local;
  if(get&&key==='/disclaimer'){
    const notice=await readFile(path.join(root,'DISCLAIMER.md'));
    res.writeHead(200,{...headers,'Content-Type':'text/plain; charset=utf-8'});
    return res.end(notice);
  }
  if(get&&key==='/favicon.ico'){res.writeHead(204,headers);return res.end();}
  if(onPC&&key.startsWith('/api/local/')){
    const op=key.slice('/api/local/'.length);
    if(get&&op==='requests')return json(res,200,{requests:requests(),csrf});
    if(get&&op==='status')return json(res,200,info());
    const params=new URL(req.url,'http://localhost').searchParams;
    if(get&&op==='updates')return json(res,200,await getUpdates(params.get('check')==='1'));
    if(get&&op==='pairing'){
      const state=info(),mode=params.get('mode')==='remote'?'remote':'lan';
      const host=mode==='remote'?state.networks.remoteIp:state.networks.lanIp;
      return json(res,200,{...state,mode,...await pairing(address(host),mode)});
    }
    if(post){
      const b=await body(req);
      if(op==='network')return json(res,200,await applyNetwork(b));
      if(op==='codex-check')return json(res,200,cliInfo(await detectCodex(b.codexPath)));
      if(op==='settings')return json(res,200,await applySettings(b));
      if(op==='renew'){
        if(!ip&&!remoteIp)throw err(409,'请先启用一种手机连接方式。');
        renew(true,['lan','remote'].includes(b.mode)?b.mode:undefined);return json(res,200,{ok:true});
      }
      if(op==='forget'){await forget(kick);renew();return json(res,200,{ok:true});}
      if(op==='decide'){decide(b.id,b.allow===true);return json(res,200,{ok:true});}
      if(op==='stop'){
        if(count()||changing)throw err(409,'请先等待网页任务结束，或撤回排队消息。');
        res.once('finish',()=>setTimeout(close,50));
        return json(res,200,{ok:true});
      }
    }
  }
  if(!onPC&&(key.startsWith('/api/local/')||localFiles.has(key)))throw err(401,'请在电脑上管理配对。');
  const paired=authorized(req);
  if(get&&key==='/pair/mode')return json(res,200,{paired,pairCode:settings.pairCode,remember:settings.remember});
  if(!paired){
    if(post&&['/pair','/pair/request','/pair/check'].includes(key))return json(res,200,await pairAction(req,res,key,kick));
    if(!get||!['/','/style.css','/insets.css','/pair.js','/bedside.svg'].includes(key))throw err(401,'请先连接电脑。');
  }
  if(paired&&post&&key.startsWith('/pair'))return json(res,200,{ok:true});
  const file=(!paired&&key==='/')?['pair.html','text/html']:key==='/pair.js'?['pair.js','text/javascript']:files.get(key)||(onPC&&localFiles.get(key));
  if(get&&file)return page(res,...file,url.searchParams.get('v'));
  if(get&&key==='/api/settings')return json(res,200,onPC?{...info(),onPC:true}:{onPC:false,port:listener.port,address:address(req.socket.localAddress),csrf});
  if(get&&key==='/api/events'){
    const tab=new URL(req.url,'http://localhost').searchParams.get('tab');
    if(tab&&/^[a-z0-9-]{10,64}$/.test(tab)){
      for(const prior of streams)if(prior.tab===tab&&prior.socket?.localAddress===req.socket.localAddress&&prior.socket?.remoteAddress===req.socket.remoteAddress){
        streams.delete(prior);prior.end();
      }
      res.tab=tab;
    }
    if(streams.size>=30)throw err(429,'已连接的页面过多。');
    req.socket.setKeepAlive(true,10000);
    req.socket.setNoDelay(true);
    res.writeHead(200,{...headers,'Content-Type':'text/event-stream; charset=utf-8','Connection':'keep-alive','X-Accel-Buffering':'no'});
    res.write('retry: 2000\n: open\n\n');streams.add(res);
    res.on('close',()=>streams.delete(res));return;
  }
  if(switching)throw err(409,'正在切换 Codex，请稍后重试。');
  if(post&&key==='/api/projects/check')return json(res,200,await tasks.checkProject(await body(req)));
  if(post&&key==='/api/projects/rename'){
    creating++;
    try{return json(res,200,await tasks.renameProject(await body(req)));}finally{creating--;}
  }
  if(get&&key==='/api/bootstrap')return json(res,200,{...await tasks.list(true),csrf});
  if(get&&key==='/api/threads')return json(res,200,await tasks.list());
  if(get&&key==='/api/trash')return json(res,200,await tasks.trash());
  if(get&&key==='/api/tools')return json(res,200,await tasks.tools(new URL(req.url,'http://localhost').searchParams.get('cwd')));
  if(post&&key==='/api/threads'){
    creating++;
    try{return json(res,201,await tasks.create(await body(req)));}finally{creating--;}
  }
  const match=key.match(/^\/api\/threads\/([a-zA-Z0-9_-]{1,100})(?:\/(send|steer|queue|guide|unqueue|stop|pause|resume|archive|trash|restore|fork|pin|unread))?$/);
  if(!match)throw err(404,'没有这个页面。');
  const [,id,action]=match;
  if(get&&!action)return json(res,200,await tasks.read(id));
  if(post&&action){
    const data=await body(req);
    if(!authorized(req)||!allowed(req))throw err(401,'连接授权已变化，请重新配对。');
    return json(res,200,await tasks.action(id,action,data,queuePermission(req)));
  }
  throw err(405,'不支持该操作。');
}
function handle(req,res){
  route(req,res).catch(e=>{
    if(res.headersSent)return res.end();
    const msg=displayText(e.message||'Codex 暂时不可用',550);
    json(res,e.statusCode||502,{code:e.code==='THREAD_WRITER_BUSY'?e.code:undefined,canHandoff:e.code==='THREAD_WRITER_BUSY'&&e.waitingForWriter===true,error:e.code==='ENOENT'?'服务文件尚未就绪。':msg});
  });
}
function close(){
  retire(listener.servers);bridge.close();process.exit(0);
}
// An offline or occupied optional adapter must never prevent local startup.
let startupWarning='';
try{listener=await allocate(handle,settings);}
catch(error){
  if(!ip&&!remoteIp)throw error;
  if(remoteIp){
    suspendNetwork('remote');
    startupWarning='Tailscale 地址绑定失败，请在远程页签重新检查网卡和端口。';
    try{listener=await allocate(handle,settings);}catch{}
  }
  if(!listener){
    suspendNetwork('lan');
    startupWarning+=' 局域网地址绑定失败，请重新选择网卡或端口。';
    listener=await allocate(handle,settings);
  }
}
warning=[startupWarning,await publish(listener.port)].filter(Boolean).join(' ');
renew();
process.on('SIGINT',close);
process.on('SIGTERM',close);
