import {randomBytes,randomInt,createHash} from 'node:crypto';
import {readFile,writeFile,stat,utimes} from 'node:fs/promises';
import path from 'node:path';
import QRCode from 'qrcode';
import {local,settings,lan,remoteIp,runtime,fail} from './network.mjs';

const digest=s=>createHash('sha256').update(s).digest('hex');
const onPC=req=>req.socket.localAddress===local&&req.socket.remoteAddress===local;
async function channel(mode){
  let epoch=0;
  const deviceFile=path.join(runtime,mode==='remote'?'remote-device.sha256':'device.sha256');
  const rememberSeconds=30*24*60*60;
  const pending=new Map();
  let paired='',pairedUntil=0,cookieChanged=true;
  if(settings.remember){
    try{
      // Existing installations store only the digest. Its write time is the grant time.
      const saved=await stat(deviceFile);
      pairedUntil=Math.min(saved.mtimeMs,Date.now())+rememberSeconds*1000;
      if(pairedUntil>Date.now())paired=await readFile(deviceFile,'utf8');
    }catch(e){if(e.code!=='ENOENT')throw e;}
  }
  const trusted=()=>!!paired&&pairedUntil>Date.now();
  let writes=Promise.resolve();
  function saveGrant(){
    const saved=settings.remember&&trusted()?paired:'';
    const granted=new Date(pairedUntil-rememberSeconds*1000);
    // Revocation or a second grant may arrive while a previous write is pending.
    const work=writes.then(async()=>{
      await writeFile(deviceFile,saved,{mode:0o600});
      if(saved)await utimes(deviceFile,granted,granted);
    });
    writes=work.catch(()=>{});
    return work;
  }
  let code='',expires=0,attempts=0;
  const valid=()=>!!code&&settings.pairCode&&Date.now()<expires&&attempts<10;
  function expire(){
    for(const [key,p] of pending)if(p.until<=Date.now())pending.delete(key);
  }
  function cookie(req,key){return (req.headers.cookie||'').split(/;\s*/).find(p=>p.startsWith(key+'='))?.slice(key.length+1)||'';}
  function authorized(req){
    if(onPC(req))return true;
    const value=cookie(req,'bedside');
    return !!(value&&trusted()&&digest(value)===paired);
  }
  function recoveryScope(req){
    if(!authorized(req))return null;
    // A separate, non-authenticating namespace for this grant, stable across restarts.
    return settings.remember&&!onPC(req)?digest('CodeInBed/recovery/v1/'+mode+'/'+paired).slice(0,32):'';
  }
  function setCookie(res,value){
    const seconds=Math.max(0,Math.floor((pairedUntil-Date.now())/1000));
    res.setHeader('Set-Cookie','bedside='+value+'; Path=/; HttpOnly; SameSite=Strict'+(settings.remember?'; Max-Age='+seconds:''));
    cookieChanged=false;
  }
  function syncCookie(req,res){
    if(onPC(req)||!authorized(req))return;
    // A new page also repairs a missed settings change. Avoid a write on every poll.
    if(cookieChanged||req.url.split('?')[0]!=='/api/threads')setCookie(res,cookie(req,'bedside'));
  }
  function renew(force=true){
    if(force||!valid()){
      const last=code;
      code='';
      if((mode==='lan'?lan:remoteIp)&&settings.pairCode)do{code=String(randomInt(10000000,100000000));}while(code===last);
      expires=Date.now()+900000;
      attempts=0;
    }
  }
  async function forget(kick){
    epoch++;paired='';pairedUntil=0;pending.clear();kick(mode);
    await saveGrant();
  }
  async function changeTrust(old,kick){
    if(old.remember!==settings.remember){
      if(!trusted())paired='';
      cookieChanged=true;
      await saveGrant();
    }
    if(old.pairCode!==settings.pairCode){epoch++;pending.clear();}
    renew(old.pairCode!==settings.pairCode);
  }
  function requests(){
    expire();
    return [...pending.values()].filter(p=>!p.decision).map(({id,ip,device,until})=>({id,ip,device,until}));
  }
  async function pairing(address){
    expire();
    const pin=valid()?code:'';
    const qr=address?await QRCode.toDataURL(address+(pin?'#'+pin:''),{width:320,margin:4}):'';
    return {paired:trusted(),lan:!!address,address,qr,code:address?pin:'',expires:address&&pin?expires:0,pairCode:settings.pairCode,remember:settings.remember,
      requests:requests()};
  }
  function decide(id,allow){
    expire();
    const found=[...pending.values()].find(p=>p.id===id);
    if(!found)return false;
    if(found.decision)throw fail(409,'申请已处理或过期。');
    found.decision=allow?'yes':'no';return true;
  }
  async function grant(res,kick){
    const value=randomBytes(32).toString('hex');
    const granted=digest(value);
    paired=granted;
    pairedUntil=Date.now()+rememberSeconds*1000;
    code='';pending.clear();kick(mode);
    await saveGrant();
    if(paired!==granted||!trusted())throw fail(409,'连接授权已变化，请重新配对。');
    setCookie(res,value);
    return {ok:true};
  }
  async function pairAction(req,res,key,kick){
    const snapshot=epoch;
    if(req.headers['content-type']!=='application/json')throw fail(415,'请使用配对页面。');
    if(req.headers.origin!=='http://'+req.headers.host)throw fail(403,'请使用本机页面。');
    let input='';
    for await(const chunk of req){
      if(input.length+chunk.length>256)throw fail(413,'配对信息过长。');
      input+=chunk;
    }
    if(snapshot!==epoch)throw fail(409,'连接方式已改变，请重新配对。');
    let data;
    try{data=JSON.parse(input);}catch{throw fail(400,'请求格式有误。');}
    if(key==='/pair'){
      if(!valid())throw fail(403,'配对码已失效，请在电脑上刷新。');
      if(data?.code!==code){attempts++;throw fail(403,'配对码不正确，请查看电脑上的最新配对码。');}
      return grant(res,kick);
    }
    if(settings.pairCode)throw fail(403,'电脑已开启配对码，请刷新页面。');
    expire();
    const remote=req.socket.remoteAddress;
    const secret=cookie(req,'bedside_request');
    const current=pending.get(digest(secret));
    if(key==='/pair/request'){
      if(current&&current.ip===remote&&!current.decision)return {waiting:true};
      if(pending.size>=10||[...pending.values()].filter(p=>p.ip===remote).length>=3)throw fail(429,'请稍后再申请。');
      const nonce=randomBytes(32).toString('hex');
      const ua=req.headers['user-agent']||'';
      const device=/iphone/i.test(ua)?'iPhone':/ipad/i.test(ua)?'iPad':/android/i.test(ua)?'Android':/windows/i.test(ua)?'Windows':'浏览器';
      pending.set(digest(nonce),{id:randomBytes(8).toString('hex'),ip:remote,device,until:Date.now()+120000});
      res.setHeader('Set-Cookie','bedside_request='+nonce+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=120');
      return {waiting:true};
    }
    if(!current||current.ip!==remote)throw fail(410,'申请已过期，请重新申请。');
    if(current.decision==='no'){pending.delete(digest(secret));throw fail(403,'电脑已拒绝本次连接。');}
    if(current.decision==='yes')return grant(res,kick);
    return {waiting:true};
  }
  function permission(req){
    const fingerprint=digest(cookie(req,'bedside')),snapshot=epoch;
    return {scope:mode,permitted:()=>snapshot===epoch&&trusted()&&fingerprint===paired};
  }
  return {authorized,recoveryScope,syncCookie,permission,renew,forget,changeTrust,requests,pairing,decide,pairAction,
    reset(){epoch++;pending.clear();renew();}};
}
const channels={lan:await channel('lan'),remote:await channel('remote')};
const select=req=>remoteIp&&req.socket.localAddress===remoteIp?channels.remote:channels.lan;
export const authorized=req=>select(req).authorized(req);
export const recoveryScope=req=>select(req).recoveryScope(req);
export const syncCookie=(req,res)=>select(req).syncCookie(req,res);
export const queuePermission=req=>onPC(req)
  ?{scope:'pc',permitted:()=>true}:select(req).permission(req);
export const pairAction=(req,res,key,kick)=>select(req).pairAction(req,res,key,kick);
export const pairing=(address,mode='lan')=>channels[mode].pairing(address);
export const requests=()=>Object.values(channels).flatMap(c=>c.requests());
export function decide(id,allow){
  if(!Object.values(channels).some(c=>c.decide(id,allow)))throw fail(409,'申请已处理或过期。');
}
export function renew(force=true,mode){
  for(const [key,c] of Object.entries(channels))if(!mode||key===mode)c.renew(force);
}
export const resetMode=mode=>channels[mode].reset();
export const forget=kick=>Promise.all(Object.values(channels).map(c=>c.forget(kick)));
export const changeTrust=(old,kick)=>Promise.all(Object.values(channels).map(c=>c.changeTrust(old,kick)));
