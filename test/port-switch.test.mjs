import {spawn} from 'node:child_process';
import {mkdtemp,mkdir,copyFile,readFile,writeFile,rm} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';
import {once} from 'node:events';
import net from 'node:net';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

test('独立服务可在端口冲突后切换地址并保存设置',{timeout:15000},async()=>{
  const project=fileURLToPath(new URL('..',import.meta.url));
  const scratch=path.join(project,'.scratch');
  await mkdir(scratch,{recursive:true});
  const dir=await mkdtemp(path.join(scratch,'local-port-'));
  const hold=net.createServer();
  hold.listen(0,'127.0.0.1');
  await once(hold,'listening');
  const taken=hold.address().port;
  let svc,base;
  try{
   await mkdir(path.join(dir,'.runtime'));
   for(const file of ['server.mjs','updates.mjs','network.mjs','access.mjs','tasks.mjs','bridge.mjs','desktop-guide.mjs','desktop-guide.ps1','activity.mjs','codex-path.mjs','DISCLAIMER.md'])await copyFile(path.join(project,file),path.join(dir,file));
   await writeFile(path.join(dir,'.runtime','settings.json'),JSON.stringify({preferredPort:taken}));
   svc=spawn(process.execPath,['server.mjs','--local'],{cwd:dir,windowsHide:true,stdio:['ignore','ignore','inherit']});
   let actual;
   for(let i=0;i<50;i++){
    try{actual=JSON.parse(await readFile(path.join(dir,'.runtime','endpoint.json'),'utf8')).port;break;}catch{await wait(120);}
   }
   assert(actual&&actual!==taken);
   base='http://127.0.0.1:'+actual;
   const st=await (await fetch(base+'/api/local/status')).json();
   assert.equal(st.pid,svc.pid);assert.equal(st.lan,false);assert.equal(st.networks.localOnly,true);
   const notice=await fetch(base+'/disclaimer');
   assert.equal(notice.status,200);
   assert.match(notice.headers.get('content-type'),/^text\/plain/);
   assert.equal(await notice.text(),await readFile(path.join(project,'DISCLAIMER.md'),'utf8'));
   assert.equal((await fetch(base+'/.runtime/settings.json')).status,404);
   const opts=data=>({method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':st.csrf},body:JSON.stringify(data)});
   assert.equal((await fetch(base+'/api/local/network',opts({mode:'remote',address:'100.100.0.1'}))).status,409);
   assert.equal((await fetch(base+'/api/local/network',opts({mode:'lan',address:'192.168.0.4'}))).status,409);
   const refused=await fetch(base+'/api/local/settings',opts({preferredPort:taken,autoPort:false}));
   assert.equal(refused.status,409);
   hold.close();await once(hold,'close');
   const resp=await fetch(base+'/api/local/settings',opts({preferredPort:taken,pairCode:false,autoPort:true,startPage:'chat'}));
   const switched=await resp.json();
   assert.equal(switched.port,taken);assert.equal(switched.settings.pairCode,false);
   base='http://127.0.0.1:'+taken;
   const persisted=JSON.parse(await readFile(path.join(dir,'.runtime','settings.json'),'utf8'));
   assert.equal(persisted.startPage,'chat');assert.equal(persisted.preferredPort,taken);
   const check=await (await fetch(base+'/api/local/status')).json();
   assert.equal(check.pid,svc.pid);

   const ended=once(svc,'exit');
   await fetch(base+'/api/local/stop',opts({}));await ended;
  }finally{
   if(hold.listening)hold.close();
   if(svc&&svc.exitCode===null)svc.kill();
   if(path.dirname(dir)===scratch)await rm(dir,{recursive:true,force:true,maxRetries:2});
  }
});
