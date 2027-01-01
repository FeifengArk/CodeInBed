import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import {createRecovery} from '../public/recovery.js';

// Run the two standalone pairing pages without a browser, server or real device.
async function loadPage(name, fetch, extra = {}) {
  const source = await readFile(new URL('../public/' + name + '.js', import.meta.url), 'utf8');
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, {
      addEventListener() {},
      getAttribute(key) { return this[key]; },
      removeAttribute(key) { delete this[key]; }
    });
    return nodes.get(id);
  };
  const document = {getElementById:get, querySelector:get, addEventListener() {}};
  if(extra.flags)document.documentElement={dataset:extra.flags};
  const context = {document, window:{addEventListener() {}}, fetch,
    setInterval() {}, setTimeout, clearTimeout, AbortController, ...extra};
  await runInNewContext(source, context, {filename:name + '.js'});
  return {get, context};
}

test('连接页切换到仅本机或失去连接时清空二维码、配对码和过期地址', async () => {
  const state = {lan:true, address:'http://example.invalid:47831/', port:47831,
    settings:{preferredPort:47831}, pairCode:true, code:'12345678', qr:'mock-qr', expires:Date.now()+60000};
  const {get, context} = await loadPage('connect', async () => ({ok:true, json:async () => state}));
  assert.equal(get('qr').src, state.qr);
  assert.equal(get('pin').textContent, state.code);
  assert.equal(get('refreshPin').disabled, false);
  state.lan = false;
  await context.poll();
  assert.equal(get('lanHelp').hidden, false);
  assert.equal(get('lanCommand').textContent,'node manage.mjs lan');
  state.bundledNode=true;
  await context.poll();
  assert.equal(get('lanCommand').textContent,'.\\bin\\node.exe manage.mjs lan');
  assert.equal(get('pairSteps').hidden, true);
  assert.equal(get('address').textContent, '仅本机可用');
  assert.equal(get('qr').src, undefined);
  assert.notEqual(get('pin').textContent, state.code);
  for (const id of ['.qrFrame', '.codeBox', 'refreshPin']) assert.equal(get(id).hidden, true);
  state.lan = true;
  state.pairCode = false;
  state.code = '';
  await context.poll();
  assert.equal(get('.qrFrame').hidden, false);
  assert.equal(get('refreshPin').hidden, true);
  assert.equal(get('address').textContent, state.address);
  context.fetch = async () => { throw Error('offline'); };
  await context.poll();
  assert.equal(get('address').textContent, '');
  assert.equal(get('qr').src, undefined);
  assert.equal(get('refreshPin').disabled, true);
});

test('手机扫码先移除地址栏中的配对码，再向电脑提交一次', async () => {
  const events = [];
  const fetch = async (path, options) => {
    events.push([path, options.body && JSON.parse(options.body)]);
    return {ok:true, json:async () => path === '/pair/mode' ? {pairCode:true} : {ok:true}};
  };
  await loadPage('pair', fetch, {
    location:{hash:'#12345678', reload:() => events.push('reload')},
    history:{replaceState:(_state, _title, url) => events.push(url)}
  });
  assert.deepEqual(events, ['/', ['/pair/mode', undefined], ['/pair', {code:'12345678'}], '/', 'reload']);
});

// Run the chat module against an in-memory DOM and a scripted HTTP/SSE transport.
// No browser package or running Codex instance is required for these tests.
async function writerPage(storage={}) {
  const source=(await readFile(new URL('../public/app.js',import.meta.url),'utf8'))
    .replace(/^import .+$/gm,'').replace(/^start\(\);$/m,'');
  const noop=()=>{};
  class Element {
    value='';style={};dataset={};childNodes=[];classList={add:noop,toggle:noop,contains:()=>false};
    addEventListener(){} setAttribute(){} contains(){return false;} focus(){} animate(){}
    get options(){return this.childNodes;}
    get childElementCount(){return this.childNodes.length;}
    add(n){this.append(n);}
    prepend(...nodes){this.childNodes.unshift(...nodes);}
    append(...nodes){for(const n of nodes){n.parentElement=this;this.childNodes.push(n);}}
    replaceChildren(...nodes){this.childNodes=[];this.append(...nodes);}
    remove(){const p=this.parentElement;if(p)p.childNodes=p.childNodes.filter(n=>n!==this);}
  }
  const nodes=new Map();
  const get=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);};
  const document={getElementById:get,createElement:()=>new Element(),createTextNode:()=>new Element(),
    createDocumentFragment:()=>new Element(),body:new Element(),addEventListener:noop,
    querySelectorAll:()=>[],querySelector:()=>null,hasFocus:()=>true};
  let chosen=[];
  const plugin={label:'PDF',id:'a'.repeat(24)};
  const chooser={set:v=>{chosen=[...v];},get:()=>[...chosen],clear:()=>{chosen=[];}};
  const calls=[],rows={a:{id:'a',cwd:'D:/demo',status:'idle'},b:{id:'b',cwd:'D:/demo',status:'idle'}};
  const failure={status:409,code:'THREAD_WRITER_BUSY',error:'正在被占用'};
  const api={send:()=>failure,resume:()=>failure,confirm:()=>false};
  const fetch=async(path,opts)=>{
    const body=opts?.body&&JSON.parse(opts.body);
    calls.push({path,body});
    const [,,,id,action]=path.split('/');
    const data=path.startsWith('/api/tools')?{tools:[plugin]}:action==='fork'?{...rows.a,id:'branch'}:
      action?await api[action](body):rows[id];
    return {ok:data.status!==409,status:data.status===409?409:200,json:async()=>({...data})};
  };
  const context={document,window:{addEventListener:noop,...storage},location:{hostname:'example.invalid',hash:''},
    createRecovery,AbortController,...storage,
    picker:()=>noop,toolChooser:()=>chooser,closeBox:noop,activityBar:noop,resetLog:noop,finishSteps:noop,
    Option:class{constructor(label,value){this.label=label;this.value=value;}},
    confirmAction:(...args)=>api.confirm(...args),setTimeout:noop,setInterval:noop,clearTimeout:noop,
    matchMedia:()=>({matches:false}),fetch,rows};
  runInNewContext(source+'\nready=true;current="a";directory=rows.a.cwd;threads=Object.values(rows).map(t=>({...t}));active={...rows.a};controls();',context);
  const write=(value,attachments=[])=>{get('promptInput').value=value;chooser.set(attachments);context.resize();};
  const submit=()=>context.submit({preventDefault:noop});
  const event=(type,turnId='t',extra={})=>context.handleEvent({id:'a',type,turnId,status:'error',...extra});
  return {api,get,rows,calls,plugin,write,submit,chooser,context,event,failure,
    sends:()=>calls.filter(c=>c.path.endsWith('/send')||c.path.endsWith('/resume'))};
}

test('写入冲突保留原输入和插件，只有确认后才向原对话重发一次',async()=>{
  const p=await writerPage();
  p.write('  原始消息  ',[p.plugin]);await p.submit();
  assert.equal(p.get('writerRecovery').hidden,false);
  assert.equal(p.get('promptInput').value,'  原始消息  ');
  assert.deepEqual(p.chooser.get(),[p.plugin]);
  assert.equal(p.get('messages').childElementCount,0);
  await p.get('retryOriginal').onclick();
  assert.equal(p.sends().length,1);
  p.api.confirm=()=>true;p.api.send=()=>({turnId:'second',status:'running',stoppable:true});
  await p.get('retryOriginal').onclick();
  assert.equal(p.sends().length,2);
  assert.deepEqual(p.sends()[1].body.tools,[p.plugin.id]);
  assert.equal(p.get('writerRecovery').hidden,true);
  assert.equal(p.get('promptInput').value,'');
});

test('提交结果晚于冲突及结束事件时，原稿和工具不被清空，分叉不自动发送',async()=>{
  const p=await writerPage();
  p.api.send=()=>{
    p.event('error','t',{code:p.failure.code});p.event('done');
    return {turnId:'t',status:'error'};
  };
  p.write('保留我',[p.plugin,{id:'b'.repeat(24),label:'旧工具'}]);await p.submit();
  assert.equal(p.get('writerRecovery').hidden,false);
  assert.equal(p.get('promptInput').value,'保留我');
  assert.equal(p.chooser.get().length,2);
  await p.get('forkContinue').onclick();
  assert.equal(p.get('promptInput').value,'保留我');
  assert.deepEqual(p.chooser.get(),[p.plugin]);
  assert.equal(p.sends().length,1);
  assert.equal(p.get('writerRecovery').hidden,true);
  await p.context.openThread('a');
  assert.equal(p.chooser.get().length,2);
  assert.equal(p.get('promptInput').value,'保留我');
});

test('后台异步冲突按对话、轮次隔离，不覆盖后写的草稿或自动重发',async()=>{
  const p=await writerPage();
  p.api.send=()=>({turnId:'t',status:'running',stoppable:true});
  p.write('第一次',[p.plugin]);await p.submit();
  p.write('下一条，暂时不要发');await p.context.openThread('b');
  p.write('另一个对话');
  p.event('error','older',{code:p.failure.code});
  p.event('error','t',{code:p.failure.code});p.event('done');
  assert.equal(p.get('promptInput').value,'另一个对话');
  assert.equal(p.get('writerRecovery').hidden,true);
  await p.context.openThread('a');
  assert.equal(p.get('promptInput').value,'下一条，暂时不要发');
  assert.equal(p.get('writerRecovery').hidden,false);
  await p.get('forkContinue').onclick();
  assert.equal(p.get('promptInput').value,'第一次');
  assert.deepEqual(p.chooser.get(),[p.plugin]);
  await p.context.openThread('a');
  assert.equal(p.get('promptInput').value,'下一条，暂时不要发');
  assert.equal(p.sends().length,1);
});

test('暂停续做遇到冲突时不挪用输入框内容；检测到活跃任务时禁止重试和分叉',async()=>{
  const p=await writerPage();
  p.write('我的备注',[p.plugin]);await p.context.runAction('a','resume');
  assert.equal(p.get('writerRecovery').hidden,false);
  p.rows.a.status='running';p.rows.a.external=true;p.api.confirm=()=>true;
  await p.get('retryOriginal').onclick();await p.get('forkContinue').onclick();
  assert.equal(p.get('retryOriginal').disabled,true);
  assert.equal(p.get('promptInput').value,'我的备注');
  assert.deepEqual(p.chooser.get(),[p.plugin]);
  assert.equal(p.sends().length,1);
  assert.ok(!p.calls.some(c=>c.path.endsWith('/fork')));
});

test('普通 409 和过时的错误事件都不触发写入冲突恢复',async()=>{
  const p=await writerPage();
  p.api.send=()=>({status:409,error:'请先结束当前任务'});
  p.write('原文',[p.plugin]);await p.submit();
  assert.equal(p.get('writerRecovery').hidden,true);
  assert.equal(p.get('promptInput').value,'原文');
  p.api.send=()=>({turnId:'current',status:'running'});await p.submit();
  p.event('error','old',{code:p.failure.code});
  assert.equal(p.get('writerRecovery').hidden,true);
  assert.equal(p.get('promptInput').value,'');
});

test('桌面任务可排队、取回原稿或立即分叉，不向原轮并发提交',async()=>{
  const p=await writerPage();
  p.event('status','desktop',{external:true,status:'running'});
  p.write('电脑完成后再继续');
  assert.equal(p.get('followBtn').textContent,'排队发送');
  assert.equal(p.get('followBtn').disabled,false);
  assert.equal(p.get('branchLive').hidden,false);
  await p.get('followBtn').onclick();
  assert.equal(p.calls.length,0);
  p.api.confirm=()=>true;
  p.api.queue=()=>({ok:true,queued:{key:'one',state:'waiting',preview:'电脑完成后再继续'}});
  p.api.unqueue=()=>({ok:true,text:'电脑完成后再继续'});
  await p.get('followBtn').onclick();
  assert.equal(p.calls.at(-1).body.turnId,'desktop');
  assert.equal(p.calls.at(-1).body.native,true);
  assert.equal(p.get('queuedNote').hidden,false);
  assert.equal(p.get('promptInput').value,'');
  await p.get('unqueueBtn').onclick();
  assert.equal(p.get('promptInput').value,'电脑完成后再继续');
  assert.equal(p.get('queuedNote').hidden,true);
  assert.equal(p.sends().length,0);
});
test('电脑网页发起的任务允许手机补充文字，失败保留草稿',async()=>{
  const p=await writerPage();
  p.event('status','owned',{external:false,status:'running',stoppable:true});
  p.write('只改首页');
  assert.equal(p.get('followBtn').textContent,'补充指令');
  p.api.steer=()=>({status:409,error:'task changed'});
  await p.get('followBtn').onclick();
  assert.equal(p.get('promptInput').value,'只改首页');
  assert.equal(p.calls.at(-1).body.turnId,'owned');
  p.api.steer=()=>({ok:true,turnId:'owned'});
  await p.get('followBtn').onclick();
  assert.equal(p.get('promptInput').value,'');
  assert.equal(p.sends().length,0);
});
test('手机唤醒、网络切换与静默断流重建单个连接，过期回调不生效',async t=>{
  const {watchEvents}=await import('../public/connection.js');
  const sockets=[],received=[],opens=[],timers=new Map();
  let now=1700000000000,watchdog;
  t.mock.method(Date,'now',()=>now);
  class Source extends EventTarget{
    constructor(url){super();this.url=url;this.readyState=1;sockets.push(this);}
    close(){this.closed=true;}
    fire(type,data){this.dispatchEvent(Object.assign(new Event(type),{data}));}
  }
  const doc=Object.assign(new EventTarget(),{hidden:false});
  const env=Object.assign(new EventTarget(),{document:doc,navigator:{onLine:true},EventSource:Source,
    setTimeout(fn){timers.set(fn,fn);return fn;},clearTimeout(id){timers.delete(id);},
    setInterval(fn){watchdog=fn;return fn;},clearInterval(){watchdog=null;}});
  const control=watchEvents({event:v=>received.push(v),port:()=>{},connected:v=>opens.push(v),disconnected:()=>{}},env);
  const first=sockets[0];first.fire('open');
  now+=20000;first.fire('heartbeat');now+=21000;watchdog();
  assert.equal(sockets.length,1);
  now+=7000;watchdog();assert.equal(first.closed,true);assert.equal(timers.size,1);
  [...timers.keys()][0]();
  const next=sockets.at(-1);next.fire('open');
  first.fire('message','1');next.fire('message','2');
  assert.deepEqual(received,[2]);assert.equal(first.url,next.url);
  doc.hidden=true;doc.dispatchEvent(new Event('visibilitychange'));assert.ok(next.closed);
  doc.hidden=false;doc.dispatchEvent(new Event('visibilitychange'));sockets.at(-1).fire('open');
  env.navigator.onLine=false;env.dispatchEvent(new Event('offline'));assert.ok(sockets.at(-1).closed);
  env.navigator.onLine=true;env.dispatchEvent(new Event('online'));sockets.at(-1).fire('open');
  assert.deepEqual(opens,[false,true,true,true]);
  doc.dispatchEvent(new Event('freeze'));assert.equal(sockets.at(-1).closed,true);
  const before=sockets.length;
  doc.dispatchEvent(new Event('resume'));doc.dispatchEvent(new Event('visibilitychange'));
  env.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:true}));
  assert.equal(sockets.length,before+1);
  sockets.at(-1).fire('open');assert.deepEqual(opens,[false,true,true,true,true]);
  assert.equal(sockets.filter(s=>!s.closed).length,1);
  control.close();assert.equal(watchdog,null);assert.equal(timers.size,0);
});

test('原对话写入锁尚未释放时可以选择排队，不自动发起第二次写入',async()=>{
  const p=await writerPage();
  p.rows.a.turnId='previous';await p.context.openThread('a',false);
  p.write('继续上一个任务');await p.submit();
  assert.equal(p.get('waitWriter').hidden,false);
  p.api.confirm=()=>true;
  p.api.queue=()=>({ok:true,queued:{key:'key',state:'waiting',preview:'继续上一个任务'}});
  await p.get('waitWriter').onclick();
  assert.equal(p.calls.at(-1).body.turnId,'previous');
  assert.equal(p.get('queuedNote').hidden,false);assert.equal(p.sends().length,1);
});

test('已完成对话被电脑占用时展示原对话权限说明，确认后只提交一次原生队列',async()=>{
  for(const confirm of [false,true]){
    const p=await writerPage();
    p.rows.a.turnId='previous';await p.context.openThread('a',false);
    p.api.send=()=>({...p.failure,canHandoff:true});
    let shown=0;
    p.api.confirm=(title,detail)=>{shown++;assert.match(detail,/权限/);return confirm;};
    p.api.queue=()=>({ok:true,queued:{key:'key',state:'desktop',preview:'原对话接续'}});
    p.write('原对话接续');await p.submit();
    assert.equal(shown,1);assert.equal(p.sends().length,1);
    const queued=p.calls.filter(c=>c.path.endsWith('/queue'));
    assert.equal(queued.length,Number(confirm));
    if(confirm){
      assert.equal(queued[0].body.native,true);
      assert.equal(queued[0].body.turnId,'previous');
      assert.equal(p.get('writerRecovery').hidden,true);
      assert.match(p.get('queueState').textContent,/已交给 Codex/);
    }
    assert.equal(p.get('promptInput').value,confirm?'':'原对话接续');
  }
});

test('置顶快捷入口和原项目共用同一对话，默认折叠项目，搜索不改变展开状态',async()=>{
  const p=await writerPage();
  const data={threads:[
    {id:'b',title:'另一个任务',cwd:'D:/second',status:'running',updatedAt:25},
    {id:'a',title:'常用对话',cwd:'D:/demo',status:'idle',updatedAt:12,pinned:true},
    {id:'c',title:'最近对话',cwd:'D:/demo',status:'idle',updatedAt:20}
  ]};
  p.context.mergeList(data);
  const groups=()=>p.get('threadList').childNodes[0].childNodes;
  const items=g=>g.childNodes.at(-1);
  const head=g=>g.childNodes[0].childNodes[0];
  const ids=g=>items(g).childNodes.map(row=>row.childNodes[0].dataset.id).join(',');
  const [pins,first,second]=groups();
  assert.equal(groups().length,3);
  assert.equal(ids(pins),'a');assert.equal(ids(first),'');assert.equal(ids(second),'');
  assert.ok(items(first).hidden&&items(second).hidden);
  assert.equal(items(pins).hidden,false);
  head(second).onclick();assert.equal(ids(second),'b');head(second).onclick();assert.equal(ids(second),'');
  head(first).onclick();assert.equal(ids(first),'c,a');p.context.list();
  assert.equal(items(groups()[1]).hidden,false);
  p.get('searchInput').value='常用对话';p.context.list();
  assert.equal(groups().length,1);assert.equal(ids(groups()[0]),'a');
  p.get('searchInput').value='';p.context.list();
  assert.equal(items(groups()[1]).hidden,false);assert.equal(items(groups()[2]).hidden,true);
  p.context.handleEvent({id:'a',type:'flags',pinned:false});
  assert.equal(groups().length,2);assert.equal(ids(groups()[0]),'c,a');
});
test('桌面插话与排队独立，直接引导要确认，已排队后再引导不重复入队',async()=>{
  for(const direct of [true,false]){
    const p=await writerPage();
    p.event('status','pc-turn',{external:true,status:'running'});
    p.write('请调整方向');
    assert.equal(p.get('guideBtn').hidden,false);
    await p.get('guideBtn').onclick();assert.equal(p.calls.length,0);
    p.api.confirm=()=>true;
    p.api.queue=()=>({queued:{key:'owned',state:'desktop',preview:'请调整方向'}});
    p.api.guide=()=>({ok:true});
    if(direct)await p.get('guideBtn').onclick();
    else{
      await p.get('followBtn').onclick();
      assert.equal(p.get('guideQueued').hidden,false);
      await p.get('guideQueued').onclick();
    }
    const queue=p.calls.filter(c=>c.path.endsWith('/queue')),guide=p.calls.filter(c=>c.path.endsWith('/guide'));
    assert.equal(queue.length,1);assert.equal(guide.length,1);
    assert.equal(guide[0].body.key,'owned');assert.equal(guide[0].body.turnId,'pc-turn');
    assert.equal(p.get('promptInput').value,'');
  }
});

test('手机配对页使用内置的公开选项，扫码直接提交一次，关闭配对码时不自动申请',async()=>{
  for(const pairCode of [true,false]){
    const calls=[];
    const {get}=await loadPage('pair',async(path,opts)=>{
      calls.push([path,opts.body&&JSON.parse(opts.body)]);
      return {ok:true,json:async()=>({ok:true,pairCode,remember:true,paired:false})};
    },{flags:{pairCode:String(pairCode),remember:'true'},location:{hash:'#12345678',hostname:'100.65.0.2',reload(){}},history:{replaceState(){}}});
    assert.deepEqual(calls,pairCode?[['/pair',{code:'12345678'}]]:[['/pair/mode',undefined]]);
    assert.equal(get('code').hidden,!pairCode);
    if(!pairCode)assert.equal(get('submit').textContent,'申请连接');
  }
});

test('未变化的对话使用独立快照，切换对话和发送消息时不串用校验值',async()=>{
  const {context}=await writerPage();
  const sent=[];
  context.fetch=async(path,opts)=>{
    const tag=opts.headers?.['If-None-Match'];
    sent.push([path,tag]);
    if(tag)return {status:304,ok:false};
    return {ok:true,status:200,headers:{get:()=>path+'-version'},json:async()=>({turns:[{text:'original'}]})};
  };
  const a='/api/threads/a',b='/api/threads/b';
  (await context.api(a)).turns[0].text='edited';
  assert.equal((await context.api(a)).turns[0].text,'original');
  await context.api(b);
  await context.api(b+'/send',{text:'next'});
  await context.api(a);
  assert.deepEqual(sent,[[a,undefined],[a,a+'-version'],[b,undefined],[b+'/send',undefined],[a,undefined]]);
});

function browserStorage(){
  const data=new Map();
  return {
    get length(){return data.size;},key:i=>[...data.keys()][i],
    getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,String(value)),removeItem:key=>data.delete(key)
  };
}
const scope='1'.repeat(32);
test('从外部打开对话时同源复核已有配对，保留任务链接并跳过配对表单',async()=>{
  const events=[];
  await loadPage('pair',async(path,opts)=>{
    events.push([path,opts.cache,opts.method]);
    return {ok:true,json:async()=>({paired:true,pairCode:true,remember:true})};
  },{flags:{pairCode:'true',remember:'true'},location:{hash:'#thread/abc-12',reload:()=>events.push('reload')},
    history:{replaceState:(_,title,url)=>events.push(url)}});
  assert.deepEqual(events,[['/pair/mode','no-store',undefined],'/#thread/abc-12','reload']);
});

test('回收后按配对和对话恢复草稿、插件、阅读位置，同标签页快照须经电脑复核',async()=>{
  const storage={localStorage:browserStorage(),sessionStorage:browserStorage()};
  const first=await writerPage(storage);
  first.context.configureRecovery(scope);
  first.write('  第一条\n',[first.plugin]);first.get('promptInput').oninput();
  Object.assign(first.get('scrollArea'),{scrollTop:372,clientHeight:400,scrollHeight:2500});
  first.context.savePosition();
  first.context.fetch=async()=>({status:200,ok:true,headers:{get:()=>'W/"original"'},json:async()=>({id:'a',title:'recent',messages:[]})});
  await first.context.api('/api/threads/a');
  const cold=createRecovery({...storage,sessionStorage:browserStorage()});cold.use(scope);
  assert.equal(cold.view().top,372);assert.equal(cold.view().id,'a');
  assert.equal(cold.draft('a').text,'  第一条\n');assert.deepEqual(cold.draft('a').attachments,[first.plugin]);
  assert.equal(cold.draft('b'),undefined);assert.equal(cold.detail('/api/threads/a'),undefined);
  const reload=await writerPage(storage);reload.context.configureRecovery(scope);
  const requests=[];
  reload.context.fetch=async(path,opts)=>{
    requests.push([path,opts.headers['If-None-Match']]);
    return {status:304,ok:false};
  };
  assert.equal((await reload.context.api('/api/threads/a')).title,'recent');
  assert.deepEqual(requests,[['/api/threads/a','W/"original"']]);
  const changed=createRecovery(storage);changed.use('2'.repeat(32));
  assert.equal(changed.draft('a'),undefined);assert.equal(changed.view(),undefined);
  assert.equal(changed.detail('/api/threads/a'),undefined);
  first.write('来自已失效的旧标签页');first.get('promptInput').oninput();
  assert.equal(changed.draft('a'),undefined);
});

test('从点击发送到收到回执期间保留待核对草稿，明确成功后只清理本对话',async()=>{
  const storage={localStorage:browserStorage()},p=await writerPage(storage);
  p.context.configureRecovery(scope);
  const cache=createRecovery(storage);cache.use(scope);
  cache.saveDraft('b',{text:'保留另一条',attachments:[]});
  p.write('不要发送两次',[p.plugin]);p.get('promptInput').oninput();
  p.api.send=()=>{assert.equal(cache.draft('a').pending,true);throw Error('offline');};
  await p.submit();
  assert.equal(cache.draft('a').text,'不要发送两次');assert.equal(cache.draft('a').pending,true);
  assert.equal(p.sends().length,1);
  p.api.send=()=>({turnId:'new',status:'running'});await p.submit();
  assert.equal(cache.draft('a'),undefined);assert.equal(cache.draft('b').text,'保留另一条');
});

test('偶发 401 只复核并重试读取，不重放写入，网络错误不等于撤销配对',async()=>{
  const storage={localStorage:browserStorage()},p=await writerPage(storage);
  p.context.configureRecovery(scope);p.write('原稿');p.get('promptInput').oninput();
  const cache=createRecovery(storage);cache.use(scope);
  let paired=true,reads=0,writes=0;
  p.context.fetch=async(path,opts)=>{
    if(path==='/pair/mode'){
      if(paired===null)throw Error('offline');
      return {ok:true,json:async()=>({paired})};
    }
    if(opts.method==='POST')writes++;
    else if(++reads===2)return {status:200,ok:true,json:async()=>({id:'a'})};
    return {status:401,ok:false};
  };
  assert.equal((await p.context.api('/api/threads/a')).id,'a');assert.equal(reads,2);
  await assert.rejects(p.context.api('/api/threads/a/send',{text:'原稿'}),/避免重复提交/);
  assert.equal(writes,1);
  paired=null;
  await assert.rejects(p.context.api('/api/threads/a'),/暂时无法连接/);
  assert.equal(cache.draft('a').text,'原稿');
  paired=false;
  await assert.rejects(p.context.api('/api/threads/a'),err=>err.status===401);
  assert.equal(cache.draft('a'),undefined);assert.equal(p.get('promptInput').value,'原稿');
  assert.equal(p.get('sendBtn').disabled,true);
});

test('恢复记录受数量、保留时间和开关限制，禁用存储时退回页面内存',t=>{
  const localStorage=browserStorage(),sessionStorage=browserStorage();
  const cache=createRecovery({localStorage,sessionStorage});
  let now=Date.now();t.mock.method(Date,'now',()=>now);
  cache.use(scope);
  for(let i=0;i<14;i++){now++;cache.saveDraft(String(i),{text:'draft'+i,attachments:[]});}
  assert.equal(cache.draft('1'),undefined);assert.equal(cache.draft('2').text,'draft2');
  now+=7*86400000;assert.equal(cache.draft('13'),undefined);
  cache.use(scope);cache.saveDraft('a',{text:'keep',attachments:[]});
  localStorage.setItem('bedside.restore','no');cache.use(scope);
  assert.equal(cache.draft('a'),undefined);assert.equal(localStorage.length,1);
  let warnings=0;
  const blocked=createRecovery({get localStorage(){throw Error('denied');}},()=>warnings++);
  blocked.use(scope);blocked.saveDraft('a',{text:'in memory',attachments:[]});
  assert.equal(blocked.draft('a'),undefined);assert.equal(warnings,1);
});
