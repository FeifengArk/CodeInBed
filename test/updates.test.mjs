import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

const origin='https://github.com/FeifengArk/CodeInBed/releases';
const endpoint='https://api.github.com/repos/FeifengArk/CodeInBed/releases?per_page=100';
const digest='a1'.repeat(32);
const load=()=>import('../updates.mjs?case='+Math.random());
const makeAsset=(tag,suffix)=>({
  name:'CodeInBed-'+tag+'-'+suffix,size:123456,state:'uploaded',digest:'sha256:'+digest,
  browser_download_url:origin+'/download/'+tag+'/CodeInBed-'+tag+'-'+suffix
});
const release=tag=>({
  tag_name:tag,name:'CodeInBed '+tag,body:'更新说明',draft:false,prerelease:false,published_at:'2026-12-30T08:01:09Z',
  html_url:origin+'/tag/'+tag,assets:['setup.exe','windows.zip','source.zip'].map(s=>makeAsset(tag,s))
});
test('更新只访问公开 GitHub API，合并并发请求，并按数字版本比较已发布的稳定版',async t=>{
  const rows=['v1.1','v1.9.2','v1.10','v2.0-beta','v2.0+build','v99.1/../x'].map(release);
  rows.push({...release('v12.2'),prerelease:true},{...release('v23.0'),draft:true},
    {...release('v25.4'),html_url:'https://example.invalid/releases/tag/v25.4'});
  const api=t.mock.method(globalThis,'fetch',async()=>Response.json(rows));
  const {getUpdates,currentVersion}=await load();
  const [a,b]=await Promise.all([getUpdates(),getUpdates(true)]);
  assert.deepEqual(a,b);assert.equal(a.currentVersion,currentVersion);
  assert.deepEqual(a.history.map(row=>row.tag),['v1.10','v1.9.2','v1.1']);
  assert.equal(a.latestVersion,'1.10.0');assert.equal(a.available,true);
  assert.deepEqual(a.history[0].assets.map(x=>x.kind),['setup','zip']);
  assert.equal(a.history[0].assets[1].sha256,digest);
  await getUpdates();await getUpdates(true);
  assert.equal(api.mock.callCount(),1);
  const [url,options]=api.mock.calls[0].arguments;
  assert.equal(url,endpoint);assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');
  assert.deepEqual(Object.keys(options.headers).sort(),['Accept','User-Agent']);
  assert.equal(options.body,undefined);
});
test('忽略损坏的校验值、同名资产、伪造来源和不匹配的下载文件',async t=>{
  const rows=['v1.1','v1.0','v0.9','v0.8','v0.7'].map(release);
  rows[0].assets[0].digest='sha256:'+digest+'00';rows[0].assets[1].digest=null;
  rows[1].assets[0].browser_download_url+='?redirect=1';rows[1].assets[1].browser_download_url='https://github.com.example.invalid/FeifengArk/CodeInBed/releases/download/v1.0/CodeInBed-v1.0-windows.zip';
  rows[2].assets[0].state='open';rows[2].assets[1].name='CodeInBed-v0.9-other.zip';
  rows[3].assets.push(...rows[3].assets);
  rows[4].assets[0].size=0;rows[4].assets[1].browser_download_url=makeAsset('v0.6','windows.zip').browser_download_url;
  t.mock.method(globalThis,'fetch',async()=>Response.json(rows));
  const data=await (await load()).getUpdates();
  assert.equal(data.available,false);assert.equal(data.latestVersion,'1.1.0');
  assert.equal(data.history.length,5);assert.ok(data.history.every(r=>r.assets.length===0));
});
test('自动检查六小时缓存，手动刷新受限，失败不会触发请求循环',async t=>{
  let now=Date.UTC(2026,11,30);
  t.mock.method(Date,'now',()=>now);
  const api=t.mock.method(globalThis,'fetch',async()=>Response.json([release('v1.0')]));
  const {getUpdates}=await load();
  await getUpdates();now+=16_000;await getUpdates();assert.equal(api.mock.callCount(),1);
  await getUpdates(true);assert.equal(api.mock.callCount(),2);
  now+=6*3600_000;await getUpdates();assert.equal(api.mock.callCount(),3);
  api.mock.mockImplementation(async()=>{throw Error('private diagnostic');});
  now+=16_000;await assert.rejects(getUpdates(true),{statusCode:503});
  const calls=api.mock.callCount();
  now+=60_000;await assert.rejects(getUpdates(),/GitHub Releases/);assert.equal(api.mock.callCount(),calls);
});
test('REST 限流时只采用官方 latest 指向的稳定版及同一资产的官网摘要',async t=>{
  const {currentVersion,getUpdates}=await load();
  const nextTag='v'+(Number(currentVersion.split('.')[0])+1)+'.0';
  const asset=makeAsset(nextTag,'setup.exe'),path=new URL(asset.browser_download_url).pathname;
  const api=t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(url===endpoint)return new Response('',{status:403});
    if(url===origin+'/latest'&&options.redirect==='manual')return new Response(null,{status:302,headers:{location:origin+'/tag/'+nextTag}});
    if(url===origin+'.atom')return new Response('<entry><link href="'+origin+'/tag/'+nextTag+'"/><title>发布说明</title><content type="html">&lt;p&gt;内容&lt;/p&gt;</content></entry>');
    if(url===origin+'/expanded_assets/'+nextTag)return new Response('<li><a href="'+path+'"></a><span>sha256:'+digest+'</span></li><li><a href="'+path.replace('setup.exe','windows.zip')+'"></a></li><li>sha256:'+digest+'</li>');
    throw Error('unexpected host');
  });
  const data=await getUpdates();
  assert.equal(api.mock.callCount(),4);assert.equal(data.source,'web');assert.equal(data.available,true);
  assert.equal(data.history[0].notes,'内容');assert.deepEqual(data.history[0].assets.map(a=>a.url),[asset.browser_download_url]);
});
test('拒绝外域、预发布标签和路径跳转，不跟随任意重定向',async t=>{
  for(const target of ['https://example.invalid/',origin+'/tag/v2.0-beta',origin+'/tag/v1.3/../../file']){
    const api=t.mock.method(globalThis,'fetch',async url=>url===endpoint?new Response('',{status:429}):
      new Response(null,{status:302,headers:{location:target}}));
    await assert.rejects((await load()).getUpdates(),{statusCode:503});
    assert.equal(api.mock.callCount(),2);api.mock.restore();
  }
});

test('浏览器关闭自动检查后不发请求，手动检查仅按需展示安全下载和纯文本发布记录',async()=>{
  const source=await readFile(new URL('../public/updates.js',import.meta.url),'utf8');
  class Element{
    constructor(tag){this.tag=tag;this.children=[];}
    set innerHTML(value){throw Error('不应渲染 HTML');}
    get childElementCount(){return this.children.length;}
    setAttribute(key,v){this[key]=v;}
    append(...children){this.children.push(...children);}
    replaceChildren(...children){this.children=children;}
    showModal(){this.open=true;}
    addEventListener(){}
  }
  const get=id=>nodes[id]??=new Element('input');
  const nodes={},document={getElementById:get,createElement:tag=>new Element(tag),head:new Element('head'),body:new Element('body')};
  const calls=[],downloads=[],timers=[];
  const localStorage={getItem:key=>key==='bedside.autoUpdates'?'no':null};
  const data={currentVersion:'1.1.0',latestVersion:'1.2.0',available:true,checkedAt:Date.now(),history:[
    {tag:'v1.2',url:origin+'/tag/v1.2',title:'新版本',notes:'<script>never()</script>',assets:[
      {kind:'setup',name:'CodeInBed-v1.2-setup.exe',url:makeAsset('v1.2','setup.exe').browser_download_url,sha256:digest},
      {kind:'zip',name:'CodeInBed-v1.2-windows.zip',url:'javascript:never()',sha256:digest}
    ]}
  ]};
  runInNewContext(source,{document,window:{addEventListener(){}},localStorage,AbortSignal,
    setTimeout:fn=>timers.push(fn),fetch:async url=>{calls.push(url);return Response.json(data);}});
  assert.equal(timers.length,0);assert.equal(calls.length,0);
  get('bsCheckUpdates').onclick();await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls,['/api/local/updates?check=1']);
  function visit(root){
    if(root.tag==='a'){assert.ok(root.href===origin||root.href.startsWith(origin+'/'));if(root.download)downloads.push(root.href);}
    root.children.forEach(visit);
  }
  visit(document.body);assert.deepEqual(downloads,[makeAsset('v1.2','setup.exe').browser_download_url]);
});
