import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import http from 'node:http';
import { isIPv4 } from 'node:net';
import { fileURLToPath } from 'node:url';

export const root=path.dirname(fileURLToPath(import.meta.url));
export const runtime=path.join(root,'.runtime');
export const local='127.0.0.1';
// Only an explicitly selected private /24 interface can accept phone traffic.
export function lanChoices(interfaces=os.networkInterfaces()){
  return Object.entries(interfaces).flatMap(([name,rows])=>(rows||[]).flatMap(n=>{
    if(n.internal||!isIPv4(n.address)||n.netmask!=='255.255.255.0')return [];
    const [a,b,,host]=n.address.split('.').map(Number);
    const privateNet=a===10||(a===172&&b>=16&&b<=31)||(a===192&&b===168);
    return privateNet&&host>0&&host<255?[{name,address:n.address}]:[];
  }));
}
export function sameSubnet(address,peer){
  return isIPv4(address)&&isIPv4(peer)&&peer.startsWith(address.slice(0,address.lastIndexOf('.')+1));
}
await mkdir(runtime,{recursive:true});
export function fail(statusCode,message){return Object.assign(new Error(message),{statusCode});}
export async function load(name,fallback){
  try{return JSON.parse(await readFile(path.join(runtime,name),'utf8'));}
  catch(e){if(e.code==='ENOENT')return fallback;throw e;}
}
export const configuredIp=process.argv.includes('--local')?'':(await load('lan.json',null))?.address||'';
export const ip=configuredIp&&lanChoices().some(n=>n.address===configuredIp)?configuredIp:'';
export const lan=!!ip;
let writes=Promise.resolve();
export function save(name,obj){
  const raw=JSON.stringify(obj,null,2);
  const work=writes.then(async()=>{
    const target=path.join(runtime,name);
    const temp=target+'.'+process.pid+'.tmp';
    await writeFile(temp,raw,{mode:0o600});
    await rename(temp,target);
  });
  writes=work.catch(()=>{});
  return work;
}
const defaults={codexPath:'',preferredPort:47831,autoPort:true,pairCode:true,remember:true,startPage:'connect',renewOnOpen:true};
export function validateSettings(raw){
  const value={...defaults,...raw};
  if(!Number.isInteger(value.preferredPort)||value.preferredPort<1024||value.preferredPort>65535||badPorts.has(value.preferredPort))
    throw fail(400,'请选 1024 到 65535 之间、浏览器允许访问的端口。');
  if(typeof value.codexPath!=='string'||value.codexPath.length>2048)throw fail(400,'Codex 路径格式不正确。');
  if(!['connect','chat'].includes(value.startPage))throw fail(400,'启动页面设置无效。');
  for(const key of ['autoPort','pairCode','remember','renewOnOpen']) if(typeof value[key]!=='boolean')throw fail(400,'设置格式不正确。');
  return Object.fromEntries(Object.keys(defaults).map(k=>[k,value[k]]));
}
const badPorts=new Set([1719,1720,1723,2049,3659,4045,5060,5061,6000,6566,6665,6666,6667,6668,6669,6697,10080]);
export const settings=validateSettings(await load('settings.json',{}));
function listen(server,host,port){
  return new Promise((resolve,reject)=>{
    const error=e=>reject(e);
    server.once('error',error);
    server.listen({port,host,exclusive:true},()=>{server.off('error',error);resolve();});
  });
}
export function retire(servers){
  for(const s of servers){
    s.close();
    const timer=setTimeout(()=>s.closeAllConnections(),1800);
    timer.unref();
  }
}
export async function allocate(handler,prefs,old){
  const preferred=prefs.preferredPort;
  for(let i=0;i<(prefs.autoPort?48:1);i++){
    const candidate=1024+(preferred-1024+i)%(65536-1024);
    if(badPorts.has(candidate))continue;
    if(old?.port===candidate)return old;
    const servers=[];
    try{
      for(const host of lan?[local,ip]:[local]){
        const server=http.createServer({maxHeaderSize:16384,requestTimeout:20000},handler);
        await listen(server,host,candidate);servers.push(server);
      }
      return {port:candidate,servers};
    }catch(e){
      retire(servers);
      if(!['EADDRINUSE','EACCES'].includes(e.code))throw e;
      if(!prefs.autoPort)throw fail(409,'端口 '+preferred+' 被占用或无法绑定，请换一个端口或打开自动切换。');
    }
  }
  throw fail(409,'没有可用的相邻端口，请换一个首选端口。');
}
export async function publish(port){
  const previous=await load('endpoint.json',null);
  const endpoint={port,pid:process.pid,lan,ip};
  await save('endpoint.json',endpoint);
  await writeFile(path.join(runtime,'pid'),String(process.pid));
  console.log('http://'+local+':'+port+'/');
  if(!lan)return '';
  console.log('http://'+ip+':'+port+'/');
  if(process.platform!=='win32'||(previous?.lan&&previous.ip===ip&&previous.port===port&&!previous.warning)||(!previous&&port===47831))return '';
  try{
    await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-File',path.join(root,'network-port.ps1'),String(port),ip],{windowsHide:true,timeout:10000});
    return '';
  }catch{
    const warning='Windows 防火墙规则未同步。若手机无法连接，请单独核对入站规则或恢复原端口。无需以管理员身份启动应用。';
    await save('endpoint.json',{...endpoint,warning});
    return warning;
  }
}
