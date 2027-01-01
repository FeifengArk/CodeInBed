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
export const localOnly=process.argv.includes('--local');
const ipv4Number=address=>address.split('.').reduce((total,n)=>total*256+Number(n),0);
function privateV4(address){
  if(!isIPv4(address))return false;
  const [a,b]=address.split('.').map(Number);
  return a===10||(a===172&&b>=16&&b<=31)||(a===192&&b===168);
}
export function tailAddress(address){
  if(!isIPv4(address))return false;
  const [a,b]=address.split('.').map(Number);
  return a===100&&b>=64&&b<=127;
}
export function sameSubnet(address,peer,netmask='255.255.255.0'){
  if(!privateV4(address)||!privateV4(peer)||!isIPv4(netmask))return false;
  const mask=ipv4Number(netmask),size=2**32-mask;
  // Contiguous masks only. Do not admit networks broader than their RFC1918 block.
  if(size<4||size>2**24||(size&(size-1)))return false;
  const net=Math.floor(ipv4Number(address)/size)*size;
  const last=net+size-1,n=ipv4Number(peer);
  const maxSize=address.startsWith('10.')?2**24:address.startsWith('172.')?2**20:2**16;
  return size<=maxSize&&n>net&&n<last;
}
export function lanChoices(interfaces=os.networkInterfaces()){
  return Object.entries(interfaces).flatMap(([name,rows])=>(rows||[]).flatMap(n=>{
    if(n.internal||!n.netmask||!sameSubnet(n.address,n.address,n.netmask))return [];
    return [{name,address:n.address,netmask:n.netmask}];
  }));
}
export function remoteChoices(interfaces=os.networkInterfaces()){
  return Object.entries(interfaces).flatMap(([name,rows])=>/^(?:Tailscale(?: Tunnel)?(?: #?\d+)?|tailscale\d+)$/i.test(name)?
    (rows||[]).filter(n=>!n.internal&&tailAddress(n.address)).map(({address})=>({name,address})):[]);
}
await mkdir(runtime,{recursive:true});
export function fail(statusCode,message){return Object.assign(new Error(message),{statusCode});}
export async function load(name,fallback){
  try{return JSON.parse(await readFile(path.join(runtime,name),'utf8'));}
  catch(e){if(e.code==='ENOENT')return fallback;throw e;}
}
export let configuredIp=localOnly?'':(await load('lan.json',null))?.address||'';
export let configuredRemote=localOnly?'':(await load('remote.json',null))?.address||'';
let home=lanChoices().find(n=>n.address===configuredIp);
export let ip=home?.address||'';
export let remoteIp=remoteChoices().find(n=>n.address===configuredRemote)?.address||'';
export let lan=!!ip;
export function networks(){
  const options=lanChoices(),remote=remoteChoices();
  return {lan:options,remote,configuredLan:configuredIp,configuredRemote,localOnly,
    lanIp:options.some(n=>n.address===ip&&n.netmask===home?.netmask)?ip:'',
    remoteIp:remote.some(n=>n.address===remoteIp)?remoteIp:''};
}
export function permits(destination,peer){
  if(destination===local)return peer===local;
  if(ip&&destination===ip)return sameSubnet(ip,peer,home.netmask)&&!!networks().lanIp;
  return !!remoteIp&&destination===remoteIp&&tailAddress(peer)&&!!networks().remoteIp;
}
export function plannedNetwork(mode,address){
  if(localOnly)throw fail(409,'本次以仅本机模式启动。请用正常启动入口重开。');
  if(!['lan','remote'].includes(mode)||typeof address!=='string')throw fail(400,'请选择连接方式和网卡。');
  const options=networks();
  const nic=options[mode].find(n=>n.address===address);
  if(address&&!nic)throw fail(409,mode==='lan'?'网卡已变化，请重新选择当前家庭网络的 IPv4 地址。':'没有找到该 Tailscale 地址，请在电脑上连接 Tailscale 后刷新。');
  return {mode,address,nic,hosts:[local,mode==='lan'?address:ip,mode==='remote'?address:remoteIp].filter(Boolean)};
}
export async function commitNetwork(plan){
  const {mode,address,nic}=plan;
  await save(mode+'.json',{address});
  if(mode==='lan'){configuredIp=ip=address;home=nic;lan=!!ip;}
  else configuredRemote=remoteIp=address;
}
export function suspendNetwork(mode){
  if(mode==='lan'){ip='';lan=false;}else remoteIp='';
}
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
export async function allocate(handler,prefs,old,hosts=[local,ip,remoteIp].filter(Boolean)){
  const preferred=prefs.preferredPort;
  for(let i=0;i<(prefs.autoPort?48:1);i++){
    const candidate=1024+(preferred-1024+i)%(65536-1024);
    if(badPorts.has(candidate))continue;
    const reuse=old?.port===candidate?old.servers:[];
    if(reuse.length===hosts.length&&hosts.every(host=>reuse.some(s=>s.address()?.address===host)))return old;
    const servers=[];
    try{
      for(const host of hosts){
        const existing=reuse.find(s=>s.address()?.address===host);
        if(existing){servers.push(existing);continue;}
        const server=http.createServer({maxHeaderSize:16384,requestTimeout:20000},handler);
        server.keepAliveTimeout=35000; // Reuse the connection across the 5–20 s refresh interval.
        await listen(server,host,candidate);servers.push(server);
      }
      return {port:candidate,servers};
    }catch(e){
      retire(servers.filter(s=>!reuse.includes(s)));
      if(e.code==='EADDRNOTAVAIL')throw fail(409,'网卡地址已变化，请刷新后重新选择。');
      if(!['EADDRINUSE','EACCES'].includes(e.code))throw e;
      if(!prefs.autoPort)throw fail(409,'端口 '+preferred+' 被占用或无法绑定，请换一个端口或打开自动切换。');
    }
  }
  throw fail(409,'没有可用的相邻端口，请换一个首选端口。');
}
export async function publish(port){
  const previous=await load('endpoint.json',null);
  const endpoint={port,pid:process.pid,lan,ip,remoteIp};
  await save('endpoint.json',endpoint);
  await writeFile(path.join(runtime,'pid'),String(process.pid));
  console.log('http://'+local+':'+port+'/');
  if(remoteIp)console.log('http://'+remoteIp+':'+port+'/');
  if(!lan)return '';
  console.log('http://'+ip+':'+port+'/');
  if(home?.netmask!=='255.255.255.0'||process.platform!=='win32'||!previous?.lan||previous.ip!==ip||previous.port===port)return '';
  try{
    await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-File',path.join(root,'network-port.ps1'),String(port),ip],{windowsHide:true,timeout:10000});
    return '';
  }catch{
    const warning='Windows 防火墙规则未同步。若手机无法连接，请单独核对入站规则或恢复原端口。无需以管理员身份启动应用。';
    await save('endpoint.json',{...endpoint,warning});
    return warning;
  }
}
