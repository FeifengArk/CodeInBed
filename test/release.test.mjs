import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFile,mkdir,mkdtemp,readFile,readdir,rm,utimes,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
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

test('新安装仅监听本机，只有手动选中的私网 /24 网卡可用于手机连接',async t=>{
  const {load,dir,runtime}=await fixture(t);
  t.mock.method(os,'networkInterfaces',()=>({home:[nic('10.23.8.5')]}));
  const network=await load('network.mjs');
  assert.equal(network.lan,false);
  assert.equal(network.ip,'');
  const choices=network.lanChoices({desk:[
    nic('10.23.8.5'),nic('172.31.5.16'),nic('192.168.80.10'),nic('192.0.2.8'),nic('172.32.5.6'),
    nic('127.0.0.1'),nic('0.0.0.0'),nic('::1'),{...nic('10.23.8.9'),netmask:'255.255.0.0'}
  ]});
  assert.deepEqual(choices.map(n=>n.address),['10.23.8.5','172.31.5.16','192.168.80.10']);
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
