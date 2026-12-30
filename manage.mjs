import {spawn} from 'node:child_process';
import {mkdirSync,openSync,closeSync,readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
const root=fileURLToPath(new URL('.',import.meta.url));
process.chdir(root);
mkdirSync('.runtime',{recursive:true});
const mode=process.argv[2]||'start';
function endpoint(){
  try{return JSON.parse(readFileSync('.runtime/endpoint.json','utf8'));}
  catch{return {port:47831,pid:Number(readFileSyncSafe('.runtime/pid'))};}
}
function readFileSyncSafe(file){try{return readFileSync(file,'utf8');}catch{return '';}}
async function status(){
  const {port,pid}=endpoint();
  if(!Number.isInteger(port)||port<1024||port>65535||!pid)return null;
  try{
    const base='http://127.0.0.1:'+port;
    const r=await fetch(base+'/api/local/status',{signal:AbortSignal.timeout(1100),redirect:'error'});
    const info=await r.json();
    if(['codeinbed','bedside-codex'].includes(info.name)&&info.pid===pid)return {...info,base,port};
  }catch{}
  return null;
}
async function post(info,op,data={}){
  const r=await fetch(info.base+'/api/local/'+op,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','X-CSRF-Token':info.csrf},body:JSON.stringify(data)});
  const result=await r.json();
  if(!r.ok)throw Error(result.error);
  return result;
}
async function run(){
  if(!['start','connect','stop','lan'].includes(mode))throw Error('用法：node manage.mjs start|connect|stop|lan');
  if(mode==='lan'){
    const {configuredIp,lanChoices,save}=await import('./network.mjs');
    const node=process.execPath.toLowerCase()===fileURLToPath(new URL('./bin/node.exe',import.meta.url)).toLowerCase()?'.\\bin\\node.exe':'node';
    const choices=lanChoices();
    const address=process.argv[3];
    if(!address){
      console.log('当前配置：'+(configuredIp||'仅本机'));
      console.log('仅在可信家庭网络上启用。手机连接使用未加密的 HTTP。');
      for(const n of choices)console.log(n.name+'  →  '+node+' manage.mjs lan '+n.address);
      if(!choices.length)console.log('未找到可用的私网 IPv4 网卡。请连接可信家庭网络，或打开电脑配对页检查远程连接。');
      return console.log('请在电脑配对页点击「开启局域网」，或运行上面的完整命令启用。运行 '+node+' manage.mjs lan off 关闭。');
    }
    if(process.argv.length!==4||(address!=='off'&&!choices.some(n=>n.address===address)))
      throw Error('请选择 '+node+' manage.mjs lan 列出的本机地址，或使用 off。');
    const running=await status();
    if(running){
      if(!running.networks)throw Error('旧版服务仍在运行。请先停止旧版并启动新版。');
      const state=await post(running,'network',{mode:'lan',address:address==='off'?'':address});
      return console.log((address==='off'?'局域网访问已关闭。':'局域网访问已启用。')+' 请查阅 '+state.localUrl+'connect');
    }
    await save('lan.json',{address:address==='off'?'':address});
    return console.log(address==='off'?'下次启动将关闭局域网访问。':'已保存，下次启动将使用 '+address+'。仅在可信家庭网络使用。');
  }
  let info=await status();
  if(mode==='stop'){
    if(!info)return console.log('服务未运行。');
    await post(info,'stop');
    for(let i=0;i<30&&await status();i++)await delay(100);
    return console.log('已停止 CodeInBed。');
  }
  const wasRunning=!!info;
  if(!info){
    if(Number(process.versions.node.split('.')[0])<22)throw Error('请先安装 Node.js 22 或更高版本。');
    try{import.meta.resolve('qrcode');}catch{throw Error('缺少依赖。请先在项目目录运行 npm.cmd ci --ignore-scripts。');}
    const out=openSync('.runtime/out.log','a'),err=openSync('.runtime/err.log','a');
    const child=spawn(process.execPath,['server.mjs','--managed'],{cwd:root,detached:true,windowsHide:true,stdio:['ignore',out,err]});
    child.unref();closeSync(out);closeSync(err);
    for(let i=0;i<80&&!info;i++){await delay(170);info=await status();if(child.exitCode!=null&&!info)break;}
    if(!info)throw Error('服务启动失败。请检查首选端口，或查看 .runtime/err.log。');
  }
  if(wasRunning&&info.lan&&info.settings?.pairCode&&info.settings?.renewOnOpen)await post(info,'renew');
  const route=info.codex?.ok===false||mode==='connect'||info.settings?.startPage!=='chat'?'connect':'';
  const target=info.base+'/'+route;
  writeFileSync('.runtime/launch.txt',target+'\r\n','ascii');
  console.log(target);
  if(info.lan)console.log('手机地址 '+info.address);else console.log('仅电脑可访问。请在电脑启动页查看手机连接配置。');
  if(info.warning)console.warn(info.warning);
  if(info.codex?.ok===false)console.warn(info.codex.error);
}
run().catch(err=>{console.error(err.message);process.exitCode=1;});
