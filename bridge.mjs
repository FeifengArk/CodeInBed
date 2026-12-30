import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import {detectCodex} from './codex-path.mjs';
import {invokeDesktopGuide} from './desktop-guide.mjs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import {LiveSteps, presentItem, discoverTools, displayText} from './activity.mjs';

const policy = {approvalPolicy:'on-request',sandbox:'workspace-write',config:{'sandbox_workspace_write.network_access':false}};
const sandboxPolicy = {type:'workspaceWrite',writableRoots:[],networkAccess:false,excludeTmpdirEnvVar:true,excludeSlashTmp:true};
const clean = s => displayText(s,600);
const pathKey = p => path.win32.normalize(p).replace(/[\\/]+$/, '').toLowerCase();
const statusOf = t => t?.status === 'failed' ? 'error' : t?.status === 'interrupted' ? 'interrupted' : 'idle';
const pinSection = section => /^(?:pinned|已置顶|置顶)$/i.test(section?.name?.trim() || '');
const threadScope = {sourceKinds:['cli','vscode','appServer'],modelProviders:[],currentAccountOnly:true,useStateDbOnly:true};
const conflict = text => Object.assign(new Error(text),{statusCode:409});
// A separate app-server sees desktop turns without a completion record as interrupted.
function unfinished(turn,updatedAt) {
  if (turn?.status === 'inProgress') return true;
  if (turn?.status !== 'interrupted' || turn.completedAt != null || turn.durationMs != null || turn.startedAt == null) return false;
  // An abandoned rollout can have no terminal timestamp. Only resume, never
  // archive, on the basis of age. Codex still has to grant the writer lock.
  return !updatedAt || Math.max(updatedAt,turn.startedAt) > Date.now()/1000 - 300;
}
function writerBusy(error) {
  return /already has an active (?:writer|(?:or pending )?turn)|another (?:active )?writer|(?:线程|对话).{0,60}(?:正在运行的写入|活跃的写入|写入者|不能同时发)/i.test(error?.message||'');
}
function busyError(){
  return Object.assign(conflict('其他 Codex 客户端仍占用此对话。请等它结束后重试，或分叉继续。'),{code:'THREAD_WRITER_BUSY'});
}
function messages(turns) {
  const result = [];
  for (const turn of turns) {
    for (const item of turn.items || []) {
      if (item.type === 'userMessage') {
        const tools=item.content.filter(c=>['skill','mention'].includes(c.type)).map(c=>c.name);
        const text = item.content.filter(c=>!['skill','mention'].includes(c.type)).map(c => c.type === 'text' ? c.text : c.name || (c.type.toLowerCase().includes('image') ? '[图片]' : '[附件]')).join('\n');
        if (text||tools.length) result.push({role:'user',text,tools,turnId:turn.id});
      }
      if (item.type === 'agentMessage' && item.text) result.push({role:'assistant',text:item.text,turnId:turn.id,itemId:item.id});
      const step=presentItem(item,turn.id);
      if(step)result.push(step);
    }
    if (turn.status === 'failed') result.push({role:'status',text:clean(turn.error?.message) || '任务失败'});
    // Historical interruptions belong to their turn, never to a later request.
    if (turn.status === 'interrupted' && turn.completedAt != null && turn.items?.length) result.push({role:'status',text:'这一轮已中断',turnId:turn.id});
  }
  return result;
}
export class Bridge extends EventEmitter {
  constructor(cli){super();this.cli=cli;}

  pending = new Map();
  active = new Map();
  replies = new Map();
  steps = new LiveSteps();
  started = new Map();
  catalogs = new Map();
  loaded = new Set();
  releasing = new Map();
  starting = new Set();
  drafts = new Map();
  latest = new Map();
  probing = new Map();
  earlyCompletions = new Map();
  optimistic = new Map();
  projectCache = [];
  pinOrder = new Map();
  projectTime = 0;
  seq = 0;
  start() {
    if (this.ready) return this.ready;
    if(!this.cli){
      this.detecting??=detectCodex().finally(()=>{this.detecting=null;});
      return this.detecting.then(cli=>{this.cli=cli;return this.start();});
    }
    if(!this.cli.ok)return Promise.reject(new Error(this.cli.error));
    const [cmd,...args] = this.cli.command;
    const env = {...process.env};
    for (const k of ['CODEX_THREAD_ID','CODEX_INTERNAL_ORIGINATOR_OVERRIDE','CODEX_SHELL','CODEX_CI']) delete env[k];
    const p = this.child = spawn(cmd,[...args,'app-server','--stdio'],{windowsHide:true,stdio:['pipe','pipe','ignore'],env});
    const quit = () => {
      if (this.child !== p) return;
      this.child = this.ready = null;
      const reason = new Error('Codex 连接已关闭，请刷新重试。');
      for (const req of this.pending.values()) req.reject(reason);
      this.pending.clear();
      for (const [id,turnId] of this.active) this.emit('event',{id,turnId,type:'error',status:'error',external:false,stoppable:false,text:reason.message});
      this.active.clear(); this.replies.clear(); this.loaded.clear(); this.releasing.clear(); this.drafts.clear(); this.latest.clear(); this.optimistic.clear();
      this.earlyCompletions.clear(); this.probing.clear();this.started.clear();this.steps.threads.clear();this.catalogs.clear();
    };
    p.once('error',quit); p.once('exit',quit); p.stdin.once('error',quit);
    createInterface({input:p.stdout,crlfDelay:Infinity}).on('line',line => {
      if (this.child !== p) return;
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.method && msg.id != null) this.deny(msg);
      else if (msg.method) this.notify(msg.method,msg.params || {});
      else {
        const waiting = this.pending.get(msg.id);
        if (waiting) msg.error ? waiting.reject(new Error(clean(msg.error.message))) : waiting.resolve(msg.result);
      }
    });
    this.ready = this.rpc('initialize',{clientInfo:{name:'codeinbed',title:'CodeInBed',version:'1.3.0'},capabilities:{experimentalApi:true,requestAttestation:false}})
      .then(() => this.write({method:'initialized'})).catch(e => { if(this.child === p) this.close(); throw e; });
    return this.ready;
  }
  write(msg) {
    if (!this.child?.stdin.writable) throw new Error('Codex 服务未连接。');
    this.child.stdin.write(JSON.stringify(msg)+'\n');
  }
  rpc(method,params) {
    const id = ++this.seq;
    return new Promise((resolve,reject) => {
      const done = fn => value => { clearTimeout(timer); this.pending.delete(id); fn(value); };
      const timer = setTimeout(() => done(reject)(new Error('Codex 请求超时，请刷新检查任务。')),45000);
      this.pending.set(id,{resolve:done(resolve),reject:done(reject)});
      try { this.write({id,method,params}); } catch(e) { done(reject)(e); }
    });
  }
  deny({method,id,params}) {
    const result = {
      'item/commandExecution/requestApproval':{decision:'decline'},
      'item/fileChange/requestApproval':{decision:'decline'},
      'item/permissions/requestApproval':{permissions:{},scope:'turn'},
      'item/tool/requestUserInput':{answers:{}},
      'mcpServer/elicitation/request':{action:'decline'},
      'applyPatchApproval':{decision:'denied'},
      'execCommandApproval':{decision:'denied'}
    }[method];
    this.write(result ? {id,result} : {id,error:{code:-32601,message:'Unsupported client request'}});
    if (params?.threadId) this.emit('event',{type:'activity',id:params.threadId,...this.state(params.threadId),text:'此操作需要额外确认，网页端未授权。'});
  }
  state(id,thread) {
    const own = this.active.get(id);
    if (own) return {turnId:own,status:'running',external:false,stoppable:true,startedAt:this.started.get(id)};
    if (this.starting.has(id) && !this.latest.get(id)?.terminal) return {turnId:null,status:'running',external:false,stoppable:false};
    const last = this.latest.get(id);
    if (last && (!thread || last.updatedAt >= thread.updatedAt)) {
      return {turnId:last.turnId,status:last.status,external:last.external,stoppable:false,startedAt:last.startedAt,durationMs:last.durationMs};
    }
    const external = thread?.status?.type === 'active';
    return {turnId:null,status:external ? 'running' : thread?.status?.type === 'systemError' ? 'error' : 'idle',external,stoppable:false};
  }
  release(id) {
    if (!this.loaded.delete(id)) return;
    // Relinquish only our subscription. Never stop another client's turn.
    const job=this.rpc('thread/unsubscribe',{threadId:id}).catch(()=>{}).finally(()=>{
      if(this.releasing.get(id)===job)this.releasing.delete(id);
    });
    this.releasing.set(id,job);
  }
  finish(id,turn) {
    if (this.active.has(id) && this.active.get(id) !== turn.id) return;
    if (this.latest.get(id)?.terminal && this.latest.get(id).turnId === turn.id) return;
    this.active.delete(id);this.replies.delete(id);
    const status = statusOf(turn);
    const startedAt=turn.startedAt||this.started.get(id);
    this.latest.set(id,{turnId:turn.id,status,external:false,terminal:true,updatedAt:Math.floor(Date.now()/1000),startedAt,durationMs:turn.durationMs??(startedAt?Math.max(0,Date.now()-startedAt*1000):null)});
    this.started.delete(id);this.steps.clear(id);
    const state = this.state(id);
    this.release(id);
    if (status === 'error') {
      const busy=writerBusy(turn.error)?busyError():null;
      this.emit('event',{id,type:'error',...state,code:busy?.code,text:busy?.message || clean(turn.error?.message) || '任务失败'});
    }
    this.emit('event',{id,type:'done',...state});
  }
  notify(method,p) {
    const id = p.threadId;
    if (!id) return;
    const emit = (type,extra) => this.emit('event',{type,id,...this.state(id),...extra});
    if (method === 'turn/started') {
      if (!this.starting.has(id) && this.active.get(id) !== p.turn.id) return;
      if (this.active.has(id) && this.active.get(id) !== p.turn.id) return;
      if (this.latest.get(id)?.terminal && this.latest.get(id)?.turnId === p.turn.id) return;
      this.active.set(id,p.turn.id);this.started.set(id,p.turn.startedAt||Math.floor(Date.now()/1000));this.latest.delete(id);emit('status');
    } else if (method === 'turn/completed') {
      if (this.active.get(id) === p.turn.id) this.finish(id,p.turn);
      else if (this.starting.has(id) && !this.active.has(id)) this.earlyCompletions.get(id)?.set(p.turn.id,p.turn);
    } else if (method === 'thread/closed') {
      this.loaded.delete(id);
      if (this.active.has(id)) this.finish(id,{id:this.active.get(id),status:'failed',error:{message:'会话已关闭，请刷新检查任务。'}});
    } else if (!this.active.has(id) || (p.turnId && p.turnId !== this.active.get(id))) return;
    else if (method === 'item/agentMessage/delta') {
      // Retain only the active public reply. A resumed browser may have slept
      // through deltas which are not yet present in the saved history.
      const previous=this.replies.get(id);
      const part=previous?.itemId===p.itemId&&previous?previous:{turnId:this.active.get(id),itemId:p.itemId,text:''};
      if(!part.truncated){
        if(part.text.length+p.delta.length>256000){part.truncated=true;part.text='';}
        else part.text+=p.delta;
      }
      this.replies.set(id,part);
      emit('delta',{text:p.delta,itemId:p.itemId});
    }
    else if (method === 'error') emit('activity',{text:clean(p.error?.message) || 'Codex 返回错误'});
    else {
      const step=this.steps.update(method,p);
      if(step)emit('step',{step});
    }
  }
  summary(t) {
    const desktopPinned=pinSection(t.section);
    return {id:t.id,title:(t.name || t.preview || '新对话').replace(/\s+/g,' ').trim().slice(0,100),
      desktopPinned,pinOrder:desktopPinned?(this.pinOrder.get(t.id)??null):null,
      pinnedAt:desktopPinned?(t.sectionEnteredAt||0)*1000:0,
      cwd:t.cwd,updatedAt:t.updatedAt,model:t.model,effort:t.reasoningEffort,agent:t.agentNickname || 'Codex',
      projectId:t.projectId ?? null,...this.state(t.id,t)};
  }
  async projects(force=false) {
    await this.start();
    if(force){if(this.projectQuery)await this.projectQuery;this.projectTime=0;}
    if (this.projectTime > Date.now() - 15000) return this.projectCache;
    if (this.projectQuery) return this.projectQuery;
    this.projectQuery = (async()=>{
      let cursor;
      const rows = [];
      do {
        const page = await this.rpc('project/list',{limit:100,cursor});
        for (const p of page.data) rows.push({id:p.id,name:p.name,roots:p.roots.map(r=>r.path).filter(v=>typeof v === 'string')});
        cursor = page.nextCursor;
      } while (cursor);
      this.projectCache = rows;
      this.projectTime = Date.now();
      return rows;
    })().finally(()=>{this.projectQuery=null;});
    return this.projectQuery;
  }
  async renameProject(projectId,cwd,oldName,name){
    await this.start();
    const load=async()=> (await this.rpc('project/read',{projectId})).project;
    const before=await load();
    if(before.id!==projectId||before.name!==oldName||!before.roots.some(r=>pathKey(r.path)===pathKey(cwd)))
      throw conflict('电脑上的项目已变化，请刷新列表后重试。');
    if(before.name!==name)await this.rpc('project/update',{projectId,name});
    this.projectTime=0;
    const after=await load();
    if(after.id!==projectId||after.name!==name)throw conflict('项目名称尚未同步，请刷新核对。');
    return after.name;
  }
  async checkProgress(rows){
    // Read only latest-turn metadata. Never resume a thread to inspect it.
    const queue=rows.slice();
    let failed=0;
    const worker=async()=>{
      while(queue.length){
        const t=queue.shift(),id=t.id,prev=this.latest.get(id);
        if(t.draft||this.active.has(id)||this.starting.has(id))continue;
        try{
          const {data:[last]}=await this.rpc('thread/turns/list',{threadId:id,limit:1,sortDirection:'desc',itemsView:'notLoaded'});
          if(this.active.has(id)||this.starting.has(id)||prev!==this.latest.get(id))continue;
          const external=unfinished(last,t.updatedAt);
          if(prev?.terminal&&prev.turnId===last?.id&&external)continue;
          this.latest.set(id,{turnId:last?.id??null,status:external?'running':statusOf(last),external,
            updatedAt:t.updatedAt,checkedAt:Date.now(),startedAt:last?.startedAt,durationMs:last?.durationMs});
        }catch{failed++;}
      }
    };
    await Promise.all([worker(),worker()]);
    return failed;
  }
  async probeRecent(rows) {
    // Other app-server processes report notLoaded in thread/list, including
    // desktop work in progress. Only inspect recent desktop history metadata.
    const queue = rows.filter(t => !this.loaded.has(t.id) && !this.active.has(t.id) &&
      !this.starting.has(t.id) && t.status?.type === 'notLoaded' && t.updatedAt > Date.now()/1000 - 7200).slice(0,12);
    const worker = async()=>{
      while (queue.length) {
        const t = queue.shift(), id = t.id, prev = this.latest.get(id);
        if (prev?.updatedAt >= t.updatedAt && (prev.terminal || Date.now()-prev.checkedAt < 15000)) continue;
        if (this.probing.has(id)) { await this.probing.get(id); continue; }
        if (this.probing.size >= 2) return;
        const job = this.rpc('thread/turns/list',{threadId:id,limit:1,sortDirection:'desc',itemsView:'notLoaded'})
          .then(({data:[last]})=>{
            if (this.loaded.has(id) || this.active.has(id) || this.starting.has(id) || prev !== this.latest.get(id)) return;
            const external = unfinished(last,t.updatedAt);
            this.latest.set(id,{turnId:last?.id ?? null,status:external ? 'running' : statusOf(last),external,updatedAt:t.updatedAt,checkedAt:Date.now(),startedAt:last?.startedAt,durationMs:last?.durationMs});
          }).catch(()=>{}).finally(()=>this.probing.delete(id));
        this.probing.set(id,job);
        await job;
      }
    };
    if (queue.length) {
      let timeout;
      try {
        await Promise.race([Promise.all([worker(),worker()]),new Promise(resolve=>{timeout=setTimeout(resolve,900);})]);
      } finally { clearTimeout(timeout); }
    }
  }
  async orderedPins(sectionId,firstOnly=false) {
    const ids=[];
    let cursor;
    do {
      const page=await this.rpc('thread/list',{...threadScope,sectionId,archived:false,sortKey:'section_position',
        sortDirection:'asc',cursor,limit:firstOnly?1:100});
      ids.push(...page.data.map(t=>t.id));
      cursor=page.nextCursor;
    } while(cursor&&!firstOnly);
    return ids;
  }
  async setPinned(id,value) {
    // Drafts and custom sections keep their own placement. Never move a thread
    // out of an unrelated desktop section to implement a web pin.
    if(this.drafts.has(id))return false;
    await this.start();
    const {thread}=await this.rpc('thread/read',{threadId:id,includeTurns:false});
    if(!Object.hasOwn(thread,'section'))return false;
    if(pinSection(thread.section)){
      if(!value){
        await this.rpc('thread/section/move',{threadId:id,sectionId:null});
        this.pinOrder.delete(id);
      }
      return true;
    }
    if(!value||thread.section)return false;
    let cursor,section;
    do {
      const page=await this.rpc('threadSection/list',{limit:100,cursor});
      section=page.data.find(pinSection);
      cursor=page.nextCursor;
    } while(cursor&&!section);
    if(!section)return false;
    const [first]=await this.orderedPins(section.id,true);
    await this.rpc('thread/section/move',{threadId:id,sectionId:section.id,beforeThreadId:first||null});
    this.pinOrder.set(id,-1);
    return true;
  }
  async list({archived=false}={}) {
    await this.start();
    const all = new Map();
    const pinSections=new Set();
    let cursor;
    do {
      const page = await this.rpc('thread/list',{...threadScope,limit:100,cursor,archived,sortKey:'updated_at'});
      if (!archived && !cursor) await this.probeRecent(page.data);
      for (const t of page.data) {
        if(pinSection(t.section))pinSections.add(t.section.id);
        all.set(t.id,{...this.summary(t),archived});
      }
      cursor = page.nextCursor;
    } while (cursor);
    if (!archived) {
      // Section membership comes from thread/list. Only its display order
      // needs a second query, so an older sort implementation can't hide pins.
      const order=new Map();
      for(const sectionId of pinSections){
        const ids=await this.orderedPins(sectionId).catch(()=>[]);
        for(const id of ids)if(all.get(id)?.desktopPinned)order.set(id,order.size);
      }
      this.pinOrder=order;
      for(const t of all.values())if(t.desktopPinned)t.pinOrder=order.get(t.id)??null;
      for (const [id,doc] of this.optimistic) {
        if (all.has(id) && all.get(id).title !== '新对话') this.optimistic.delete(id);
        else if (this.active.has(id) || doc.updatedAt > Date.now()/1000-90) all.set(id,{...doc,...all.get(id),title:doc.title,...this.state(id)});
        else this.optimistic.delete(id);
      }
      for (const [id,draft] of this.drafts) all.set(id,{...draft,...this.state(id)});
    }
    return [...all.values()].sort((a,b)=>b.updatedAt-a.updatedAt);
  }
  async models() {
    await this.start();
    const {data} = await this.rpc('model/list',{limit:100});
    return data.filter(m => !m.hidden).map(m => ({id:m.model || m.id,name:m.displayName || m.id,default:m.isDefault,
      efforts:m.supportedReasoningEfforts.map(x => x.reasoningEffort),defaultEffort:m.defaultReasoningEffort}));
  }
  async read(id) {
    await this.start();
    if (this.drafts.has(id)) return {...this.drafts.get(id),...this.state(id)};
    const before = this.active.get(id);
    const prior = this.latest.get(id);
    const [{thread},page,items] = await Promise.all([
      this.rpc('thread/read',{threadId:id,includeTurns:false}),
      this.rpc('thread/turns/list',{threadId:id,limit:30,sortDirection:'desc',itemsView:'summary'}),
      this.rpc('thread/items/list',{threadId:id,limit:100,sortDirection:'desc'})
    ]);
    const last = page.data[0];
    if (before && before === this.active.get(id) && before === last?.id && !unfinished(last) && thread.status?.type !== 'active') {
      this.finish(id,last);
    } else if (!this.active.has(id) && !this.starting.has(id) && prior === this.latest.get(id)) {
      const external = thread.status?.type === 'active' || (unfinished(last,thread.updatedAt) && !(this.loaded.has(id) && thread.status?.type==='idle' && last?.status==='interrupted'));
      // Do not let a late history snapshot supersede a completion event.
      if (!(prior?.terminal && prior.turnId === last?.id && external)) {
        this.latest.set(id,{turnId:last?.id ?? null,status:external ? 'running' : statusOf(last),external,updatedAt:thread.updatedAt,startedAt:last?.startedAt,durationMs:last?.durationMs});
      }
    }
    const result = this.summary(thread);
    // Summary contains user input but omits assistant output. Hydrate the recent
    // visible items separately, avoiding huge command logs from older turns.
    const grouped = new Map();
    for (const {turnId,item} of items.data.reverse()) {
      if (!grouped.has(turnId)) grouped.set(turnId,[]);
      grouped.get(turnId).push(item);
    }
    const turns = page.data.reverse().filter(t => grouped.has(t.id));
    for (const t of turns) {
      const recent = grouped.get(t.id);
      const prefix = t.items.filter(i => i.type === 'userMessage' && !recent.some(r=>r.id === i.id));
      t.items = [...prefix,...recent];
    }
    const history=messages(turns);
    for(const step of this.steps.snapshot(id)){
      const i=history.findIndex(m=>m.role==='activity'&&m.itemId===step.itemId&&m.turnId===step.turnId);
      if(i!==-1)history[i]=step;
      else if(!step.omit)history.push(step);
    }
    const reply=this.replies.get(id);
    if(reply?.text&&reply.turnId===result.turnId){
      const saved=history.find(m=>m.role==='assistant'&&m.itemId===reply.itemId&&m.turnId===reply.turnId);
      if(!saved)history.push({role:'assistant',...reply,streaming:true});
      else if(reply.text.startsWith(saved.text)){saved.text=reply.text;saved.streaming=true;}
    }
    return {...result,messages:history,hasEarlier:!!items.nextCursor || !!page.nextCursor};
  }
  async create(cwd,model,projectId) {
    await this.start();
    const match = (await this.projects()).find(p=>(!projectId || p.id===projectId)&&p.roots.some(r=>pathKey(r) === pathKey(cwd)));
    if(projectId&&!match)throw conflict('工作区目录已变化，请刷新项目列表。');
    const out = await this.rpc('thread/start',{cwd,projectId:match?.id,runtimeWorkspaceRoots:[cwd],model:model || undefined,...policy});
    if (pathKey(out.cwd || out.thread.cwd) !== pathKey(cwd)) throw new Error('Codex 返回的工作目录与所选目录不一致，请刷新后重试。');
    const doc = {...this.summary(out.thread),cwd:out.cwd || out.thread.cwd,model:out.model,messages:[],draft:true};
    this.loaded.add(doc.id);
    this.drafts.set(doc.id,doc);
    return doc;
  }
  async guardIdle(id,forSend=false) {
    await this.releasing.get(id);
    if (this.active.has(id) || this.starting.has(id)) throw conflict('该会话正在工作，请等待任务结束。');
    if (this.drafts.has(id)) return;
    const page = await this.rpc('thread/turns/list',{threadId:id,limit:1,sortDirection:'desc',itemsView:'notLoaded'});
    const last=page.data[0];
    let updatedAt;
    if(forSend && last?.status==='interrupted' && unfinished(last)){
      const {thread}=await this.rpc('thread/read',{threadId:id,includeTurns:false});
      if(thread.status?.type==='active')throw Object.assign(busyError(),{waitingForWriter:true});
      if(this.loaded.has(id)&&thread.status?.type==='idle')return;
      updatedAt=thread.updatedAt;
    }
    if (unfinished(last,updatedAt)) throw Object.assign(busyError(),{waitingForWriter:forSend});
    if (this.active.has(id) || this.starting.has(id)) throw conflict('该会话正在工作，请等待任务结束。');
  }
  async fork(id) {
    await this.start();
    if (this.drafts.has(id)) throw conflict('请先发送第一条消息，再创建分支。');
    const out = await this.rpc('thread/fork',{threadId:id,excludeTurns:true,ephemeral:false,deferGoalContinuation:true,...policy});
    const doc = {...this.summary(out.thread),model:out.model,forkedFromId:id};
    this.loaded.add(doc.id);
    this.optimistic.set(doc.id,doc);
    const history = await this.read(doc.id).catch(()=>({messages:[]}));
    return {...doc,...history};
  }
  async archive(id) {
    await this.start();
    await this.guardIdle(id);
    if (this.drafts.has(id)) throw conflict('尚未发送消息的空白会话没有可归档的历史。');
    await this.rpc('thread/archive',{threadId:id});
    this.loaded.delete(id); this.latest.delete(id); this.optimistic.delete(id);
    return {id,archived:true};
  }
  async unarchive(id) {
    await this.start();
    const {thread} = await this.rpc('thread/unarchive',{threadId:id});
    return {...this.summary(thread),archived:false};
  }
  async catalog(cwd,reload=false){
    await this.start();
    const cached=this.catalogs.get(cwd);
    if(!reload&&cached&&Date.now()-cached.at<60000)return cached.data;
    const data=await discoverTools(this,cwd);
    this.catalogs.set(cwd,{data,at:Date.now()});
    return data;
  }
  async steer(id,turnId,text){
    if(!turnId||this.active.get(id)!==turnId)throw conflict('任务已经切换，未追加指令。请核对最新状态。');
    const result=await this.rpc('turn/steer',{threadId:id,expectedTurnId:turnId,
      input:[{type:'text',text,text_elements:[]}]});
    if(result.turnId!==turnId)throw conflict('任务状态已变化，请先核对对话。');
    this.emit('event',{type:'updated',id});
    return {ok:true,turnId};
  }
  async guideDesktop(request,canInvoke){
    return invokeDesktopGuide(request,canInvoke);
  }
  async guidedTurn(id,clientId){
    await this.start();
    const {data}=await this.rpc('thread/items/list',{threadId:id,limit:100,sortDirection:'desc'});
    return data.find(({item})=>item.type==='userMessage'&&item.clientId===clientId)?.turnId||null;
  }
  async desktopQueue(id){
    await this.start();
    const {data,nextCursor}=await this.rpc('thread/queue/list',{threadId:id,limit:50});
    if(!Array.isArray(data)||nextCursor)throw conflict('无法核对完整的 Codex 队列，请先在电脑检查。');
    return data;
  }
  async enqueueDesktop(id,text,key){
    // One write only. If the acknowledgement is lost, check its client ID without replaying it.
    let result;
    try{
      const {queuedSubmission}=await this.rpc('thread/queue/add',{
        threadId:id,clientUserMessageId:key,input:[{type:'text',text,text_elements:[]}]
      });
      if(queuedSubmission?.clientUserMessageId===key&&queuedSubmission.id)result=queuedSubmission;
    }catch{}
    if(!result)result=(await this.desktopQueue(id).catch(()=>[])).find(q=>q.clientUserMessageId===key);
    if(!result?.id)throw conflict('尚未确认 Codex 是否收到，请先核对原对话，勿重复提交。');
    return result;
  }
  async withdrawDesktop(id,queuedSubmissionId){
    await this.start();
    const result=await this.rpc('thread/queue/delete',{threadId:id,queuedSubmissionId});
    return result.deleted===true;
  }
  async latestTurn(id){
    await this.start();
    const {data}=await this.rpc('thread/turns/list',{threadId:id,limit:1,sortDirection:'desc',itemsView:'notLoaded'});
    return data[0];
  }
  async send(id,text,model,effort,tools=[],followup=null) {
    await this.start();
    await this.guardIdle(id,true);
    if (this.active.has(id) || this.starting.has(id)) throw conflict('该会话正在工作，请等待任务结束。');
    this.starting.add(id);
    this.steps.clear(id);
    this.started.set(id,Math.floor(Date.now()/1000));
    this.latest.delete(id);
    this.earlyCompletions.set(id,new Map());
    let submitting=false;
    try {
      if (!this.loaded.has(id)) {
        const resume=()=>this.rpc('thread/resume',{threadId:id,excludeTurns:true,model:model || undefined,...policy});
        let response;
        try{response=await resume();}
        catch(error){
          if(followup||!writerBusy(error))throw error;
          // Retry acquisition once after a handoff. Never replay turn/start.
          await wait(450);
          response=await resume();
        }
        this.loaded.add(id);
        if(response?.thread?.status?.type==='active')throw busyError();
      }
      const draft = this.drafts.get(id);
      if(followup){
        // A desktop user may have started a newer turn while the writer was busy.
        const latest=await this.latestTurn(id);
        if(latest?.id!==followup.turnId||latest.status!=='completed'||!followup.canStart()){
          this.release(id);
          throw conflict('原任务或配对状态已变化，未发送排队消息。');
        }
        followup.onStart();
      }
      submitting=true;
      const {turn} = await this.rpc('turn/start',{threadId:id,cwd:draft?.cwd,input:[{type:'text',text,text_elements:[]},...tools],model:model || undefined,effort:effort || undefined,summary:'auto',approvalPolicy:'on-request',sandboxPolicy});
      if (draft) this.optimistic.set(id,{...draft,draft:false,title:text.replace(/\s+/g,' ').trim().slice(0,100),updatedAt:Math.floor(Date.now()/1000)});
      this.drafts.delete(id);
      const completed = this.earlyCompletions.get(id)?.get(turn.id);
      if (completed || turn.status !== 'inProgress') this.finish(id,completed || turn);
      else if (!(this.latest.get(id)?.terminal && this.latest.get(id).turnId === turn.id) && !this.active.has(id)) {
        this.active.set(id,turn.id);
        this.emit('event',{type:'status',id,...this.state(id)});
      }
      return this.state(id);
    } catch(error) {
      if(!this.active.has(id)){
        this.started.delete(id);
        if(writerBusy(error)||error.code==='THREAD_WRITER_BUSY'){
          this.release(id);
          throw Object.assign(busyError(),{waitingForWriter:!submitting});
        }
        if(followup&&!submitting)this.release(id);
      }
      throw error;
    } finally { this.starting.delete(id); this.earlyCompletions.delete(id); }
  }
  async stop(id) {
    const turnId = this.active.get(id);
    if (!turnId) throw conflict('本轮没有可停止的任务。');
    // A start acknowledgement may arrive just before the worker accepts interrupts.
    for (const delay of [0,120,240,420,550]) {
      if (delay) await wait(delay);
      if (this.active.get(id) !== turnId) break;
      try {
        await this.rpc('turn/interrupt',{threadId:id,turnId});
        return;
      } catch(e) {
        if (!/no active turn to interrupt/i.test(e.message)) throw e;
      }
    }
    if(this.active.get(id)!==turnId)throw conflict('本轮已经结束，未中断其他任务。');
    throw conflict('任务还在启动，请稍后重试。');
  }
  close() { this.child?.stdin.end(); this.child?.kill(); }
}
