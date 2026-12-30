import assert from 'node:assert/strict';
import test from 'node:test';
import {once} from 'node:events';
import {copyFile,mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {pathToFileURL,fileURLToPath} from 'node:url';
import path from 'node:path';
import http from 'node:http';
import {Bridge} from '../bridge.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
async function isolated(t){
  const dir=path.join(root,'.scratch');
  await mkdir(dir,{recursive:true});
  const tmp=await mkdtemp(path.join(dir,'unit-'));
  t.after(async()=>{if(path.dirname(tmp)===dir)await rm(tmp,{recursive:true,force:true});});
  for(const f of ['network.mjs','access.mjs','tasks.mjs'])await copyFile(path.join(root,f),path.join(tmp,f));
  await mkdir(path.join(tmp,'.runtime'));
  await writeFile(path.join(tmp,'.runtime','settings.json'),JSON.stringify({pairCode:false}));
  return {tasks:await import(pathToFileURL(path.join(tmp,'tasks.mjs'))),network:await import(pathToFileURL(path.join(tmp,'network.mjs'))),access:await import(pathToFileURL(path.join(tmp,'access.mjs')))};
}
test('端口被占用时按配置改选，释放后恢复首选端口',async t=>{
  const {network}=await isolated(t);
  const hold=http.createServer();hold.listen(0,'127.0.0.1');await once(hold,'listening');
  const preferredPort=hold.address().port;
  const handler=(_,res)=>res.end('test');
  t.after(()=>hold.close());
  await assert.rejects(network.allocate(handler,{preferredPort,autoPort:false}),e=>e.statusCode===409);
  const other=await network.allocate(handler,{preferredPort,autoPort:true});
  t.after(()=>network.retire(other.servers));
  assert.notEqual(other.port,preferredPort);
  hold.close();await once(hold,'close');
  const chosen=await network.allocate(handler,{preferredPort,autoPort:true},other);
  t.after(()=>network.retire(chosen.servers));
  assert.equal(chosen.port,preferredPort);
});
test('关闭配对码后需电脑确认，拒绝与允许相互隔离',async t=>{
  const {access}=await isolated(t);
  const call=async(key,session)=>{
    const req={socket:{localAddress:'192.0.2.10',remoteAddress:'192.0.2.64'},headers:{origin:'http://192.0.2.10:47831',host:'192.0.2.10:47831','content-type':'application/json',cookie:session.cookie},async *[Symbol.asyncIterator](){yield '{}';}};
    const res={setHeader:(k,v)=>{if(k==='Set-Cookie')session.cookie=v.split(';')[0];}};
    return access.pairAction(req,res,key,()=>{});
  };
  const denied={},accepted={};
  await call('/pair/request',denied);await call('/pair/request',accepted);
  const list=access.requests();assert.equal(list.length,2);
  assert.equal((await call('/pair/check',accepted)).waiting,true);
  access.decide(list[0].id,false);
  await assert.rejects(call('/pair/check',denied),e=>e.statusCode===403);
  access.decide(list[1].id,true);
  assert.equal((await call('/pair/check',accepted)).ok,true);
  const req={socket:{localAddress:'192.0.2.10',remoteAddress:'192.0.2.64'},headers:accepted};
  assert.ok(access.authorized(req));
  await access.forget(()=>{});assert.equal(access.authorized(req),false);
});
test('停止只作用于请求时的轮次，处理工作进程就绪前的短暂延迟',async()=>{
  const b=new Bridge();b.active.set('thread','turn1');
  let attempts=0;
  b.rpc=async(op,args)=>{assert.equal(op,'turn/interrupt');assert.equal(args.turnId,'turn1');if(++attempts===1)throw Error('no active turn to interrupt');};
  await b.stop('thread');assert.equal(attempts,2);
  b.rpc=async()=>{b.active.set('thread','turn2');throw Error('no active turn to interrupt');};
  await assert.rejects(b.stop('thread'),e=>e.statusCode===409);
  assert.equal(b.active.get('thread'),'turn2');
});
test('自动已读只匹配同一轮次，不会清除手动未读，桌面完成状态也可识别',async t=>{
  const {tasks:{Tasks}}=await isolated(t);
  const b=new Bridge(),tasks=new Tasks(b,()=>{});
  const row={id:'a',turnId:'one',external:false,status:'running'};
  tasks.known.set(row.id,row);
  b.emit('event',{type:'done',id:row.id,status:'idle',turnId:row.turnId});
  const auto=turnId=>tasks.action('a','unread',{value:false,auto:true,turnId});
  assert.equal((await auto('old')).unread,true);
  assert.equal((await auto('one')).unread,false);
  await tasks.action('a','unread',{value:true});
  assert.equal((await auto('one')).unread,true);
  await tasks.action('a','unread',{value:false});
  tasks.observe({...row,external:true,turnId:'two'});
  b.read=async()=>({...row,status:'idle',turnId:'two'});
  assert.equal((await tasks.read('a')).autoUnread,true);
  assert.equal((await auto('two')).unread,false);
});
test('归档与回收站可分别筛选和恢复，插件标识必须来自当前目录',async t=>{
  const {tasks:{Tasks},network}=await isolated(t);
  const b=new Bridge(),tasks=new Tasks(b,()=>{});
  const docs=[{id:'a',cwd:network.root},{id:'b',cwd:network.root}];
  const archive=new Map();
  b.archive=async id=>archive.set(id,docs.find(row=>row.id===id));
  b.list=async()=>[...archive.values()];
  b.unarchive=async id=>{const doc=archive.get(id);archive.delete(id);return doc;};
  for(const row of docs)tasks.remember(row);
  await tasks.action('a','archive',{});await tasks.action('b','trash',{});
  const lists=await tasks.trash();
  assert.deepEqual(lists.archive.map(t=>t.id),['a']);assert.deepEqual(lists.threads.map(t=>t.id),['b']);
  for(const row of docs)assert.equal((await tasks.action(row.id,'restore',{})).trashed,false);
  b.catalog=async()=>new Map();
  await assert.rejects(tasks.action('a','send',{text:'test',tools:['a'.repeat(24)]}),e=>e.statusCode===409);
  await assert.rejects(tasks.action('a','send',{text:'test',tools:[{path:'other'}]}),e=>e.statusCode===400);
});
test('桌面置顶按分组顺序显示，打开详情或切换未读不丢失置顶',async t=>{
  const {tasks:{Tasks},network}=await isolated(t);
  const bridge=new Bridge(),events=[],tasks=new Tasks(bridge,e=>events.push(e));
  const section={id:'pins',name:'Pinned'};
  const rows=['one','two','three'].map((id,i)=>({id,cwd:network.root,name:id,section:i===2?null:section,sectionEnteredAt:40+i,updatedAt:10-i}));
  bridge.start=async()=>{};
  bridge.projects=async()=>[];
  bridge.rpc=async(method,params)=>{
    if(method==='thread/list'){
      if(params.sectionId){
        assert.equal(params.sectionId,'pins');
        assert.equal(params.sortKey,'section_position');
        assert.equal(params.sortDirection,'asc');
        return params.cursor?{data:[rows[0]]}:{data:[rows[1]],nextCursor:'second'};
      }
      return {data:rows};
    }
    if(method==='thread/read')return {thread:rows[0]};
    if(method==='thread/turns/list'||method==='thread/items/list')return {data:[]};
    assert.fail('列表和未读操作不应写入桌面分组');
  };
  const listed=await tasks.list();
  assert.deepEqual(listed.threads.filter(t=>t.pinned).sort((a,b)=>a.pinOrder-b.pinOrder).map(t=>t.id),['two','one']);
  const read=await tasks.read('one');
  assert.ok(read.pinned);assert.equal(read.pinOrder,1);
  await tasks.action('one','unread',{value:true});
  assert.equal(events.at(-1).pinned,true);
  assert.equal(events.at(-1).pinOrder,1);
  rows[0].section=null;
  tasks.invalidate();
  assert.equal((await tasks.list()).threads.find(t=>t.id==='one').pinned,false);
});

test('网页置顶和取消置顶通过分组接口同步，其他自定义分组不会被挪动',async t=>{
  const {tasks:{Tasks},network}=await isolated(t);
  const bridge=new Bridge(),tasks=new Tasks(bridge,()=>{}),writes=[];
  const pin={name:'Pinned',id:'pin'},other={name:'My notes',id:'notes'};
  const row={id:'a',name:'sample',cwd:network.root,section:null,updatedAt:10};
  bridge.start=async()=>{};bridge.projects=async()=>[];
  bridge.rpc=async(method,p)=>{
    if(method==='thread/read')return {thread:row};
    if(method==='threadSection/list')return {data:[other,pin]};
    if(method==='thread/list')return {data:p.sectionId&&p.limit===1?[{id:'first'}]:[row]};
    if(method==='thread/section/move'){writes.push(p);row.section=p.sectionId?pin:null;return {};}
    assert.fail(method);
  };
  await tasks.list();
  let result=await tasks.action('a','pin',{value:true});
  assert.ok(result.pinned&&result.desktopPinned);
  assert.deepEqual(writes[0],{threadId:'a',sectionId:'pin',beforeThreadId:'first'});
  assert.ok((await tasks.list()).threads[0].pinned);
  result=await tasks.action('a','pin',{value:false});
  assert.equal(result.pinned,false);assert.deepEqual(writes[1],{threadId:'a',sectionId:null});
  row.section=other;
  result=await tasks.action('a','pin',{value:true});
  assert.ok(result.pinned&&!result.desktopPinned);
  assert.ok((await tasks.list()).threads[0].pinned);
  result=await tasks.action('a','pin',{value:false});
  assert.equal(result.pinned,false);assert.equal(writes.length,2);assert.equal(row.section,other);
});

test('项目改名核对原名称和目录，只提交名称，回读成功后才通知页面',async t=>{
  const {tasks:{Tasks},network}=await isolated(t);
  const b=new Bridge(),events=[],tasks=new Tasks(b,e=>events.push(e));
  const cwd=network.root;
  const project={id:'test',name:'原项目',roots:[{path:cwd}]};
  tasks.projectDetails=[{id:project.id,name:project.name,roots:[cwd]}];
  const req={cwd,projectId:project.id,name:'  已改名  ',previousName:project.name};
  const calls=[];
  b.start=async()=>{};
  b.rpc=async(method,body)=>{
    calls.push(method);
    if(method==='project/update'){
      assert.deepEqual(body,{projectId:project.id,name:'已改名'});
      project.name=body.name;
    }
    return {project};
  };
  await assert.rejects(tasks.renameProject({...req,cwd:cwd+'-other'}),e=>e.statusCode===400);
  await assert.rejects(tasks.renameProject({...req,name:'  '}),e=>e.statusCode===400);
  assert.deepEqual(calls,[]);
  const result=await tasks.renameProject(req);
  assert.deepEqual(calls,['project/read','project/update','project/read']);
  assert.equal(result.name,'已改名');
  assert.deepEqual(events,[{type:'project',projectId:'test',name:'已改名'}]);
  assert.deepEqual(tasks.projectDetails[0].roots,[cwd]);
  await assert.rejects(tasks.renameProject(req),e=>e.statusCode===409);
  project.name='桌面已改名';
  await assert.rejects(tasks.renameProject({...req,name:'不能覆盖',previousName:'已改名'}),e=>e.statusCode===409);
  assert.equal(events.length,1);assert.equal(project.name,'桌面已改名');
});

test('首次核对项目检查旧对话和桌面进度，保留网页任务控制权并报告读取失败',async t=>{
  const {tasks:{Tasks},network}=await isolated(t);
  const cwd=network.root,b=new Bridge(),tasks=new Tasks(b,()=>{});
  const seen=[];
  b.projects=async()=>[{id:'p',name:'同步测试',roots:[cwd]}];
  b.list=async()=>['desktop','old','failed','active','draft'].map(id=>({id,cwd,projectId:'p',draft:id==='draft',status:'idle',updatedAt:1}));
  b.active.set('active','webTurn');
  b.rpc=async(method,params)=>{
    assert.equal(method,'thread/turns/list');assert.equal(params.itemsView,'notLoaded');
    seen.push(params.threadId);
    if(params.threadId==='failed')throw Error('unavailable');
    return {data:[{id:'last',status:params.threadId==='desktop'?'inProgress':'completed',startedAt:1}]};
  };
  await tasks.list();
  const req={cwd,projectId:'p'};
  const [a,again]=await Promise.all([tasks.checkProject(req),tasks.checkProject(req)]);
  assert.deepEqual(a,again);
  assert.equal(a.running,2);assert.equal(a.total,4);assert.equal(a.failed,1);
  assert.deepEqual(seen.sort(),['desktop','failed','old']);
  assert.equal(tasks.known.get('desktop').external,true);
  assert.equal(tasks.known.get('active').stoppable,true);
  await assert.rejects(tasks.checkProject({...req,projectId:'unknown'}),e=>e.statusCode===409);
});

test('CLI 自动发现 npm 安装，支持带空格的目录和包装脚本，不执行命令参数',async t=>{
  const {detectCodex,cleanPath}=await import('../codex-path.mjs');
  const {network}=await isolated(t);
  const dir=path.join(network.root,'发行 目录','npm');
  const pkg=path.join(dir,'node_modules','@openai','codex');
  await mkdir(path.join(pkg,'bin'),{recursive:true});
  await writeFile(path.join(pkg,'package.json'),JSON.stringify({name:'@openai/codex'}));
  const js=path.join(pkg,'bin','codex.js'),wrapper=path.join(dir,'codex.cmd');
  await writeFile(js,"if(process.argv[2]==='--version')console.log('codex-cli 1.2.3');");
  await writeFile(wrapper,'not executable');
  const detected=await detectCodex('',{PATH:dir,USERPROFILE:network.root});
  assert.equal(detected.version,'1.2.3');assert.equal(detected.file,js);
  for(const item of [dir,pkg,wrapper,js])assert.equal((await detectCodex('"'+item+'"')).file,js);
  assert.throws(()=>cleanPath('codex --arg'),e=>e.statusCode===400);
  assert.throws(()=>cleanPath('relative/path/codex.exe'),e=>e.statusCode===400);
  await assert.rejects(detectCodex(path.join(dir,'absent','codex.exe')),e=>e.statusCode===400);
  await writeFile(js,"console.log('not the CLI');");
  await assert.rejects(detectCodex(js),e=>e.statusCode===400);
});

test('旧对话短暂占用只重试恢复，不重放用户消息，结束时解除订阅',async()=>{
  const b=new Bridge(),calls=[];
  b.start=async()=>{};
  b.rpc=async(op,p)=>{
    calls.push(op);
    assert.equal(p.threadId,'old');
    if(op==='thread/turns/list')return {data:[{id:'done',status:'completed'}]};
    if(op==='thread/resume'){
      if(calls.length===2)throw Error('thread old already has an active writer');
      return {thread:{id:'old',status:{type:'idle'}}};
    }
    if(op==='turn/start')return {turn:{status:'inProgress',id:'new'}};
    if(op==='thread/unsubscribe')return {status:'unsubscribed'};
    assert.fail(op);
  };
  assert.equal((await b.send('old','test')).turnId,'new');
  b.notify('turn/completed',{threadId:'old',turn:{id:'new',status:'completed'}});
  await b.releasing.get('old');
  assert.deepEqual(calls,['thread/turns/list','thread/resume','thread/resume','turn/start','thread/unsubscribe']);
  assert.equal(b.loaded.has('old'),false);
  assert.equal(b.active.size,0);
});
test('旧对话持续占用返回可恢复的冲突，超时和写入冲突均不重复发起任务',async()=>{
  for(const [target,reason] of [['thread/resume','thread abc already has an active writer'],['turn/start','thread already has an active or pending turn'],['turn/start','请求超时']]){
    const b=new Bridge(),calls=[];
    b.start=async()=>{};
    b.rpc=async op=>{
      calls.push(op);
      if(op===target)throw Error(reason);
      return op==='thread/turns/list'?{data:[]}:{};
    };
    await assert.rejects(b.send('abc','demo'),e=>reason==='请求超时'?e.message===reason:e.statusCode===409&&e.code==='THREAD_WRITER_BUSY');
    assert.equal(calls.filter(c=>c==='turn/start').length,target==='turn/start'?1:0);
    assert.equal(b.started.size+b.starting.size+b.earlyCompletions.size+b.active.size,0);
    assert.ok(!calls.includes('thread/fork')&&!calls.includes('turn/interrupt'));
  }
});
test('旧中断可再次请求写入，明确运行中和近期未结束的桌面任务仍受保护',async()=>{
  for(const [status,age,allowed] of [['inProgress',900,false],['interrupted',15,false],['interrupted',900,true]]){
    const b=new Bridge(),time=Math.floor(Date.now()/1000)-age;
    b.start=async()=>{};
    b.rpc=async op=>{
      if(op==='thread/turns/list')return {data:[{id:'old',status,startedAt:time,completedAt:null}]};
      if(op==='thread/read')return {thread:{status:{type:'notLoaded'},updatedAt:time}};
      assert.ok(allowed);
      if(op==='thread/resume')return {thread:{status:{type:'idle'}}};
      if(op==='turn/start')return {turn:{status:'inProgress',id:'fresh'}};
      assert.fail(op);
    };
    if(allowed)assert.equal((await b.send('t','new')).turnId,'fresh');
    else await assert.rejects(b.send('t','new'),e=>e.code==='THREAD_WRITER_BUSY');
  }
});
test('异步写入拒绝通知界面恢复草稿，已终止的轮次不再显示为运行中',async()=>{
  const b=new Bridge(),events=[];
  b.on('event',event=>events.push(event));
  b.active.set('t','one');
  b.notify('turn/completed',{threadId:'t',turn:{id:'one',status:'failed',error:{message:'thread t already has an active writer'}}});
  assert.equal(events[0].code,'THREAD_WRITER_BUSY');
  assert.equal(events.at(-1).type,'done');
  assert.equal(b.state('t').status,'error');
});
