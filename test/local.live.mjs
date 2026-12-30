import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {port,pid}=JSON.parse(await readFile(new URL('../.runtime/endpoint.json',import.meta.url),'utf8')
  .catch(()=>{throw Error('请先在此项目目录启动服务，再运行 npm.cmd run test:live。');}));
const base='http://127.0.0.1:'+port;
const status=await (await fetch(base+'/api/local/status',{redirect:'error',signal:AbortSignal.timeout(3000)})).json();
assert.equal(status.name,'codeinbed');
assert.equal(status.pid,pid,'服务已变化，请重新启动本目录的服务。');
test('本机页面可加载，静态文件和配置文件隔离',async()=>{
  const home=await fetch(base+'/');
  assert.match(await home.text(),/CodeInBed/);
  for(const file of ['controls.js','connection.js','progress.js','insets.css','surface.css','settings.js','updates.js','updates.css']){
    assert.equal((await fetch(base+'/'+file)).status,200,file);
  }
  assert.equal((await fetch(base+'/.runtime/pair.txt')).status,404);
  assert.equal((await fetch(base+'/server.mjs')).status,404);
});
test('局域网未配对设备无法读取对话和管理接口',async t=>{
  const {lan,address}=status;
  if(!lan)return t.skip('仅本机模式');
  const url=new URL(address).origin;
  const page=await fetch(url+'/');
  assert.match(await page.text(),/pairForm/);
  assert.equal((await fetch(url+'/insets.css')).status,200);
  for(const path of ['/api/bootstrap','/api/threads','/api/tools','/api/events','/api/local/status','/api/local/codex-check','/api/local/updates','/api/local/network','/updates.js','/connect']){
    assert.equal((await fetch(url+path)).status,401,path);
  }
});
test('拦截跨站和未带防伪令牌的请求',async()=>{
  assert.equal((await fetch(base+'/api/bootstrap',{headers:{Origin:'http://example.invalid'}})).status,403);
  assert.equal((await fetch(base+'/api/threads',{method:'POST',body:'{}',headers:{'Content-Type':'application/json'}})).status,403);
});
test('本机 Codex 可加载模型、项目和会话',async()=>{
  const doc=await (await fetch(base+'/api/bootstrap')).json();
  assert.ok(doc.models.length);
  assert.ok(doc.projects.includes(doc.cwd));
  assert.ok(Array.isArray(doc.threads));
});

test('电脑可以检测 Codex CLI，验证错误路径不影响当前程序',async()=>{
  const check=codexPath=>fetch(base+'/api/local/codex-check',{method:'POST',
    headers:{'Content-Type':'application/json','X-CSRF-Token':status.csrf},body:JSON.stringify({codexPath})});
  const bad=await check('invalid --version');
  assert.equal(bad.status,400);
  const good=await check(status.settings.codexPath||'');
  assert.equal(good.status,200);
  const cli=await good.json();
  assert.equal(cli.ok,true);
  assert.equal(cli.file,status.codex.file);
  assert.equal(cli.version,status.codex.version);
  assert.equal(Object.hasOwn(cli,'command'),false);
});

test('同一页面重连时释放旧连接，新连接能收到浏览器可识别的心跳',{timeout:18000},async()=>{
  const url=base+'/api/events?tab=live-test-'+Date.now();
  const signal=AbortSignal.timeout(16000);
  const first=await fetch(url,{signal});
  const reader=first.body.getReader();
  await reader.read();
  const next=await fetch(url,{signal});
  const second=next.body.getReader();
  try{
    while(!(await reader.read()).done){}
    let text='';
    while(!text.includes('event: heartbeat\n')){
      const {done,value}=await second.read();
      assert.ok(!done);
      text=(text+Buffer.from(value).toString('utf8')).slice(-8192);
    }
    assert.match(text,/event: heartbeat\ndata: \d+/);
  }finally{await second.cancel();}
});
