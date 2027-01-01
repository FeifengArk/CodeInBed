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
  const body=await home.text();
  assert.match(body,/CodeInBed/);
  assert.match(body,/<html [^>]*data-recovery-scope=""/);
  assert.equal(home.headers.get('set-cookie'),null);
  for(const file of ['controls.js','connection.js','progress.js','recovery.js','insets.css','surface.css','settings.js','updates.js','updates.css']){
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
  const body=await page.text();
  assert.match(body,/pairForm/);
  assert.doesNotMatch(body,/data-recovery-scope=/);
  const mode=await fetch(url+'/pair/mode');
  assert.equal(mode.headers.get('cache-control'),'no-store');
  assert.deepEqual(await mode.json(),{paired:false,pairCode:status.settings.pairCode,remember:status.settings.remember});
  assert.equal((await fetch(url+'/insets.css')).status,200);
  for(const path of ['/api/bootstrap','/api/threads','/api/tools','/api/events','/api/local/status','/api/local/codex-check','/api/local/updates','/api/local/network','/updates.js','/recovery.js','/connect']){
    assert.equal((await fetch(url+path)).status,401,path);
  }
});
test('拦截跨站和未带防伪令牌的请求',async()=>{
  assert.equal((await fetch(base+'/api/bootstrap',{headers:{Origin:'http://example.invalid'}})).status,403);
  assert.equal((await fetch(base+'/api/threads',{method:'POST',body:'{}',headers:{'Content-Type':'application/json'}})).status,403);
});
test('本机 Codex 可加载模型、项目和会话',async()=>{
  const doc=await (await fetch(base+'/api/bootstrap')).json();
  assert.equal(doc.recoveryScope,'');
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

test('带版本的静态资源支持压缩和复用，配对信息与管理接口不缓存',async()=>{
  const html=await fetch(base+'/');
  assert.equal(html.headers.get('cache-control'),'no-store');
  const body=await html.text();
  const url=body.match(/src="(\/app\.js\?v=[a-f0-9]+)"/)?.[1];
  assert.ok(url);
  const version=new URL(url,base).search;
  const script=await fetch(base+url,{headers:{'Accept-Encoding':'br, gzip;q=0.8'}});
  assert.equal(script.headers.get('content-encoding'),'gzip');
  assert.equal(script.headers.get('vary'),'Accept-Encoding');
  assert.match(script.headers.get('cache-control'),/private, max-age=\d+, immutable/);
  assert.ok((await script.text()).includes('./controls.js'+version));
  assert.ok(body.includes('/controls.js'+version));
  const plain=await fetch(base+'/app.js',{headers:{'Accept-Encoding':'gzip;q=0, *;q=1'}});
  assert.equal(plain.headers.get('content-encoding'),null);
  assert.equal(plain.headers.get('cache-control'),'no-store');
  await plain.body.cancel();
  const local=await fetch(base+'/api/local/status');
  assert.equal(local.headers.get('content-encoding'),null);
  assert.equal(local.headers.get('cache-control'),'no-store');
  await local.body.cancel();
});
test('条件请求保留鉴权，对话未变化时无需再次传输内容',async()=>{
  const first=await fetch(base+'/api/trash');
  const etag=first.headers.get('etag');
  assert.match(etag,/^W\/"[\w-]+"$/);
  assert.equal(first.headers.get('cache-control'),'no-store');
  await first.json();
  const headers={'If-None-Match':etag};
  const same=await fetch(base+'/api/trash',{headers});
  assert.equal(same.status,304);
  assert.equal(await same.text(),'');
  const changed=await fetch(base+'/api/trash',{headers:{'If-None-Match':'W/"old"'}});
  assert.equal(changed.status,200);
  await changed.json();
  for(const host of [status.networks.lanIp,status.networks.remoteIp].filter(Boolean)){
    const origin='http://'+host+':'+port;
    const denied=await fetch(origin+'/api/trash',{headers});
    assert.equal(denied.status,401);
    assert.equal(denied.headers.get('etag'),null);
    const page=await fetch(origin+'/');
    assert.equal(page.headers.get('cache-control'),'no-store');
    const html=await page.text();
    const nonce=html.match(/<script type="module" nonce="([^"]+)">/)?.[1];
    assert.ok(nonce&&page.headers.get('content-security-policy').includes("'nonce-"+nonce+"'"));
    assert.match(html,/data-pair-code="(?:true|false)"/);
    assert.ok(!html.includes(status.csrf));
    assert.doesNotMatch(html,/<script [^>]*src=|<link rel="stylesheet"/);
  }
});
