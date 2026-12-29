import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {stat,readdir,readFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const run=promisify(execFile);
const windows=process.platform==='win32';
const binary=windows?'codex.exe':'codex';
const invalid=message=>Object.assign(Error(message),{statusCode:400});
export function cleanPath(value){
  if(typeof value!=='string'||value.length>2048||/[\x00-\x1f]/.test(value))throw invalid('Codex 路径格式不正确。');
  const text=value.trim().replace(/^"(.+)"$/,'$1').trim();
  if(!text)return '';
  if(!path.isAbsolute(text)||text.includes('"')||(windows&&!/^[a-z]:[\\/]/i.test(text)))throw invalid('请填写本机 Codex CLI 文件或安装目录的完整路径。');
  return path.normalize(text);
}
const inspect=async file=>stat(file).catch(()=>null);
async function npmEntry(root){
  const manifest=await readFile(path.join(root,'package.json'),'utf8').then(JSON.parse).catch(()=>null);
  if(manifest?.name!=='@openai/codex')return [];
  const arch=process.arch==='arm64'?'aarch64':'x86_64';
  const target=arch+'-pc-windows-msvc';
  const vendor=path.join('vendor',target);
  const entries=[];
  if(windows)for(const base of [path.join(root,'node_modules','@openai','codex-win32-'+process.arch),path.join(root,'..','codex-win32-'+process.arch),root]){
    entries.push(path.join(base,vendor,'bin',binary),path.join(base,vendor,'codex',binary));
  }
  return [...entries,path.join(root,'bin','codex.js')];
}
async function candidates(input,source){
  if(!input||!path.isAbsolute(input)||(windows&&!/^[a-z]:[\\/]/i.test(input)))return [];
  const file=path.normalize(input);
  const info=await inspect(file);
  if(!info)return [];
  const dir=info.isDirectory()?file:path.dirname(file);
  const names=[];
  if(info.isDirectory()){
    names.push(path.join(dir,binary),path.join(dir,'bin',binary));
    if(path.basename(dir).toLowerCase()==='codex')names.push(...await npmEntry(dir));
    if(path.basename(dir).toLowerCase()==='bin')names.push(...await npmEntry(path.dirname(dir)));
  }else if(info.isFile()){
    const leaf=path.basename(file).toLowerCase();
    if(leaf===binary||/^codex-(?:x86_64|aarch64)-pc-windows-msvc\.exe$/i.test(leaf))names.push(file);
    else if(leaf==='codex.js'){
      const entries=await npmEntry(path.dirname(dir));
      if(entries.some(n=>path.normalize(n).toLowerCase()===file.toLowerCase()))names.push(file);
    }else if(!['codex.cmd','codex.ps1','codex'].includes(leaf))return [];
  }
  // Resolve npm wrappers to their package, never pass a command string to a shell.
  if(!names.length||info.isDirectory())names.push(...await npmEntry(path.join(dir,'node_modules','@openai','codex')));
  return names.map(file=>({file,source}));
}
export async function detectCodex(raw='',env=process.env){
  const manual=cleanPath(raw),locations=[];
  function add(value,source){if(value)locations.push([value,source]);}
  if(manual)add(manual,'手动指定');
  else{
    add(env.CODEX_CLI_PATH,'CODEX_CLI_PATH');
    if(env.APPDATA)add(path.join(env.APPDATA,'npm'),'npm 全局安装');
    if(env.NPM_CONFIG_PREFIX)add(env.NPM_CONFIG_PREFIX,'npm 全局安装');
    for(const folder of (env.PATH||env.Path||'').split(path.delimiter))add(folder.trim().replace(/^"|"$/g,''),'系统 PATH');
    const home=env.USERPROFILE||env.HOME||os.homedir();
    add(path.join(home,'.local','bin'),'用户安装目录');
    if(windows){
      const base=path.join(env.LOCALAPPDATA||path.join(home,'AppData','Local'),'OpenAI','Codex','bin');
      add(base,'Codex 桌面端');
      const bins=await readdir(base,{withFileTypes:true}).catch(()=>[]);
      const dirs=await Promise.all(bins.filter(x=>x.isDirectory()).map(async x=>{
        const dir=path.join(base,x.name);
        return {dir,time:(await inspect(dir))?.mtimeMs||0};
      }));
      for(const x of dirs.sort((a,b)=>b.time-a.time))add(x.dir,'Codex 桌面端');
      if(env.LOCALAPPDATA)add(path.join(env.LOCALAPPDATA,'Microsoft','WinGet','Links'),'WinGet');
      if(env.ProgramFiles)add(path.join(env.ProgramFiles,'OpenAI','Codex','bin'),'程序目录');
    }
  }
  const visited=new Set(),attempted=new Set();
  const deadline=Date.now()+8000;
  for(const [location,source] of locations){
    if(visited.has(location))continue;
    visited.add(location);
    for(const {file} of await candidates(location,source)){
      const key=windows?file.toLowerCase():file;
      if(attempted.has(key)||!(await inspect(file))?.isFile())continue;
      attempted.add(key);
      const command=file.toLowerCase().endsWith('.js')?[process.execPath,file]:[file];
      if(Date.now()>=deadline)break;
      try{
        const {stdout}=await run(command[0],[...command.slice(1),'--version'],{windowsHide:true,timeout:Math.min(3500,Math.max(100,deadline-Date.now())),maxBuffer:32768,shell:false});
        const version=stdout.match(/^codex-cli\s+([\w.+-]+)/im)?.[1];
        if(version)return {ok:true,file,version,source,command};
      }catch{}
    }
  }
  throw invalid(manual?'没有找到可用的 Codex CLI。请检查文件或安装目录，确认能运行 codex --version。':'未检测到 Codex CLI，请在电脑的「设置 → Codex 路径」中指定安装位置。');
}
