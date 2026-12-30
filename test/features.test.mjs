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
  b.desktopQueue=async()=>[];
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
    if(['thread/turns/list','thread/items/list','thread/queue/list'].includes(method))return {data:[]};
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

test('电脑网页与手机共享任务时，只向仍在运行的指定轮次追加文字',async()=>{
  const b=new Bridge(),calls=[];
  b.active.set('chat','live');
  b.rpc=async(method,params)=>{calls.push({method,params});return {turnId:'live'};};
  await assert.rejects(b.steer('chat','stale','no'),e=>e.statusCode===409);
  await assert.rejects(b.steer('native','live','no'),e=>e.statusCode===409);
  await b.steer('chat','live','more');
  assert.deepEqual(calls,[{method:'turn/steer',params:{threadId:'chat',expectedTurnId:'live',input:[{type:'text',text:'more',text_elements:[]}]}}]);
});

async function followupFixture(t){
  const {tasks:{Tasks}}=await isolated(t);
  const bridge=new Bridge(),events=[];
  const tasks=new Tasks(bridge,e=>events.push(e));
  const last={id:'desktop',status:'interrupted',startedAt:Math.floor(Date.now()/1000),completedAt:null};
  bridge.latestTurn=async()=>({...last});
  tasks.known.set('a',{id:'a',status:'running',external:true,turnId:last.id});
  const session={scope:'lan',permitted:()=>true};
  const data={turnId:'desktop',text:'follow-up'};
  const result=await tasks.action('a','queue',data,session);
  const item=tasks.queued.get('a');
  assert.equal(result.queued.key,item.key);
  tasks.scheduleQueue=()=>{};
  clearTimeout(item.timer);
  return {bridge,tasks,item,last,events,session,data,run:()=>tasks.runQueue('a',item)};
}
test('桌面端等待完成与释放占用，浏览器离线时仍只提交一次，不能跨轮次',async t=>{
  const f=await followupFixture(t);
  let probes=0,sends=0;
  f.bridge.send=async(id,text,m,e,tools,guard)=>{
    assert.equal(text,'follow-up');assert.equal(guard.turnId,'desktop');
    if(++probes===1)throw Object.assign(Error('busy'),{waitingForWriter:true});
    assert.ok(guard.canStart());guard.onStart();sends++;
    return {turnId:'second'};
  };
  await assert.rejects(f.tasks.action('a','queue',f.data,f.session),e=>e.statusCode===409);
  await f.run();assert.equal(probes,0);
  f.last.status='completed';
  await f.run();assert.equal(f.item.state,'writer');
  await Promise.all([f.run(),f.run()]);await f.run();
  assert.equal(sends,1);assert.equal(f.tasks.queued.size,0);assert.equal(f.tasks.busy.size,0);
  assert.equal(f.events.at(-1).queued,null);
});
test('撤回、配对撤销、超时、任务中断或被替换均阻止排队发送',async t=>{
  for(const condition of ['cancel','forget','expired','failed','interrupted','different']){
    const f=await followupFixture(t);
    f.bridge.send=async()=>assert.fail('follow-up should not be sent');
    f.last.status='completed';
    if(condition==='cancel'){
      await assert.rejects(f.tasks.action('a','unqueue',{key:'stale'}));
      const draft=await f.tasks.action('a','unqueue',{key:f.item.key});
      assert.equal(draft.text,f.data.text);
    }else if(condition==='forget')f.tasks.revokeQueue('lan');
    else if(condition==='expired')f.item.expires=1;
    else if(condition==='different')f.last.id='new';
    else{f.last.status=condition;f.last.completedAt=100;}
    await f.run();
    assert.ok(!f.tasks.queued.size||f.item.state==='held');
    assert.ok(!f.events.some(e=>e.queued?.state==='sending'));
  }
});
test('获取写入权限期间可撤回，已提交但结果未知的消息不自动重试',async t=>{
  const f=await followupFixture(t);
  f.last.status='completed';
  let starts=0;
  f.bridge.start=async()=>{};
  f.bridge.rpc=async op=>{
    if(op==='thread/turns/list')return {data:[f.last]};
    if(op==='thread/resume'){
      await f.tasks.action('a','unqueue',{key:f.item.key});
      return {thread:{status:{type:'idle'}}};
    }
    if(op==='turn/start')starts++;
    return {};
  };
  await f.run();assert.equal(starts,0);
  const g=await followupFixture(t);
  g.last.status='completed';
  g.bridge.send=async(id,text,model,effort,tools,guard)=>{guard.onStart();starts++;throw Error('timeout');};
  await g.run();await g.run();
  assert.equal(starts,1);assert.equal(g.item.state,'held');
  assert.match(g.item.reason,/核对/);
});

test('唤醒时补回当前回复，历史已包含的前缀不会显示两遍，完成后清理内存',async()=>{
  const b=new Bridge();b.start=async()=>{};
  b.active.set('chat','t');
  const thread={id:'chat',status:{type:'active'},updatedAt:1,cwd:'D:/example'};
  const turn={id:'t',status:'inProgress',items:[]};
  b.rpc=async op=>{
    if(op==='thread/read')return {thread};
    if(op==='thread/turns/list')return {data:[{...turn}]};
    if(op==='thread/items/list')return {data:[{turnId:'t',item:{type:'agentMessage',id:'message',text:'前半'}}]};
    assert.fail(op);
  };
  for(const delta of ['前半','后半'])b.notify('item/agentMessage/delta',{threadId:'chat',turnId:'t',itemId:'message',delta});
  const result=await b.read('chat');
  assert.equal(result.messages.length,1);assert.equal(result.messages[0].text,'前半后半');
  assert.equal(result.messages[0].streaming,true);
  b.finish('chat',{id:'t',status:'completed'});assert.equal(b.replies.size,0);
});

async function desktopFixture(t){
  const {tasks:{Tasks}}=await isolated(t);
  const bridge=new Bridge(),events=[],calls=[],pending=[];
  bridge.start=async()=>{};
  const last={id:'pc-turn',status:'inProgress'};
  const doc={id:'t',turnId:last.id,external:true,status:'running'};
  bridge.read=async()=>({...doc});
  bridge.latestTurn=async()=>({...last});
  bridge.rpc=async(method,b)=>{
    assert.equal(b.threadId,'t');
    calls.push(method);
    if(method==='thread/queue/list')return {data:pending.slice(),nextCursor:null};
    if(method==='thread/queue/add'){
      const queuedSubmission={...b,id:'own'};
      pending.push(queuedSubmission);
      return {queuedSubmission};
    }
    if(method==='thread/queue/delete'){
      const i=pending.findIndex(q=>q.id===b.queuedSubmissionId);
      if(i>=0)pending.splice(i,1);
      return {deleted:i>=0};
    }
    assert.fail('Unexpected RPC '+method);
  };
  const tasks=new Tasks(bridge,e=>events.push(e));
  tasks.scheduleQueue=()=>{};
  tasks.known.set('t',doc);
  const session={scope:'lan',permitted:()=>true};
  const data={native:true,turnId:last.id,text:'桌面接续'};
  const queue=()=>tasks.action('t','queue',data,session);
  return {bridge,tasks,events,calls,pending,last,doc,session,data,queue};
}
test('手机向仍在运行的电脑对话提交一次，刷新恢复队列，撤回只影响本条',async t=>{
  const f=await desktopFixture(t);
  f.pending.push({id:'unrelated',clientUserMessageId:'other',input:[{type:'text',text:'other'}]});
  const {queued}=await f.queue();
  assert.equal(queued.state,'desktop');
  assert.equal(f.pending[1].input[0].text,f.data.text);
  f.tasks.revokeQueue('lan');
  await assert.rejects(f.queue());
  f.tasks.queued.clear();
  await assert.rejects(f.queue());
  assert.equal((await f.tasks.read('t')).queued.key,queued.key);
  const b={key:queued.key};
  await assert.rejects(f.tasks.action('t','unqueue',b,{permitted:()=>false}));
  const draft=await f.tasks.action('t','unqueue',b,f.session);
  assert.equal(draft.text,f.data.text);
  assert.deepEqual(f.pending.map(q=>q.id),['unrelated']);
  assert.equal(f.calls.filter(m=>m==='thread/queue/add').length,1);
});
test('已完成的对话须先确认写入占用和轮次，桌面取走后不能假报撤回',async t=>{
  const f=await desktopFixture(t);
  f.last.status='completed';f.doc.external=false;f.doc.status='idle';
  await assert.rejects(f.queue());
  f.bridge.send=async()=>{throw Object.assign(Error('occupied'),{code:'THREAD_WRITER_BUSY',waitingForWriter:true});};
  await assert.rejects(f.tasks.action('t','send',{text:'test'},f.session),/occupied/);
  f.last.id='new-turn';await assert.rejects(f.queue());
  f.last.id=f.data.turnId;
  const {queued}=await f.queue();
  f.pending.length=0;
  await assert.rejects(f.tasks.action('t','unqueue',{key:queued.key},f.session),/未能撤回/);
  assert.equal(f.tasks.queueInfo('t'),null);
});
test('桌面回执丢失时只按原标识核对，不重复发送，不把断线当作接收',async t=>{
  const f=await desktopFixture(t);
  const rpc=f.bridge.rpc;
  let offline=false;
  f.bridge.rpc=async(method,b)=>{
    if(offline)throw Error('offline');
    const out=await rpc(method,b);
    if(method==='thread/queue/add')throw Error('timeout');
    return out;
  };
  const {queued}=await f.queue();
  const item=f.tasks.queued.get('t');
  offline=true;await f.tasks.runQueue('t',item);
  assert.equal(f.tasks.queueInfo('t').key,queued.key);
  offline=false;f.pending.length=0;await f.tasks.runQueue('t',item);
  assert.equal(f.tasks.queueInfo('t'),null);
  assert.equal(f.calls.filter(m=>m==='thread/queue/add').length,1);
  assert.equal(f.events.at(-1).queued,null);
});
test('桌面接续拒绝过期授权、插件、网页自己的活动轮次和未知结果重投',async t=>{
  const f=await desktopFixture(t);
  f.data.tools=['fake'];await assert.rejects(f.queue());delete f.data.tools;
  f.bridge.active.set('t','pc-turn');await assert.rejects(f.queue());f.bridge.active.clear();
  f.session.permitted=()=>false;await assert.rejects(f.queue());
  let n=0;f.session.permitted=()=>++n===1;await assert.rejects(f.queue());
  f.session.permitted=()=>true;
  f.last.status='completed';f.doc.external=false;
  f.bridge.send=async()=>{throw Object.assign(Error('busy'),{code:'THREAD_WRITER_BUSY',waitingForWriter:false});};
  await assert.rejects(f.tasks.action('t','send',{text:'test'},f.session));
  await assert.rejects(f.queue());
  assert.ok(!f.calls.includes('thread/queue/add'));
});

async function guideFixture(t){
  const f=await desktopFixture(t);
  f.doc.title='测试任务';
  f.tasks.threads=[f.doc];
  const {queued}=await f.queue();
  const item=f.tasks.queued.get('t');
  const guide=()=>f.tasks.action('t','guide',{key:queued.key,turnId:'pc-turn'},f.session);
  return {...f,guide,item};
}
test('引导只对当前轮次和手机队列标识生效，收到当前轮的用户消息后才确认',async t=>{
  const f=await guideFixture(t);
  f.bridge.guideDesktop=async(req,valid)=>{
    assert.deepEqual(req,{id:'t',title:f.doc.title,text:f.data.text});
    assert.equal(await valid(),true);
    await assert.rejects(f.tasks.action('t','unqueue',{key:f.item.key},f.session));
    return 'invoked';
  };
  assert.equal((await f.guide()).queued.state,'guiding');
  f.pending.length=0;
  f.bridge.guidedTurn=async()=>null;
  await f.tasks.runQueue('t',f.item);
  assert.equal(f.tasks.queueInfo('t').state,'guiding');
  assert.equal(f.events.some(e=>e.type==='guideResult'),false);
  f.bridge.guidedTurn=async(id,key)=>{assert.equal(key,f.item.key);return 'pc-turn';};
  await f.tasks.runQueue('t',f.item);
  assert.equal(f.events.find(e=>e.type==='guideResult').matched,true);
  assert.equal(f.tasks.queueInfo('t'),null);
  assert.equal(f.calls.filter(m=>m==='thread/queue/add').length,1);
});
test('引导前复查授权、桌面轮次及消息，状态变化时不点击、不重发',async t=>{
  for(const change of ['revoke','newTurn','edit','extra','own','gone']){
    const f=await guideFixture(t);
    f.bridge.guideDesktop=async(req,valid)=>{
      if(change==='revoke')f.session.permitted=()=>false;
      if(change==='newTurn')f.last.id='other';
      if(change==='edit')f.pending[0].input[0].text='已修改';
      if(change==='extra')f.pending.push({id:'other'});
      if(change==='own')f.bridge.active.set('t','another');
      if(change==='gone')f.pending.length=0;
      assert.equal(await valid(),false);
      return 'changed';
    };
    await assert.rejects(f.guide(),/未点击引导/);
    assert.equal(f.tasks.busy.size,0);
    assert.equal(f.item.state,'desktop');
    assert.equal(f.calls.filter(m=>m==='thread/queue/add').length,1);
    assert.equal(f.calls.includes('thread/queue/delete'),false);
  }
});
test('无法识别窗口时保留排队消息，进入下一轮不能记作引导成功',async t=>{
  const f=await guideFixture(t);
  f.tasks.threads.push({id:'other',title:f.doc.title});
  f.bridge.guideDesktop=async()=>assert.fail('ambiguous title');
  await assert.rejects(f.guide(),/唯一识别/);
  f.tasks.threads.pop();
  f.bridge.guideDesktop=async()=>'unmatched';
  await assert.rejects(f.guide(),/未找到匹配/);
  assert.equal(f.item.state,'desktop');
  f.bridge.guideDesktop=async()=>'invoked';
  await f.guide();
  f.pending.length=0;
  f.bridge.guidedTurn=async()=>'new-turn';
  await f.tasks.runQueue('t',f.item);
  assert.equal(f.events.find(e=>e.type==='guideResult').matched,false);
  assert.equal(f.calls.filter(m=>m==='thread/queue/add').length,1);
});
