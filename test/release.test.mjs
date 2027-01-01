import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFile,mkdir,mkdtemp,readFile,readdir,rm,utimes,writeFile} from 'node:fs/promises';
import {execFile,fork} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {promisify} from 'node:util';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));
const read=name=>readFile(path.join(root,name),'utf8');
const run=promisify(execFile);
const nic=address=>({address,netmask:'255.255.255.0',internal:false});

test('CodeInBed 发布名称、页面标题和 Windows 启停入口保持一致',async()=>{
  const pkg=JSON.parse(await read('package.json'));
  const lock=JSON.parse(await read('package-lock.json'));
  const files=JSON.parse(await read('scripts/source-files.json'));
  assert.equal(pkg.name,'codeinbed');
  assert.equal(lock.name,pkg.name);
  assert.equal(lock.packages[''].name,pkg.name);
  for(const file of ['index.html','connect.html','pair.html'])
    assert.match(await read('public/'+file),/<title>[^<]*CodeInBed<\/title>/);
  const guide=await read('README.md');
  for(const [file,mode] of [['启动CodeInBed.cmd','start'],['停止CodeInBed.cmd','stop']]){
    assert.ok(files.includes(file)&&guide.includes(file),file);
    assert.ok((await read(file)).includes('node manage.mjs '+mode),file);
  }
  assert.match(guide,/Codex CLI/);
});

async function fixture(t){
  const scratch=path.join(root,'.scratch');
  await mkdir(scratch,{recursive:true});
  const dir=await mkdtemp(path.join(scratch,'release-'));
  t.after(async()=>{if(path.dirname(dir)===scratch)await rm(dir,{recursive:true,force:true,maxRetries:3});});
  for(const file of ['network.mjs','access.mjs','manage.mjs'])await copyFile(path.join(root,file),path.join(dir,file));
  const runtime=path.join(dir,'.runtime');
  await mkdir(runtime);
  const load=file=>import(pathToFileURL(path.join(dir,file)).href);
  return {dir,runtime,load};
}

test('发布清单排除运行状态、凭据文件和本机依赖，所有锁定依赖都有许可记录',async()=>{
  const files=JSON.parse(await read('scripts/source-files.json'));
  assert.equal(files.length,new Set(files).size);
  for(const name of files){
    assert.doesNotMatch(name,/(^|\/)(\.{1,2}|\.git|\.runtime|\.scratch|\.cache|\.codex|node_modules|dist|coverage|test-results|playwright-report|__pycache__|\.env[^/]*|\.npmrc|pair\.txt|phone\.png|device\.sha256|auth\.json)(\/|$)|\.(log|pem|key|pfx|zip|exe|lnk|pdb|har|trace|bak|tmp|pyc|sqlite|db)$/i);
    assert.ok((await readFile(path.join(root,name))).length>0,name);
  }
  for(const name of ['LICENSE','DISCLAIMER.md','README.md','SECURITY.md','使用说明.md','package-lock.json','scripts/source-files.json'])
    assert.ok(files.includes(name),name);
  const pkg=JSON.parse(await read('package.json'));
  const lock=JSON.parse(await read('package-lock.json'));
  const notices=await read('THIRD_PARTY_NOTICES.md');
  assert.equal(pkg.private,true);
  assert.ok((await read('README.md')).includes(pkg.description));
  for(const page of ['connect','pair'])assert.match(await read('public/'+page+'.html'),/href="\/disclaimer"/);
  assert.equal(lock.version,pkg.version);
  assert.equal((await import('../updates.mjs')).currentVersion,pkg.version);
  assert.equal(lock.packages[''].version,pkg.version);
  assert.ok((await read('bridge.mjs')).includes("version:'"+pkg.version+"'"));
  for(const [key,dep] of Object.entries(lock.packages)){
    if(!key)continue;
    const label=key.split('node_modules/').pop()+'@'+dep.version;
    assert.ok(notices.includes(label)&&notices.split('\n').some(row=>row.includes(label)&&row.includes('| '+dep.license+' |')),label);
    assert.equal(new URL(dep.resolved).origin,'https://registry.npmjs.org');
    assert.match(dep.integrity,/^sha512-/);
  }
});

test('Windows 快捷方式保留同名项，首次创建、重复启动和手动恢复均使用当前目录及图标',{skip:process.platform!=='win32'},async t=>{
  const {dir}=await fixture(t);
  const desktop=path.join(dir,'模拟 桌面'),folder=path.join(dir,'解压 目录');
  await mkdir(desktop);
  await mkdir(folder);
  for(const name of ['启动CodeInBed.cmd','bedside.ico'])await copyFile(path.join(root,name),path.join(folder,name));
  for(const name of ['启动CodeInBed.cmd','连接手机.cmd']){
    const cmd=await read(name);
    assert.match(cmd,/call scripts\\shortcut\.cmd auto\s+node manage\.mjs (start|connect)/i);
  }
  assert.match(await read('创建桌面快捷方式.cmd'),/call scripts\\shortcut\.cmd manual/i);
  const check=[
    "$ErrorActionPreference='Stop'",
    "Add-Type -Path (Resolve-Path 'scripts\\DesktopShortcut.cs').Path -ReferencedAssemblies 'System.dll','System.Core.dll','Microsoft.CSharp.dll'",
    "$desk=$env:TEST_DESKTOP; $app=$env:TEST_FOLDER",
    "if (!(Test-Path -LiteralPath $desk -PathType Container)) { throw 'missing fixture' }",
    "$another=[IO.Directory]::CreateDirectory((Join-Path $app 'another')).FullName",
    "Copy-Item -LiteralPath (Join-Path $app '启动CodeInBed.cmd'),(Join-Path $app 'bedside.ico') -Destination $another",
    "$other=[CodeInBed.DesktopShortcut]::Ensure($another,$desk,$false)",
    "$expected=Join-Path $another '启动CodeInBed.cmd'",
    "$saved=[CodeInBed.DesktopShortcut]::Ensure($app,$desk,$true)",
    "if ($saved -ne (Join-Path $desk 'CodeInBed (2).lnk')) { throw 'name collision' }",
    "$link=[CodeInBed.DesktopShortcut]::Inspect($saved)",
    "if ($link.TargetPath -ne (Join-Path $app '启动CodeInBed.cmd') -or $link.WorkingDirectory -ne $app) { throw 'target' }",
    "if (($link.IconLocation -replace ',\\s*0$','') -ne (Join-Path $app 'bedside.ico')) { throw 'icon' }",
    "if ([CodeInBed.DesktopShortcut]::Ensure($app,$desk,$true)) { throw 'duplicate' }",
    "Rename-Item -LiteralPath $saved -NewName 'removed.old'",
    "if ([CodeInBed.DesktopShortcut]::Ensure($app,$desk,$true) -or (Test-Path -LiteralPath $saved)) { throw 'unexpected recreation' }",
    "if ([CodeInBed.DesktopShortcut]::Ensure($app,$desk,$false) -ne $saved -or !(Test-Path -LiteralPath $saved)) { throw 'repair' }",
    "if ([CodeInBed.DesktopShortcut]::Inspect($other).TargetPath -ne $expected) { throw 'unrelated link changed' }"
  ].join('\n');
  await run('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',check],{
    cwd:root,windowsHide:true,env:{...process.env,TEST_DESKTOP:desktop,TEST_FOLDER:folder}
  });
});

test('新安装仅监听本机，只有手动选中的私网 IPv4 网卡可用于手机连接',async t=>{
  const {load,dir,runtime}=await fixture(t);
  t.mock.method(os,'networkInterfaces',()=>({home:[nic('10.23.8.5')]}));
  const network=await load('network.mjs');
  assert.equal(network.lan,false);
  assert.equal(network.ip,'');
  const choices=network.lanChoices({desk:[
    nic('10.23.8.5'),nic('172.31.5.16'),nic('192.168.80.10'),nic('192.0.2.8'),nic('172.32.5.6'),
    nic('127.0.0.1'),nic('0.0.0.0'),nic('::1'),{...nic('10.23.8.9'),netmask:'255.255.0.0'}
  ]});
  assert.deepEqual(choices.map(n=>n.address),['10.23.8.5','172.31.5.16','192.168.80.10','10.23.8.9']);
  assert.equal(network.sameSubnet('10.23.8.5','10.23.8.123'),true);
  assert.equal(network.sameSubnet('10.23.8.5','10.23.80.123'),false);
  const cli=(...args)=>run(process.execPath,['manage.mjs','lan',...args],{cwd:dir,windowsHide:true});
  await assert.rejects(cli('192.0.2.8'),e=>e.code===1);
  await cli('off');
  assert.deepEqual(JSON.parse(await readFile(path.join(runtime,'lan.json'),'utf8')),{address:''});
});

test('在模拟网卡上生成配对信息，不把二维码和配对码写到磁盘',async t=>{
  const {load,runtime}=await fixture(t);
  const address='10.23.8.5';
  t.mock.method(os,'networkInterfaces',()=>({home:[nic(address)]}));
  await writeFile(path.join(runtime,'lan.json'),JSON.stringify({address}));
  const access=await load('access.mjs');
  access.renew();
  const result=await access.pairing('http://'+address+':47831/');
  assert.equal(result.lan,true);
  assert.ok(/^\d{8}$/.test(result.code));
  assert.ok(result.qr.startsWith('data:image/png;base64,'));
  assert.deepEqual(await readdir(runtime),['lan.json']);
});

test('重启后不再显示已超过 30 天的配对记录',async t=>{
  const {load,runtime}=await fixture(t);
  const file=path.join(runtime,'device.sha256');
  const past=new Date(Date.now()-31*86400000);
  await writeFile(file,'0'.repeat(64));
  await utimes(file,past,past);
  const access=await load('access.mjs');
  assert.equal((await access.pairing('')).paired,false);
});

test('手机切换记住设置时同步 Cookie，重启沿用原配对和到期时间，撤销后旧请求不能续写',async t=>{
  const {load,runtime,dir}=await fixture(t);
  const host='10.23.8.5',origin='http://'+host+':47831';
  t.mock.method(os,'networkInterfaces',()=>({home:[nic(host)]}));
  await writeFile(path.join(runtime,'lan.json'),JSON.stringify({address:host}));
  const net=await load('network.mjs'),access=await load('access.mjs');
  const day=86400000,start=Date.now();
  let now=start;
  t.mock.method(Date,'now',()=>now);
  const record=()=>({setHeader(name,value){assert.equal(name,'Set-Cookie');this.value=value;}});
  const noop=()=>{};
  async function pair(api){
    api.renew();
    const {code}=await api.pairing(origin+'/');
    const req={socket:{localAddress:host,remoteAddress:'10.23.8.8'},url:'/api/threads',
      headers:{host:host+':47831',origin,'content-type':'application/json'},
      async *[Symbol.asyncIterator](){yield JSON.stringify({code});}};
    const res=record();
    await api.pairAction(req,res,'/pair',noop);
    assert.match(res.value,/^bedside=[a-f0-9]{64}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=2592000$/);
    req.headers.cookie=res.value.split(';')[0];
    return req;
  }
  const req=await pair(access);
  const scope=access.recoveryScope(req),file=path.join(runtime,'device.sha256');
  assert.match(scope,/^[a-f0-9]{32}$/);
  assert.ok(!(await readFile(file,'utf8')).includes(scope)&&!req.headers.cookie.includes(scope));
  assert.equal(access.recoveryScope({...req,headers:{cookie:'bedside='+scope}}),null);
  const pc={socket:{localAddress:net.local,remoteAddress:net.local},headers:{}};
  assert.equal(access.recoveryScope(pc),'');
  const pcRes=record();access.syncCookie(pc,pcRes);assert.equal(pcRes.value,undefined);
  async function toggle(remember){
    const old={...net.settings};
    net.settings.remember=remember;
    await access.changeTrust(old,noop);
    const res=record();access.syncCookie(req,res);
    assert.equal(res.value.split(';')[0],req.headers.cookie);
    return res.value;
  }
  now=start+day;
  assert.match(await toggle(false),/; HttpOnly; SameSite=Strict$/);
  assert.equal(access.recoveryScope(req),'');
  assert.equal(await readFile(file,'utf8'),'');
  now=start+4*day;
  assert.match(await toggle(true),/; Max-Age=2246400$/);
  assert.equal(access.recoveryScope(req),scope);
  now=start+5*day;
  const again=await import(pathToFileURL(path.join(dir,'access.mjs')).href+'?restart');
  assert.equal(again.recoveryScope(req),scope);
  const restored=record();again.syncCookie(req,restored);
  const remaining=Number(/; Max-Age=(\d+)$/.exec(restored.value)[1]);
  assert.ok(remaining<=25*86400&&remaining>=25*86400-1);
  const next=await pair(again);
  assert.notEqual(again.recoveryScope(next),scope);
  assert.equal(again.recoveryScope(req),null);
  const late=record();again.syncCookie({...req,url:'/'},late);assert.equal(late.value,undefined);
  now=start+30*day;
  assert.equal(access.recoveryScope(req),null);
  assert.equal(again.authorized(next),true);
  await again.forget(noop);
  assert.equal(again.recoveryScope(next),null);
});

test('模拟手机的配对状态只属于当前请求，页面、启动接口和 304 返回相同恢复标识',{timeout:15000},async t=>{
  const {dir,runtime}=await fixture(t);
  await mkdir(path.join(dir,'public'));
  for(const name of ['server.mjs','activity.mjs','updates.mjs','public/index.html','public/recovery.js'])
    await copyFile(path.join(root,name),path.join(dir,name));
  const stub=(file,source)=>writeFile(path.join(dir,file),source);
  await stub('codex-path.mjs','export const cleanPath=x=>x, detectCodex=async()=>({ok:true});');
  await stub('bridge.mjs','export class Bridge {close(){}}');
  await stub('tasks.mjs','export class Tasks {list(){return {threads:[]};}}');
  // Use loopback exclusively, treating the test client as a phone. No CLI or real network.
  await copyFile(path.join(dir,'network.mjs'),path.join(dir,'base.mjs'));
  await stub('network.mjs',`
    import http from 'node:http';
    export * from './base.mjs';
    export const local='127.0.0.2';
    export async function allocate(handle){
      const server=http.createServer(handle);
      await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
      return {port:server.address().port,servers:[server]};
    }
    export async function publish(port){process.send(port);return '';}
  `);
  const token='b'.repeat(64),saved=createHash('sha256').update(token).digest('hex');
  await writeFile(path.join(runtime,'device.sha256'),saved);
  const server=fork('server.mjs',['--local'],{cwd:dir,windowsHide:true,execArgv:[]});
  const exited=once(server,'exit');
  try{
    const [port]=await Promise.race([once(server,'message'),exited.then(()=>{throw Error('模拟服务未启动');})]);
    const get=(url,cookie=token,headers={})=>fetch('http://127.0.0.1:'+port+url,{
      headers:{cookie:'bedside='+cookie,...headers},redirect:'error',signal:AbortSignal.timeout(3000)
    });
    for(const paired of [false,true]){
      const response=await get('/pair/mode',paired?token:'unpaired');
      assert.equal(response.headers.get('cache-control'),'no-store');
      assert.deepEqual(await response.json(),{paired,pairCode:true,remember:true});
    }
    assert.equal((await get('/recovery.js','unpaired')).status,401);
    assert.equal((await get('/recovery.js')).status,200);
    const page=await get('/'),html=await page.text();
    assert.equal(page.headers.get('cache-control'),'no-store');
    assert.match(page.headers.get('set-cookie'),/; HttpOnly; SameSite=Strict; Max-Age=\d+$/);
    const scope=html.match(/<html [^>]*data-recovery-scope="([a-f0-9]{32})"/)?.[1];
    assert.ok(scope&&!html.includes(token)&&!html.includes(saved));
    const bootstrap=await (await get('/api/bootstrap')).json();
    assert.equal(bootstrap.recoveryScope,scope);
    const list=await get('/api/threads');
    assert.equal(list.headers.get('x-recovery-scope'),scope);
    const headers={'If-None-Match':list.headers.get('etag')};
    const same=await get('/api/threads',token,headers);
    assert.equal(same.status,304);
    assert.equal(same.headers.get('x-recovery-scope'),scope);
    const denied=await get('/api/threads',scope,headers);
    assert.equal(denied.status,401);
    assert.equal(denied.headers.get('x-recovery-scope'),null);
    assert.equal(denied.headers.get('set-cookie'),null);
  }finally{
    if(server.exitCode===null)server.kill();
    await exited;
  }
});

test('局域网使用真实掩码，远程只识别 Tailscale 网卡，两个入口分别校验配对',async t=>{
  const {load}=await fixture(t);
  const lan='192.168.16.21',remote='100.77.12.4';
  const devices={WiFi:[{...nic(lan),netmask:'255.255.254.0'}],Tailscale:[nic(remote)],ISP:[nic('100.85.10.8')]};
  t.mock.method(os,'networkInterfaces',()=>devices);
  const net=await load('network.mjs'),access=await load('access.mjs');
  assert.deepEqual(net.networks().remote.map(n=>n.address),[remote]);
  assert.throws(()=>net.plannedNetwork('remote','100.85.10.8'),e=>e.statusCode===409);
  assert.throws(()=>net.plannedNetwork('lan','0.0.0.0'));
  assert.equal(net.permits(lan,'192.168.17.42'),false);
  await net.commitNetwork(net.plannedNetwork('lan',lan));
  await net.commitNetwork(net.plannedNetwork('remote',remote));
  assert.equal(net.permits(lan,'192.168.17.42'),true);
  assert.equal(net.permits(lan,'192.168.18.6'),false);
  assert.equal(net.permits(lan,'192.168.17.255'),false);
  assert.equal(net.permits(lan,'100.90.11.3'),false);
  assert.equal(net.permits(remote,'100.90.11.3'),true);
  assert.equal(net.permits(remote,'192.168.16.20'),false);
  assert.equal(net.sameSubnet(lan,'192.168.16.20','255.0.255.0'),false);
  assert.equal(net.permits('127.0.0.1',lan),false);
  access.renew();
  const grant=async(host,mode,peer)=>{
    const link='http://'+host+':47831';
    const {code}=await access.pairing(link+'/',mode);
    assert.match(code,/^\d{8}$/);
    const req={socket:{localAddress:host,remoteAddress:peer},headers:{host:host+':47831',origin:link,'content-type':'application/json'},
      async *[Symbol.asyncIterator](){yield JSON.stringify({code});}};
    const res={setHeader:(key,value)=>{req.headers.cookie=value.split(';')[0];}};
    await access.pairAction(req,res,'/pair',()=>{});
    return req;
  };
  const a=await grant(lan,'lan','192.168.16.40'),b=await grant(remote,'remote','100.90.11.3');
  assert.ok(access.authorized(a)&&access.authorized(b));
  assert.ok(!access.authorized({...b,headers:a.headers}));
  assert.ok(!access.authorized({...a,headers:b.headers}));
  delete devices.Tailscale;
  assert.equal(net.permits(remote,'100.90.11.3'),false);
  await net.commitNetwork(net.plannedNetwork('remote',''));
  assert.equal(net.networks().lanIp,lan);
  await access.forget(()=>{});
  assert.equal(access.authorized(a),false);
});
