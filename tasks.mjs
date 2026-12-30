import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {stat} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';
import {root,fail,load,save} from './network.mjs';

const dirKey=v=>path.win32.normalize(v).replace(/[\\/]+$/,'').toLowerCase();
const meta=new Map(Object.entries(await load('tasks.json',{})));
function mark(id,patch){
  const flags={...meta.get(id),...patch};
  meta.set(id,flags);
  return save('tasks.json',Object.fromEntries(meta));
}
function decorate(t){
  const flags=meta.get(t.id)||{};
  const paused=!!flags.paused&&(!t.turnId||!flags.pausedTurn||t.turnId===flags.pausedTurn)&&t.status!=='running';
  return {...t,pinned:!!(t.desktopPinned||flags.pinned),unread:!!flags.unread,autoUnread:!!flags.autoUnread,paused,
    pinnedAt:t.desktopPinned?t.pinnedAt||0:flags.pinnedAt||0,trashed:!!flags.trashed};
}
export class Tasks {
  known=new Map();
  archived=new Map();
  busy=new Set();
  queued=new Map();
  writerConflicts=new Map();
  guiding=false;
  trashDrafts=new Map();
  projects=[root];
  projectDetails=[];
  threads=[];
  models=[];
  last=0;
  revision=0;
  constructor(bridge,broadcast){
    this.bridge=bridge;
    this.broadcast=broadcast;
    bridge.on('event',ev=>{
      if(!ev.id||!this.known.has(ev.id))return;
      if(ev.type==='done'||ev.type==='status'||ev.type==='error')this.invalidate();
      if(ev.type==='done'&&ev.status!=='interrupted'){
        mark(ev.id,{paused:false,unread:true,autoUnread:true,completedTurn:ev.turnId}).catch(()=>{});
      }
      const flags=meta.get(ev.id);
      broadcast({...ev,paused:!!flags?.paused&&ev.status==='interrupted',
        ...(ev.type==='done'?{unread:!!flags?.unread,autoUnread:!!flags?.autoUnread}:{})});
    });
  }
  invalidate(){this.last=0;this.revision++;}
  async refresh(){
    if(this.refreshing)return this.refreshing;
    if(Date.now()-this.last<1000)return;
    const rev=this.revision;
    this.refreshing=(async()=>{
      const [list,details]=await Promise.all([this.bridge.list(),this.bridge.projects().catch(()=>[])]);
      const paths=new Map();
      for(const dir of [...details.flatMap(p=>p.roots),root,...list.map(t=>t.cwd)]){
        if(typeof dir==='string'&&/^[a-z]:[\\/].+/i.test(dir)&&!paths.has(dirKey(dir)))paths.set(dirKey(dir),dir);
      }
      const dirs=(await Promise.all([...paths.values()].map(async dir=>{
        try{return (await stat(dir)).isDirectory()?dir:null;}catch{return null;}
      }))).filter(Boolean);
      this.projects=dirs;
      this.projectDetails=details.map(p=>({...p,roots:p.roots.filter(r=>dirs.some(d=>dirKey(d)===dirKey(r)))})).filter(p=>p.roots.length);
      if(rev===this.revision){
        for(const t of list){
          if(!this.archived.has(t.id))this.observe(t);
        }
        this.threads=list.filter(t=>!this.trashDrafts.has(t.id)&&!this.archived.has(t.id));
        this.last=Date.now();
      }
    })().finally(()=>{this.refreshing=null;});
    return this.refreshing;
  }
  async list(bootstrap=false){
    const rev=this.revision;
    await Promise.all([this.refresh(),bootstrap?this.bridge.models().then(m=>{this.models=m;}):null]);
    if(this.revision!==rev)await this.refresh();
    return {threads:this.threads.map(t=>({...decorate(t),queued:this.queueInfo(t.id)})),projects:this.projects,projectDetails:this.projectDetails,cwd:root,...(bootstrap?{models:this.models}:{})};
  }
  async trash(){
    const items=await this.bridge.list({archived:true});
    this.archived=new Map([...this.trashDrafts,...items.map(t=>[t.id,t])]);
    const all=[...this.archived.values()].map(t=>decorate({...t,archived:true}));
    return {threads:all.filter(t=>t.trashed),archive:all.filter(t=>!t.trashed)};
  }
  projectChecks=new Map();
  projectFor(b){
    const cwd=typeof b.cwd==='string'&&this.projects.find(p=>dirKey(p)===dirKey(b.cwd));
    if(!cwd)throw fail(400,'请从当前工作区列表选择项目。');
    const project=this.projectDetails.find(p=>p.id===b.projectId&&p.roots.some(r=>dirKey(r)===dirKey(cwd)));
    if(b.projectId&&!project)throw fail(409,'工作区已改变，请刷新后重新选择。');
    return {cwd,project};
  }
  async renameProject(b){
    const {cwd,project}=this.projectFor(b);
    if(!project)throw fail(400,'请在 Codex 工作区内选择要改名的项目。');
    const name=typeof b.name==='string'?b.name.trim():'';
    if(!name||name.length>80||/[\x00-\x1f\x7f]/.test(name))throw fail(400,'请填写 1 至 80 个字符的项目名。');
    if(project.name!==b.previousName)throw fail(409,'项目名已变化，请刷新后重试。');
    const key='project:'+project.id;
    if(this.busy.has(key))throw fail(409,'该项目正在改名，请稍候。');
    this.busy.add(key);
    try{
      const saved=await this.bridge.renameProject(project.id,cwd,project.name,name);
      for(const item of this.projectDetails)if(item.id===project.id)item.name=saved;
      this.invalidate();
      const event={type:'project',projectId:project.id,name:saved};
      this.broadcast(event);
      return {ok:true,...event};
    }finally{this.busy.delete(key);}
  }
  async checkProject(b){
    const {cwd,project}=this.projectFor(b);
    const key=project?.id||dirKey(cwd);
    if(this.projectChecks.has(key))return this.projectChecks.get(key);
    const job=(async()=>{
      if(this.refreshing)await this.refreshing;
      await this.bridge.projects(true);
      this.invalidate();
      await this.refresh();
      const current=this.projectFor(b);
      const roots=new Set((current.project?.roots||[cwd]).map(dirKey));
      const within=t=>(project&&t.projectId===project.id)||(t.cwd&&roots.has(dirKey(t.cwd)));
      const rows=this.threads.filter(t=>!t.draft&&within(t));
      const failed=await this.bridge.checkProgress(rows);
      let running=0;
      for(const t of this.threads.filter(within)){
        if(!t.draft){
          const next={...t,...this.bridge.state(t.id,t)};
          this.observe(next);
          Object.assign(t,next);
        }
        if(t.status==='running')running++;
      }
      return {total:rows.length,failed,running,checkedAt:Date.now(),projectId:project?.id,name:current.project?.name};
    })().finally(()=>this.projectChecks.delete(key));
    this.projectChecks.set(key,job);
    return job;
  }
  async tools(dir){
    const cwd=this.projects.find(p=>dirKey(p)===dirKey(dir||''));
    if(!cwd)throw fail(400,'该目录不在现有工作区列表中。');
    const catalog=await this.bridge.catalog(cwd);
    return {tools:[...catalog.values()].map(t=>t.entry)};
  }
  selection(b){
    if(b.model&&!this.models.some(m=>m.id===b.model))throw fail(400,'请选择列表里的可用模型。');
    const selected=this.models.find(m=>b.model?m.id===b.model:m.default);
    const efforts=selected?.efforts?.length?selected.efforts:['none','minimal','low','medium','high','xhigh','max','ultra'];
    if(b.effort&&!efforts.includes(b.effort))throw fail(400,'不支持的推理强度。');
    return [b.model||undefined,b.effort||undefined];
  }
  remember(doc){
    this.known.set(doc.id,doc);this.archived.delete(doc.id);
    this.threads=[doc,...this.threads.filter(t=>t.id!==doc.id)];
    this.invalidate();
    return decorate(doc);
  }
  async create(b){
    const cwd=typeof b.cwd==='string'&&this.projects.find(v=>dirKey(v)===dirKey(b.cwd));
    if(!cwd||!(await stat(cwd).catch(()=>null))?.isDirectory())throw fail(400,'该工作区已不可用，请刷新列表。');
    const [model]=this.selection(b);
    if(b.projectId&&!this.projectDetails.some(p=>p.id===b.projectId&&p.roots.some(r=>dirKey(r)===dirKey(cwd))))
      throw fail(409,'工作区列表已变化，请刷新后重新选择。');
    return this.remember(await this.bridge.create(cwd,model,b.projectId));
  }
  observe(doc){
    const before=this.known.get(doc.id),flags=meta.get(doc.id);
    if(before?.external&&before.status==='running'&&['idle','error'].includes(doc.status)&&doc.turnId&&doc.turnId===before.turnId&&flags?.completedTurn!==doc.turnId){
      mark(doc.id,{unread:true,autoUnread:!(flags?.unread&&!flags?.autoUnread),completedTurn:doc.turnId}).catch(()=>{});
    }
    this.known.set(doc.id,doc);
  }
  async read(id){
    if(this.archived.has(id))throw fail(409,'请先从归档或回收站恢复此会话。');
    if(!this.known.has(id))throw fail(404,'请刷新会话列表。');
    const doc=await this.bridge.read(id);
    this.observe(doc);
    // A native submission belongs to Codex and can outlive this web service.
    if(!doc.draft&&!this.queued.has(id)&&!this.busy.has(id)&&this.bridge.desktopQueue){
      const list=await this.bridge.desktopQueue(id).catch(()=>[]);
      if(!this.queued.has(id)&&!this.busy.has(id))this.recoverDesktop(id,list);
    }
    return {...decorate(doc),queued:this.queueInfo(id)};
  }
  recoverDesktop(id,list){
    const entry=list.find(q=>/^c0debedd-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(q.clientUserMessageId)
      &&q.id&&q.input?.length===1&&q.input[0].type==='text'&&typeof q.input[0].text==='string');
    if(!entry)return false;
    this.trackDesktop(id,entry,entry.input[0].text);
    return true;
  }
  trackDesktop(id,entry,text,turnId){
    const item={key:entry.clientUserMessageId,nativeId:entry.id,text,turnId,state:'desktop',since:Date.now()};
    this.queued.set(id,item);this.queueChanged(id);this.scheduleQueue(id,item,1200);
  }
  async guide(id,item,b,session){
    if(!item?.nativeId||item.state!=='desktop'||item.key!==b.key||!b.turnId||
      (item.turnId&&item.turnId!==b.turnId)||!session.permitted?.())throw fail(409,'消息或轮次已变化，请先核对原对话。');
    if(this.guiding)throw fail(409,'电脑正在引导另一条消息，请稍候。');
    const title=this.known.get(id)?.title;
    const valid=async()=>{
      if(!session.permitted()||this.queued.get(id)!==item||this.bridge.active.has(id))return false;
      const [last,list]=await Promise.all([this.bridge.latestTurn(id),this.bridge.desktopQueue(id)]);
      const entry=list[0];
      return session.permitted()&&this.queued.get(id)===item&&!this.bridge.active.has(id)&&
        last?.id===b.turnId&&(last.status==='inProgress'||(last.status==='interrupted'&&last.completedAt==null&&last.durationMs==null))&&
        list.length===1&&entry.id===item.nativeId&&entry.clientUserMessageId===item.key&&
        entry.input?.length===1&&entry.input[0].type==='text'&&entry.input[0].text===item.text;
    };
    if(!title||title==='新对话'||this.threads.some(t=>t.id!==id&&t.title===title))
      throw fail(409,'无法唯一识别电脑窗口，请为对话设置不同的标题。排队状态未更改。');
    this.guiding=true;
    try{
      if(!await valid())throw fail(409,'请核对当前轮次。电脑端队列中只能有这一条待引导的消息。');
      item.state='locating';item.reason='正在定位电脑端的引导按钮';this.queueChanged(id);
      const result=await this.bridge.guideDesktop({id,title,text:item.text},valid);
      if(this.queued.get(id)!==item)throw fail(409,'消息已离开队列，请核对原对话。');
      if(result==='invoked'||result==='unknown'){
        item.state='guiding';item.turnId=b.turnId;item.requested=Date.now();
        item.reason='正在核对本轮是否收到引导';this.queueChanged(id);
        return {ok:true,queued:this.queueInfo(id)};
      }
      throw fail(409,result==='changed'?'电脑端轮次或消息已变化，未点击引导。':'未找到匹配的引导按钮。请打开电脑端原对话，再核对排队状态。');
    }finally{
      this.guiding=false;
      if(this.queued.get(id)===item){
        if(item.state==='locating'){
          item.state='desktop';item.reason='未确认引导 · 请核对排队状态';this.queueChanged(id);
        }
        this.scheduleQueue(id,item,300);
      }
    }
  }
  async watchDesktop(id,item){
    item.checking=true;
    try{
      const list=await this.bridge.desktopQueue(id);
      if(this.queued.get(id)!==item||item.state==='locating')return;
      const pending=list.some(q=>q.id===item.nativeId&&q.clientUserMessageId===item.key);
      if(item.state==='guiding'){
        const delivered=await this.bridge.guidedTurn(id,item.key);
        if(this.queued.get(id)!==item)return;
        if(!delivered&&Date.now()-item.requested<(pending?12000:120000))return;
        if(!delivered&&pending){
          item.state='desktop';item.reason='尚未引导 · 消息仍在排队';this.queueChanged(id);return;
        }
        this.broadcast({type:'guideResult',id,matched:delivered===item.turnId,delivered:!!delivered});
      }
      if(!pending||item.state==='guiding'){
        this.invalidate();this.clearQueued(id,item);return;
      }
      if(Date.now()-item.since>30000&&!item.reason){
        item.reason='仍在 Codex 队列中，请保持电脑端原对话打开';this.queueChanged(id);
      }
    }catch{ /* A failed poll says nothing about delivery. Never replay the message. */ }
    finally{
      item.checking=false;
      if(this.queued.get(id)===item)this.scheduleQueue(id,item,Date.now()-item.since>60000?5000:1600);
    }
  }
  queueInfo(id){
    const item=this.queued.get(id);
    if(!item)return null;
    return {key:item.key,state:item.state,reason:item.reason,preview:item.text.slice(0,100),expires:item.expires};
  }
  queueChanged(id){
    this.broadcast({type:'queue',id,queued:this.queueInfo(id)});
  }
  scheduleQueue(id,item,ms){
    clearTimeout(item.timer);
    item.timer=setTimeout(()=>this.runQueue(id,item),ms);
    item.timer.unref();
  }
  clearQueued(id,item){
    if(this.queued.get(id)!==item)return;
    clearTimeout(item.timer);
    this.queued.delete(id);this.queueChanged(id);
  }
  revokeQueue(scope){
    for(const [id,item] of this.queued)if(item.scope===scope&&item.state!=='sending')this.clearQueued(id,item);
  }
  async runQueue(id,item){
    const current=()=>this.queued.get(id)===item;
    if(!current()||item.state==='held'||item.state==='sending'||item.checking)return;
    if(item.nativeId)return this.watchDesktop(id,item);
    const authorized=()=>current()&&item.permitted()&&item.expires>Date.now()&&!this.archived.has(id);
    const hold=reason=>{
      if(!current())return;
      item.state='held';item.reason=reason;this.queueChanged(id);
    };
    if(!authorized())return hold('已过期或连接授权已变化，未发送');
    if(this.busy.has(id))return this.scheduleQueue(id,item,2500);
    item.checking=true;
    try{
      const last=await this.bridge.latestTurn(id);
      if(!current())return;
      if(!last||last.id!==item.turnId)return hold('原对话已有新进度，未发送');
      if(last.status==='inProgress'||(last.status==='interrupted'&&last.completedAt==null&&last.durationMs==null)){
        return this.scheduleQueue(id,item,5000);
      }
      if(last.status!=='completed')return hold('上一轮未正常完成，未发送');
      if(!authorized())return hold('已过期或连接授权已变化，未发送');
      if(this.busy.has(id))return this.scheduleQueue(id,item,2500);
      this.busy.add(id);
      try{
        const [model,effort]=this.selection(item);
        await this.bridge.send(id,item.text,model,effort,[],{
          turnId:item.turnId,canStart:authorized,onStart:()=>{item.state='sending';this.queueChanged(id);}
        });
        this.clearQueued(id,item);
      }finally{this.busy.delete(id);this.invalidate();}
    }catch(e){
      // Retry writer acquisition only. An uncertain turn/start is never replayed.
      if(!current())return;
      if(e.waitingForWriter&&item.state!=='sending'){
        if(item.state!=='writer'){item.state='writer';this.queueChanged(id);}
        return this.scheduleQueue(id,item,6000);
      }
      hold(item.state==='sending'?'发送结果待核对，请先查看对话':'状态核对失败，未发送');
    }finally{item.checking=false;}
  }
  async action(id,action,b,session={}){
    if(action==='restore'){
      if(!this.archived.has(id))await this.trash();
      if(!this.archived.has(id))throw fail(404,'归档和回收站里没有这项任务。');
    }else if(!this.known.has(id)||this.archived.has(id))throw fail(404,'当前列表里没有此任务，请刷新。');
    const queued=this.queued.get(id);
    if(action==='unqueue'){
      if(!queued||queued.key!==b.key||['sending','locating','guiding'].includes(queued.state))throw fail(409,'排队状态已改变，请刷新核对。');
      if(queued.nativeId){
        if(this.busy.has(id)||!session.permitted?.())throw fail(409,'请核对连接和排队状态。');
        this.busy.add(id);
        try{
          const deleted=await this.bridge.withdrawDesktop(id,queued.nativeId);
          this.clearQueued(id,queued);
          if(!deleted)throw fail(409,'未能撤回，消息可能已开始处理。请先核对原对话。');
        }finally{this.busy.delete(id);}
      }else this.clearQueued(id,queued);
      return {ok:true,text:queued.text};
    }
    if(queued&&['send','resume','queue','archive','trash'].includes(action))throw fail(409,'请先处理这条对话中的排队消息。');
    if(action==='pin'||action==='unread'){
      if(typeof b.value!=='boolean')throw fail(400,'状态参数有误。');
      if(action==='unread'&&b.auto&&(!meta.get(id)?.autoUnread||meta.get(id)?.completedTurn!==b.turnId))return {ok:true,...decorate(this.known.get(id))};
      if(action==='pin'){
        if(this.busy.has(id))throw fail(409,'上一个操作尚未完成，请稍候。');
        this.busy.add(id);
        try{
          const synced=await this.bridge.setPinned(id,b.value);
          const desktopPinned=synced&&b.value,now=Date.now();
          const patch={desktopPinned,pinnedAt:desktopPinned?now:0,pinOrder:desktopPinned?-1:null};
          Object.assign(this.known.get(id),patch);
          const row=this.threads.find(t=>t.id===id);
          if(row)Object.assign(row,patch);
          // Only store web-only pins locally. An explicit desktop unpin must
          // not be overridden by an old copy on the next list refresh.
          await mark(id,{pinned:!synced&&b.value,pinnedAt:!synced&&b.value?now:0});
        }finally{this.busy.delete(id);this.invalidate();}
      }else await mark(id,{unread:b.value,autoUnread:false});
      const result=decorate(this.known.get(id));
      const {pinned,pinnedAt,desktopPinned,pinOrder,unread,autoUnread}=result;
      this.broadcast({type:'flags',id,pinned,pinnedAt,desktopPinned,pinOrder,unread,autoUnread});
      return {ok:true,...result};
    }
    if(this.busy.has(id))throw fail(409,'上一个操作尚未完成，请稍候。');
    this.busy.add(id);
    try{
      if(action==='guide')return await this.guide(id,queued,b,session);
      if(action==='fork')return this.remember(await this.bridge.fork(id));
      if(action==='archive'||action==='trash'){
        const t=this.known.get(id);
        if(b.stopFirst===true){
          const turn=this.bridge.active.get(id);
          if(!turn||b.turnId!==turn)throw fail(409,'任务状态已变化，请重新选择要删除的任务。');
          await this.bridge.stop(id);
          for(let i=0;i<50&&this.bridge.active.get(id)===turn;i++)await wait(100);
          if(this.bridge.active.has(id))throw fail(409,'任务还没有停止，已保留对话。');
          await mark(id,{paused:false});
        }
        if(this.bridge.drafts.has(id))this.trashDrafts.set(id,t);
        else await this.bridge.archive(id);
        await mark(id,{trashed:action==='trash'});
        this.archived.set(id,t);this.known.delete(id);
        this.threads=this.threads.filter(t=>t.id!==id);
        this.broadcast({type:'library',id});
        return {ok:true,archived:true};
      }
      if(action==='restore'){
        const doc=this.trashDrafts.get(id)||await this.bridge.unarchive(id);
        this.trashDrafts.delete(id);
        await mark(id,{trashed:false});
        this.broadcast({type:'library',id});
        return {ok:true,...this.remember(doc)};
      }
      if(action==='pause'||action==='stop'){
        const turn=this.bridge.active.get(id);
        if(!turn)throw fail(409,'这轮任务已结束，或由桌面端运行。');
        if(b.turnId&&b.turnId!==turn)throw fail(409,'这轮任务已经变化，请刷新。');
        await mark(id,{paused:action==='pause',pausedTurn:turn});
        try{await this.bridge.stop(id);}
        catch(e){await mark(id,{paused:false});throw e;}
        for(let i=0;i<20&&this.bridge.active.get(id)===turn;i++)await wait(75);
        const live=this.bridge.state(id);
        return {ok:true,...live,paused:!!meta.get(id)?.paused&&live.status==='interrupted'};
      }
      if(!['send','resume','steer','queue'].includes(action))throw fail(404,'不支持此操作。');
      if(action==='resume'){
        const doc=await this.read(id);
        if(!doc.paused&&doc.status!=='interrupted')throw fail(409,'任务不处于暂停状态。');
        b.text='请从上次中断处继续完成原任务。先核对已有进度，避免重复执行已完成的操作。';
      }
      if(typeof b.text!=='string'||!b.text.trim()||b.text.length>60000)throw fail(400,'消息应为 1 至 60000 个字符。');
      if(action==='steer')return await this.bridge.steer(id,b.turnId,b.text.trim());
      const [model,effort]=this.selection(b);
      if(action==='queue'){
        if(typeof b.turnId!=='string'||!b.turnId||!session.permitted?.()||this.queued.size>=32)throw fail(409,'无法排队，请核对任务状态和连接。');
        if(b.native===true){
          if(b.tools?.length||this.bridge.active.has(id))throw fail(409,'当前任务不接受桌面排队，请核对任务和插件。');
          const pending=await this.bridge.desktopQueue(id).catch(()=>{throw fail(409,'无法读取 Codex 原生队列，请检查电脑端 Codex 版本和连接。');});
          if(this.recoverDesktop(id,pending))throw fail(409,'原对话已有一条手机消息等待处理，请勿重复发送。');
        }
        const last=await this.bridge.latestTurn(id);
        if(!last||last.id!==b.turnId||!session.permitted())throw fail(409,'原任务已经变化，请核对后重新发送。');
        const live=last.status==='inProgress'||(last.status==='interrupted'&&last.completedAt==null&&last.durationMs==null);
        if(b.native===true){
          const conflict=this.writerConflicts.get(id),known=this.known.get(id);
          const blocked=conflict?.turnId===last.id&&conflict.until>Date.now();
          const justFinished=last.status==='completed'&&known?.external&&known.turnId===last.id;
          if(this.bridge.active.has(id)||(!live&&!blocked&&!justFinished))
            throw fail(409,'原任务已变化，请刷新后在原对话发送。');
          const key='c0debedd'+randomUUID().slice(8);
          const entry=await this.bridge.enqueueDesktop(id,b.text.trim(),key);
          this.writerConflicts.delete(id);
          this.trackDesktop(id,entry,b.text.trim(),last.id);
          return {ok:true,queued:this.queueInfo(id)};
        }
        if(!live&&last.status!=='completed')throw fail(409,'原任务已经变化，请核对后重新发送。');
        const item={key:randomUUID(),turnId:last.id,text:b.text.trim(),model,effort,expires:Date.now()+3600000,
          state:'waiting',scope:session.scope,permitted:session.permitted};
        this.queued.set(id,item);this.queueChanged(id);this.scheduleQueue(id,item,1800);
        return {ok:true,queued:this.queueInfo(id)};
      }
      const ids=b.tools??[];
      if(!Array.isArray(ids)||ids.length>5||ids.some(i=>typeof i!=='string'||i.length!==24))throw fail(400,'请选择最多 5 个可用插件或技能。');
      const inputs=[];
      if(ids.length){
        const cwd=this.known.get(id).cwd;
        if(!this.projects.some(p=>dirKey(p)===dirKey(cwd)))throw fail(409,'请先确认工作目录仍然存在。');
        const catalog=await this.bridge.catalog(cwd,true);
        for(const key of new Set(ids)){
          const tool=catalog.get(key);
          if(!tool)throw fail(409,'所选插件已停用或工作目录已更改，请重新选择。');
          inputs.push(tool.input);
        }
      }
      let state;
      const previousTurn=this.known.get(id)?.turnId;
      this.writerConflicts.delete(id);
      try{state=await this.bridge.send(id,b.text.trim(),model,effort,inputs);}
      catch(e){
        if(e.code==='THREAD_WRITER_BUSY'&&e.waitingForWriter===true)
          this.writerConflicts.set(id,{turnId:previousTurn,until:Date.now()+300000});
        throw e;
      }
      if(!state.turnId||meta.get(id)?.completedTurn!==state.turnId)await mark(id,{paused:false,unread:false,autoUnread:false});
      return {ok:true,...state,paused:false};
    }finally{this.busy.delete(id);this.invalidate();}
  }
}
