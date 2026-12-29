import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {Bridge} from './bridge.mjs';
import {cleanPath,detectCodex} from './codex-path.mjs';
import {displayText} from './activity.mjs';
import {Tasks} from './tasks.mjs';
import {root,ip,local,lan,sameSubnet,allocate,retire,publish,validateSettings,settings,save,fail as err} from './network.mjs';
import {authorized,renew,forget,changeTrust,pairing,decide,pairAction,requests} from './access.mjs';

const initialCli=await detectCodex(settings.codexPath).catch(error=>({ok:false,error:error.message}));
let bridge=new Bridge(initialCli),switching=false,creating=0;
function cliInfo(cli){
  const {ok,file,version,source,error}=cli;
  return {ok,file,version,source,error};
}
const csrf=randomBytes(24).toString('hex');
const streams=new Set();
let listener,warning='',changing=false;
const address=()=> lan?'http://'+ip+':'+listener.port+'/':'';
const localUrl=()=> 'http://'+local+':'+listener.port+'/';
const count=()=>bridge.active.size+bridge.starting.size+tasks.busy.size+creating;
function kick(){
  for(const res of streams)if(res.socket?.remoteAddress!==local)res.end();
}
const files = new Map([['/', ['index.html','text/html']], ['/app.js',['app.js','text/javascript']], ['/style.css',['style.css','text/css']]]);
const localFiles = new Map([['/connect',['connect.html','text/html']],['/connect.css',['connect.css','text/css']],['/connect.js',['connect.js','text/javascript']]]);
files.set('/bedside.svg',['bedside.svg','image/svg+xml']);
const headers = {
  'Cache-Control':'no-store',
  'Content-Security-Policy':"default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options':'nosniff', 'X-Frame-Options':'DENY',
  'Referrer-Policy':'no-referrer', 'Cross-Origin-Resource-Policy':'same-origin',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()'
};

for(const key of ['settings.css','settings.js','surface.css','insets.css','controls.js','progress.js'])files.set('/'+key,[key,key.endsWith('.css')?'text/css':'text/javascript']);
function json(res, status, data) {
  res.writeHead(status, {...headers, 'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(data));
}
function allowed(req) {
  const remote = req.socket.remoteAddress;
  if (remote !== local && !(lan && sameSubnet(ip,remote))) return false;
  const hosts = req.socket.localAddress === local ? [local,'localhost'] : [ip];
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
    if(!authorized(res.req))res.end();
    else res.write(': online\n\n');
  }
},15000).unref();
function info(){
  return {name:'codeinbed',version:2,pid:process.pid,lan,port:listener.port,address:address(),localUrl:localUrl(),
    bundledNode:process.execPath.toLowerCase()===path.join(root,'bin','node.exe').toLowerCase(),
    active:count(),csrf,settings,warning,codex:cliInfo(bridge.cli)};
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
      for(const stream of streams)stream.write('event: port\ndata: '+JSON.stringify({port:listener.port})+'\n\n');
      setTimeout(()=>retire(previous.servers),1000).unref();
    }
    return info();
  }catch(e){if(next&&next!==listener)retire(next.servers);throw e;}
  finally{candidate?.close();switching=false;changing=false;}
}
async function route(req,res){
  if(!allowed(req))throw err(403,'仅限本机或同一局域网直接访问。');
  const key=new URL(req.url,'http://localhost').pathname;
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
    if(get&&op==='pairing')return json(res,200,{...info(),...await pairing(address())});
    if(post){
      const b=await body(req);
      if(op==='codex-check')return json(res,200,cliInfo(await detectCodex(b.codexPath)));
      if(op==='settings')return json(res,200,await applySettings(b));
      if(op==='renew'){
        if(!lan)throw err(409,'请连接家庭网络后重新启动。');
        renew();return json(res,200,{ok:true});
      }
      if(op==='forget'){await forget(kick);renew();return json(res,200,{ok:true});}
      if(op==='decide'){decide(b.id,b.allow===true);return json(res,200,{ok:true});}
      if(op==='stop'){
        if(count()||changing)throw err(409,'请先等待网页正在执行的任务结束。');
        res.once('finish',()=>setTimeout(close,50));
        return json(res,200,{ok:true});
      }
    }
  }
  if(!onPC&&(key.startsWith('/api/local/')||localFiles.has(key)))throw err(401,'请在电脑上管理配对。');
  const paired=authorized(req);
  if(!paired){
    if(get&&key==='/pair/mode')return json(res,200,{pairCode:settings.pairCode,remember:settings.remember});
    if(post&&['/pair','/pair/request','/pair/check'].includes(key))return json(res,200,await pairAction(req,res,key,kick));
    if(!get||!['/','/style.css','/insets.css','/pair.js','/bedside.svg'].includes(key))throw err(401,'请先连接电脑。');
  }
  if(paired&&post&&key.startsWith('/pair'))return json(res,200,{ok:true});
  const file=(!paired&&key==='/')?['pair.html','text/html']:key==='/pair.js'?['pair.js','text/javascript']:files.get(key)||(onPC&&localFiles.get(key));
  if(get&&file){
    const [name,type]=file;
    const data=await readFile(path.join(root,'public',name));
    res.writeHead(200,{...headers,'Content-Type':type+'; charset=utf-8'});return res.end(data);
  }
  if(get&&key==='/api/settings')return json(res,200,onPC?{...info(),onPC:true}:{onPC:false,port:listener.port,address:address(),csrf});
  if(get&&key==='/api/events'){
    if(streams.size>=30)throw err(429,'已连接的页面过多。');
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
  const match=key.match(/^\/api\/threads\/([a-zA-Z0-9_-]{1,100})(?:\/(send|stop|pause|resume|archive|trash|restore|fork|pin|unread))?$/);
  if(!match)throw err(404,'没有这个页面。');
  const [,id,action]=match;
  if(get&&!action)return json(res,200,await tasks.read(id));
  if(post&&action)return json(res,200,await tasks.action(id,action,await body(req)));
  throw err(405,'不支持该操作。');
}
function handle(req,res){
  route(req,res).catch(e=>{
    if(res.headersSent)return res.end();
    const msg=displayText(e.message||'Codex 暂时不可用',550);
    json(res,e.statusCode||502,{error:e.code==='ENOENT'?'服务文件尚未就绪。':msg});
  });
}
function close(){
  retire(listener.servers);bridge.close();process.exit(0);
}
listener=await allocate(handle,settings);
warning=await publish(listener.port);
renew();
process.on('SIGINT',close);
process.on('SIGTERM',close);
