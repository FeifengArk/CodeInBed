'use strict';
import {watchEvents} from './connection.js';
import {createRecovery} from './recovery.js';
import {picker,toolChooser,closeBox,confirmAction,safeRect} from './controls.js';
import {addStep,resetLog,finishSteps,activityBar} from './progress.js';
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};
const pathOf = id => '/api/threads/' + encodeURIComponent(id);
const localPC = ['localhost','127.0.0.1'].includes(location.hostname);
// A paired browser can open the QR link directly in chat, skipping pair.js.
function clearScannedCode(){
  if(/^#\d{8}$/.test(location.hash))history.replaceState(null,'',location.pathname+location.search);
}
clearScannedCode();
window.addEventListener('hashchange',clearScannedCode);
const threadLinkId = () => /^#thread\/([a-zA-Z0-9_-]{1,100})$/.exec(location.hash)?.[1];
const fileName = path => path?.split(/[\\/]/).filter(Boolean).pop() || path || '其他会话';
const pathKey = path => (path || '').replace(/^\\\\\?\\/, '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const save = (key, value) => { try { localStorage.setItem('bedside.' + key, value); } catch {} };
const pref = key => { try { return localStorage.getItem('bedside.' + key); } catch { return null; } };
const button = (cls,text,label) => {
  const b=el('button',cls,text); b.type='button';
  if(label){b.title=label;b.setAttribute('aria-label',label);}
  return b;
};
let threads=[],trash=[],archive=[],models=[],projects=[],projectInfo=new Map(),defaultDir='',directory='',csrf='';
let current='',active={},view='all',loading=false,sending=false,creating=false,ready=false,stopping=false;
let stream,toastTimer,live,seq=0,version=0,revision=0,stopReadyAt=0,lastSignal=0,syncing=false;
let menuId='',inTrash=false,acting=false,selectedAgent='Codex',refreshing,newPort=0;
const drafts=new Map(), recent=new Map(), groupVisibility=new Map();
const turnRevisions=new Map();
let queuedLink='';
const pickedByThread=new Map();
// A turn can fail after its HTTP request has succeeded, including in a background thread.
const attempts=new Map(),writerConflicts=new Map();
const continueText='请从上次中断处继续完成原任务。先核对已有进度，避免重复执行已完成的操作。';
const syncModel=picker($('modelSelect'),'模型',{width:282});
const syncEffort=picker($('effortSelect'),'推理强度',{width:244,titles:{none:'不额外推理',minimal:'侧重快速响应',low:'适合简单任务',medium:'平衡速度和深入程度',high:'适合复杂问题',xhigh:'深入分析并核查细节',max:'为复杂任务留出更多时间',ultra:'适合长时间的复杂任务',persistent:'持续处理需要多轮跟进的任务'}});
const tools=toolChooser({getDir:()=>directory,load:api,toast,onChange:saveInput});
function archivedView(){return view==='archive'||view==='trash';}
function hint(){
  const key=pref('enterMode');
  $('keyHint').textContent=key==='newline'?'回车换行 · 点箭头发送':key==='send'?'回车发送 · Shift + Enter 换行':matchMedia('(pointer: coarse)').matches?'任务在本机运行':'Enter 发送 · Shift + Enter 换行';
}
window.addEventListener('bedside:settings',hint);hint();

let offline=false,revoked=false,resyncing=false,resyncNeeded=false,checkingPair;
let recoveryScope=document.documentElement?.dataset?.recoveryScope||'',savedView,viewTimer;
const recovery=createRecovery(window,()=>toast('浏览器无法保存草稿，请先复制重要内容。'));
function configureRecovery(scope){
  if(localPC||typeof scope!=='string'||(scope&&!/^[a-f0-9]{32}$/.test(scope))||revoked)return;
  if(recoveryScope&&scope&&scope!==recoveryScope){
    // Another tab paired again. Never move old drafts into the new grant.
    endPairing();
    return;
  }
  if(recoveryScope!==scope||!ready){
    recoveryScope=scope;
    recovery.use(scope);
    if(scope&&ready&&!sending&&!creating){saveInput();savePosition();}
  }
}
function endPairing(){
  if(revoked)return;
  revoked=true;ready=false;stream?.close();snapshots.clear();recovery.clear();controls();
  connectionLabel('请重新配对',true);
  if(!$('promptInput').value.trim()&&!tools.get().length&&![...drafts.values()].some(v=>v.trim())&&!attempts.size)location.reload();
}
async function checkPairing(){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),6000);
  try{
    const result=await fetch('/pair/mode',{cache:'no-store',signal:controller.signal});
    if(result.ok)return (await result.json()).paired;
  }catch{}finally{clearTimeout(timer);}
}
// Keep at most one thread, the list and the trash in this tab's memory.
// UI code edits its objects, so retain a separate serialized snapshot.
const snapshots=new Map();
async function api(path, body, retried=false) {
  if(revoked)throw Object.assign(Error('配对已变化，请重新打开页面'),{status:401});
  const post=body!==undefined;
  const opts=post?{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify(body)}:{};
  const slot=post?null:path==='/api/threads'||path==='/api/trash'?path:path.startsWith('/api/threads/')?'detail':null;
  const previous=snapshots.get(slot)??(slot==='detail'?recovery.detail(path):null);
  if(previous?.path===path)opts.headers={'If-None-Match':previous.tag};
  const controller=typeof AbortController==='function'?new AbortController():null;
  const timer=setTimeout(()=>controller?.abort(),post?65000:path==='/api/bootstrap'?25000:15000);
  let res,data;
  try{
    res=await fetch(path,{...opts,cache:'no-store',signal:controller?.signal});
    if(!post&&path==='/api/threads'&&(res.ok||res.status===304))configureRecovery(res.headers?.get?.('x-recovery-scope'));
    if(!revoked&&res.status===304&&previous?.path===path){
      snapshots.set(slot,previous);
      return JSON.parse(previous.raw);
    }
    if(res.status===401){
      if(!revoked&&!document.hidden){
        checkingPair??=checkPairing().finally(()=>{checkingPair=null;});
        const paired=await checkingPair;
        if(paired===false)endPairing();
        else if(paired===true&&!post&&!retried&&!revoked)return api(path,undefined,true);
      }
      if(!revoked){resyncNeeded=true;throw Error();}
      throw Object.assign(Error('配对已失效，请保存草稿后重新配对'),{status:401});
    }
    data=await res.json();
    if(!post&&path==='/api/bootstrap'&&res.ok)configureRecovery(data.recoveryScope);
    if(revoked)throw Object.assign(Error('配对已变化，请重新打开页面'),{status:401});
    const tag=slot&&res.ok&&res.headers?.get?.('etag');
    if(tag){
      const snapshot={tag,path,raw:JSON.stringify(data)};
      snapshots.set(slot,snapshot);
      if(slot==='detail'&&path===pathOf(current))recovery.saveDetail(snapshot);
    }
  }catch(e){
    if(e.status)throw e;
    throw Error(post?'尚未确认操作结果，请先核对进度，避免重复提交。':'暂时无法连接电脑，正在重试。');
  }finally{clearTimeout(timer);}
  if(!res.ok)throw Object.assign(Error(data.error||'请求失败'),{status:res.status,code:data.code,canHandoff:data.canHandoff===true});
  return data;
}
function toast(msg){
  if(newPort)return;
  $('toast').textContent=msg;$('toast').hidden=false;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,4600);
}
function scheduleRead(){
  if(!current||loading||acting||active.status==='running')return;
  const id=current,turn=active.turnId;
  setTimeout(()=>seenIfVisible(id,turn),260);
}
function drawer(open){
  const closing=!open&&document.body.classList.contains('sidebar-open');
  if(closing)scheduleRead();
  document.body.classList.toggle('sidebar-open',open);$('backdrop').hidden=!open;
  $('menuBtn').setAttribute('aria-expanded',String(open));
  if(!open&&$('sidebar').contains(document.activeElement))document.activeElement.blur();
}
function resize(){
  const input=$('promptInput');input.style.height='auto';input.style.height=Math.min(input.scrollHeight,175)+'px';controls();
}
function getDraft(id){
  return id===current?{text:$('promptInput').value,attachments:tools.get()}:
    {text:drafts.get(id)||'',attachments:pickedByThread.get(id)||[]};
}
function saveInput(){
  if(ready&&!revoked)recovery.saveDraft(current,getDraft(current),directory);
}
function savePosition(){
  clearTimeout(viewTimer);
  if(!ready||revoked||loading)return;
  const area=$('scrollArea');
  const top=area.scrollHeight-area.clientHeight-area.scrollTop<48?null:area.scrollTop;
  recovery.saveView(current,top,groupVisibility);
}
function restoreDraft(id){
  if(drafts.has(id))return;
  const saved=recovery.draft(id);
  if(!saved)return;
  drafts.set(id,saved.text);pickedByThread.set(id,saved.attachments);
  if(saved.pending)toast('上次发送结果未确认，请核对对话后再发送。');
  return saved;
}
function setDraft(id,{text,attachments},pending=false){
  drafts.set(id,text);pickedByThread.set(id,attachments);
  if(id===current){$('promptInput').value=text;tools.set(attachments);resize();}
  recovery.saveDraft(id,{text,attachments},id===current?directory:threads.find(t=>t.id===id)?.cwd,pending);
}
function beginAttempt(id,action,draft,pending){
  const previousTurn=(id===current?active:threads.find(row=>row.id===id))?.turnId;
  const attempt={id,action,...draft,pending,turnId:null,previousTurn};
  attempts.set(id,attempt);
  return attempt;
}
function recoverWriter(attempt){
  if(!attempt||attempt.failed)return;
  attempt.failed=true;
  const {id,action}=attempt;
  attempt.pending?.remove();attempt.pending=null;
  if(attempts.get(id)===attempt)attempts.delete(id);
  const latest=getDraft(id);
  // Preserve anything typed after the acknowledgement, including a different plugin selection.
  const separate=action==='resume'||attempt.keepDraft||!!latest.text||
    latest.attachments.some(tool=>!attempt.attachments.some(t=>t.id===tool.id));
  writerConflicts.set(id,{attempt,separate});
  if(!separate)setDraft(id,attempt);
  if(id===current){$('emptyState').hidden=!!$('messages').childElementCount;controls();}
}
function writerControls(busy,running){
  const conflict=writerConflicts.get(current);
  $('writerRecovery').hidden=!conflict||loading||running||!!active.queued;
  if(!conflict)return;
  const resume=conflict.attempt.action==='resume';
  const unavailable=busy||running||!ready;
  $('retryOriginal').disabled=unavailable||(!conflict.separate&&!$('promptInput').value.trim());
  $('forkContinue').disabled=unavailable||!!active.draft;
  $('waitWriter').hidden=conflict.separate||!conflict.attempt.previousTurn||!!tools.get().length;
  $('waitWriter').disabled=unavailable||!$('promptInput').value.trim();
  $('writerHint').textContent=running?'任务仍在运行，请等待结束。草稿已保留。':
    resume?'继续任务时遇到写入冲突。可在另一端结束后重试，或分叉到新对话。':
    conflict.separate?'上条消息未送达，输入框中的新草稿已另外保留。':
    tools.get().length?'插件和草稿已保留。移除插件后可让电脑端接着处理纯文字。':
    '草稿已保留。纯文字可以交给电脑端在原对话中处理。';
}
async function recoverAction(fork){
  const id=current,entry=writerConflicts.get(id),token=seq,revision=turnRevisions.get(current);
  if(!entry||!ready||sending||acting||creating||loading||active.status==='running')return;
  const unchanged=()=>current===id&&seq===token&&writerConflicts.get(id)===entry&&
    active.status!=='running'&&turnRevisions.get(id)===revision&&!queuedLink;
  acting=true;controls();
  try{
    const doc=await api(pathOf(id));
    if(!unchanged())return;
    if(doc.status==='running'||doc.external){
      patchRow(id,doc);state(doc);list();toast('原对话仍在工作，草稿已保留');return;
    }
    const draft=getDraft(id),resume=entry.attempt.action==='resume';
    const payload=entry.separate?{text:entry.attempt.text,attachments:entry.attempt.attachments}:draft;
    if(fork){
      const carry=resume?{text:draft.text||continueText,attachments:draft.attachments}:payload;
      const branch=await api(pathOf(id)+'/fork',{});
      let reusable=carry.attachments;
      if(reusable.length){
        try{
          const catalog=await api('/api/tools?cwd='+encodeURIComponent(branch.cwd));
          reusable=reusable.map(tool=>catalog.tools.find(t=>t.id===tool.id)).filter(Boolean);
        }catch{if(pathKey(branch.cwd)!==pathKey(doc.cwd))reusable=[];}
      }
      setDraft(branch.id,{text:carry.text,attachments:reusable});
      acceptDoc(branch);
      toast(reusable.length===carry.attachments.length?'草稿已复制到分叉，请确认后发送':'草稿已复制，部分插件不可用，请核对后发送');
      return;
    }
    if(!payload.text.trim())return;
    const preview=payload.text.length>155?payload.text.slice(0,155)+'…':payload.text;
    const ok=await confirmAction('重试原对话？',preview,'确认发送');
    if(!ok||!unchanged()||queuedLink)return;
    if(resume&&(doc.paused||doc.status==='interrupted')){
      acting=false;return await runAction(id,'resume');
    }
    acting=false;return await submit(null,{...payload,keepDraft:entry.separate});
  }catch(e){toast(e.message);}
  finally{acting=false;controls();}
}
function controls(){
  const busy=loading||sending||creating||acting||revoked;
  const running=active.status==='running';
  const stoppable=running&&active.stoppable===true&&!active.external&&!sending;
  const queued=active.queued,hasText=!!$('promptInput').value.trim();
  const follow=running&&!queued&&(active.external||(stoppable&&hasText));
  $('followBtn').hidden=!follow;
  $('followBtn').textContent=active.external?'排队发送':'补充指令';
  $('followBtn').disabled=!ready||busy||!hasText||!active.turnId;
  $('guideBtn').hidden=!follow||!active.external;
  $('guideBtn').disabled=$('followBtn').disabled;
  $('guideQueued').hidden=!running||!active.external||queued?.state!=='desktop';
  $('guideQueued').disabled=!ready||busy||!active.turnId;
  $('branchLive').hidden=!running||!active.external||!!queued;
  $('branchLive').disabled=busy||!ready;
  $('promptInput').placeholder=running?(active.external?'引导当前任务，或排到下一轮…':'给正在进行的任务补充指令…'):'给 Codex 发消息…';
  $('queuedNote').hidden=!queued;
  if(queued){
    $('queueState').textContent=queued.reason||({desktop:'已交给 Codex · 等待原对话处理',waiting:'已排队 · 等待电脑完成本轮',writer:'已排队 · 等待桌面端释放对话',sending:'正在发送排队消息'})[queued.state]||'已排队';
    $('queuePreview').textContent=queued.preview;
    $('unqueueBtn').disabled=busy||['sending','locating','guiding'].includes(queued.state);
    $('unqueueBtn').textContent=queued.state==='held'?'取回草稿':'撤回';
  }
  $('sendBtn').disabled=!ready||busy||running||!!queued||!directory||!hasText;
  $('sendBtn').hidden=running;
  $('stopBtn').hidden=!stoppable||follow;
  $('stopBtn').disabled=busy||stopping||Date.now()<stopReadyAt;
  $('cwdInput').disabled=busy||!ready;
  $('workspaceBtn').disabled=$('newChat').disabled=$('quickNewChat').disabled=!ready||busy;
  const lock=busy||running;
  if($('modelSelect').disabled!==lock)$('modelSelect').disabled=$('effortSelect').disabled=lock;
  $('toolBtn').disabled=lock||!ready;
  $('modelSelectBtn').disabled=$('effortSelectBtn').disabled=lock;
  $('chatMore').hidden=!current||loading;$('chatMore').disabled=busy;
  $('pauseBtn').hidden=!stoppable;$('pauseBtn').disabled=$('stopBtn').disabled;
  $('resumeBtn').hidden=!current||!active.paused||running;
  $('resumeBtn').disabled=busy||!!queued;
  $('promptInput').readOnly=sending||creating||(!ready&&!revoked&&!newPort);
  writerControls(busy,running);
  if(queuedLink&&!busy&&ready){queuedLink='';queueMicrotask(openLink);}
}
function state(patch={},text){
  active={...active,...patch};
  const running=active.status==='running';
  if(!running){active.stoppable=false;stopping=false;}
  const label=running?(active.external?'桌面运行中':'工作中'):active.paused?'已暂停':active.status==='error'?'出错了':active.status==='interrupted'?'已停止':'就绪';
  const badge=$('chatStatus');
  const statusLabel=active.status==='idle'&&active.turnId&&!active.draft?'已完成':label;
  badge.textContent=running?(active.external?'桌面运行中':'运行中'):text||statusLabel;
  badge.title=text||statusLabel;
  activityBar(active,text||label);
  if(!running)finishSteps(active.status==='interrupted');
  badge.classList.toggle('running',running);badge.classList.toggle('error',active.status==='error');
  controls();
}
const checks=new Map();
function showCheck(dir){
  const record=checks.get(pathKey(dir));
  if(pathKey(directory)===pathKey(dir)){
    const label=$('projectSync');
    label.hidden=!record?.pending&&!record?.error;
    label.textContent=record?.pending?'正在核对项目进度…':record?.error||'';
    $('workspaceBtn').title=[dir,record?.text].filter(Boolean).join(' · ');
  }
  if($('projectBox').open&&$('projectBox').dataset.key===pathKey(dir)){
    $('checkResult').textContent=record?.pending?'正在核对本机任务…':record?.text||record?.error||'打开项目时自动核对';
    $('checkAgain').disabled=!!record?.pending;
  }
}
function projectChanged(ev){
  for(const info of projectInfo.values())if(info.id===ev.projectId)info.name=ev.name;
  if(directory)$('workspaceName').textContent=projectName(directory);
  for(const opt of $('cwdInput').options)opt.textContent=projectName(opt.value);
  if($('workspaceDialog').open)workspaceList();
  revision++;list();
}
async function checkProject(dir,force=false){
  if(!dir||!ready||!projects.some(p=>pathKey(p)===pathKey(dir)))return;
  const key=pathKey(dir),prior=checks.get(key);
  if(prior?.pending||(prior&&!force&&!prior.error)){showCheck(dir);return;}
  const record={pending:true};
  checks.set(key,record);showCheck(dir);
  try{
    const data=await api('/api/projects/check',{cwd:dir,projectId:projectInfo.get(key)?.id});
    if(checks.get(key)!==record)return;
    const time=new Date(data.checkedAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'});
    record.text=time+(data.total?' · 已核对 '+(data.total-data.failed)+'/'+data.total+' 条对话 · '+data.running+' 个运行中':' · 暂无已保存的对话');
    if(data.failed)record.error=record.text+'，部分进度待核对';
    if(data.projectId&&data.name&&projectName(dir)!==data.name)projectChanged(data);
    await refresh();
    if(current&&pathKey(directory)===key&&!loading&&!sending&&!acting&&!creating){
      const here=threads.find(t=>t.id===current);
      if(here&&(here.turnId!==active.turnId||here.status!==active.status))reconcile();
    }
  }catch(e){record.error='核对失败，点此重试';record.text=e.message;}
  finally{
    record.pending=false;
    if(checks.get(key)===record)showCheck(dir);
  }
}
function projectTools(dir){
  const info=projectInfo.get(pathKey(dir));
  const action=button('project-edit','',info?'项目改名和进度核对 · '+info.name:'核对目录进度 · '+projectName(dir));
  action.innerHTML='<svg aria-hidden="true"><use href="#'+(info?'write':'more')+'"/></svg>';
  action.onclick=()=>{
    const panel=$('projectBox'),field=$('projectNewName');
    panel.dataset.key=pathKey(dir);
    const before=info?.name;
    $('projectBoxTitle').textContent=info?'项目名称':'目录进度';
    $('projectDir').textContent=dir;
    $('renameSection').hidden=$('saveProject').hidden=!info;
    $('projectError').textContent='';field.value=before||'';field.disabled=!info;
    $('saveProject').disabled=false;
    $('checkAgain').onclick=()=>checkProject(dir,true);
    $('projectForm').onsubmit=async e=>{
      e.preventDefault();
      if(!info||$('saveProject').disabled)return;
      const name=field.value.trim();
      if(!name){$('projectError').textContent='请输入项目名称';return;}
      if(name===before){panel.close();return;}
      $('saveProject').disabled=true;$('projectError').textContent='正在向 Codex 保存并核对…';
      try{
        const result=await api('/api/projects/rename',{cwd:dir,projectId:info.id,previousName:before,name});
        projectChanged(result);
        if(panel.dataset.key===pathKey(dir))panel.close();
        toast('已更新 Codex 项目名');
      }catch(error){
        if(panel.dataset.key===pathKey(dir))$('projectError').textContent=error.message;
      }finally{$('saveProject').disabled=false;}
    };
    panel.showModal();showCheck(dir);checkProject(dir);
    if(info){field.focus({preventScroll:true});field.select();}
  };
  return action;
}
$('cancelProject').onclick=()=>$('projectBox').close();
$('projectSync').onclick=()=>checkProject(directory,true);
function projectName(dir){return projectInfo.get(pathKey(dir))?.name||fileName(dir);}
function project(cwd,remember=true){
  if(!cwd)return;
  directory=cwd;
  const select=$('cwdInput');
  if(![...select.options].some(o=>o.value===cwd))select.add(new Option(projectName(cwd),cwd));
  select.value=cwd;select.title=cwd;$('chatPath').textContent=cwd;$('chatPath').title=cwd;
  $('workspaceName').textContent=projectName(cwd);$('workspaceBtn').title=cwd;
  if(remember&&projects.includes(cwd))save('project',cwd);
  showCheck(cwd);
  if(remember&&ready)checkProject(cwd);
}
function updateProjects(data){
  if(!Array.isArray(data.projects))return;
  const oldProjects=JSON.stringify(projects.map(p=>[p,projectName(p)]));
  defaultDir=data.cwd||defaultDir;
  projectInfo=new Map();
  for(const info of data.projectDetails||[]){
    for(const root of info.roots||[])if(!projectInfo.has(pathKey(root)))projectInfo.set(pathKey(root),info);
  }
  projects=[...new Map(data.projects.map(p=>[pathKey(p),p])).values()];
  projects.sort((a,b)=>Number(projectInfo.has(pathKey(b)))-Number(projectInfo.has(pathKey(a))));
  $('cwdInput').replaceChildren(...projects.map(p=>new Option(projectName(p),p)));
  const preferred=directory||pref('project');
  const next=projects.find(dir=>pathKey(dir)===pathKey(preferred))||defaultDir||projects[0];
  project(current&&directory?directory:next,false);
  if($('workspaceDialog').open&&oldProjects!==JSON.stringify(projects.map(p=>[p,projectName(p)])))workspaceList();
}
function workspaceList(){
  const q=$('workspaceSearch').value.toLowerCase().trim(),frag=document.createDocumentFragment();
  let section='';
  for(const dir of projects){
    const name=projectName(dir),key=pathKey(dir);
    if(q&&!(name+' '+dir).toLowerCase().includes(q))continue;
    const group=projectInfo.has(key)?'Codex 工作区':'其他目录';
    if(section!==group){section=group;frag.append(el('div','workspace-group',section));}
    const selected=pathKey(directory)===key;
    const item=button('workspace-item'+(selected?' selected':''),null,dir);
    item.setAttribute('aria-pressed',String(selected));item.disabled=creating;
    item.append(el('span','workspace-title',name),el('span','workspace-path',dir));
    item.onclick=()=>createChat(dir);
    const row=el('div','workspace-choice');row.append(item,projectTools(dir));frag.append(row);
  }
  if(!frag.childNodes.length)frag.append(el('div','thread-empty','没有匹配的工作区'));
  $('workspaceList').replaceChildren(frag);
}
function chooseProject(){
  if(!ready||sending||creating||acting)return;
  drawer(false);$('workspaceSearch').value='';workspaceList();$('workspaceDialog').showModal();
  $('closeWorkspace').focus({preventScroll:true});refresh();
}
function formatTime(value){
  const d=new Date(value*(value<1e12?1000:1));
  if(isNaN(d))return '';
  return d.toDateString()===new Date().toDateString()?d.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}):d.toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'});
}
const pinGroup=':pinned';
function pinFields(row){
  return {pinned:!!row.pinned,pinnedAt:row.pinnedAt||0,desktopPinned:!!row.desktopPinned,pinOrder:row.pinOrder??null};
}
function pinSort(a,b){
  if(!!a.pinned!==!!b.pinned)return a.pinned?-1:1;
  if(!a.pinned)return 0;
  if(a.desktopPinned&&b.desktopPinned&&a.pinOrder!=null&&b.pinOrder!=null)return a.pinOrder-b.pinOrder;
  if(!!a.desktopPinned!==!!b.desktopPinned)return a.desktopPinned?1:-1;
  return (b.pinnedAt||0)-(a.pinnedAt||0);
}
function list(){
  const q=$('searchInput').value.trim().toLowerCase(),box=$('threadList');
  const groups=new Map(),frag=document.createDocumentFragment();
  const filters={all:()=>true,running:t=>t.status==='running'||!!t.queued,pinned:t=>t.pinned,unread:t=>t.unread,archive:()=>true,trash:()=>true};
  for(const b of document.querySelectorAll('[data-view]')){
    const on=b.dataset.view===view;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on));
  }
  for(const n of document.querySelectorAll('[data-count]')){
    const key=n.dataset.count;
    const count=key==='trash'?trash.length:key==='archive'?archive.length:threads.filter(filters[key]||filters.all).length;
    n.textContent=String(count);n.hidden=count===0;
  }
  const source=view==='trash'?trash:view==='archive'?archive:threads;
  const pins=[],matches=new Set();
  for(const t of source){
    if(matches.has(t.id)||!filters[view](t))continue;
    if(q&&t.id.toLowerCase()!==q&&![t.title,t.cwd,t.agent,projectName(t.cwd)].join(' ').toLowerCase().includes(q))continue;
    matches.add(t.id);
    if(t.pinned&&(view==='pinned'||(view==='all'&&!q)))pins.push(t);
    if(view==='pinned')continue;
    const key=pathKey(t.cwd);
    if(!groups.has(key))groups.set(key,[]);groups.get(key).push(t);
  }
  // The pinned section is a shortcut. A thread always remains in its project.
  const sections=[...groups];
  const selected=pathKey(threads.find(t=>t.id===current)?.cwd||directory);
  const live=t=>t.status==='running'||!!t.queued;
  if(view==='all'){
    for(const [,rows] of sections)rows.sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
    const rank=([key,rows])=>key===selected?0:rows.some(live)?1:2;
    sections.sort((a,b)=>rank(a)-rank(b)||(b[1][0].updatedAt||0)-(a[1][0].updatedAt||0));
  }
  if(pins.length)sections.unshift([pinGroup,pins.sort(pinSort)]);
  for(const [key,rows] of sections){
    const pins=key===pinGroup,dir=rows[0].cwd,name=pins?'已置顶':projectName(dir);
    const section=el('section',pins?'thread-group pin-group':'thread-group');
    const bar=el('div','group-bar'),head=button('group-head',null,pins?name:dir),items=el('div','thread-items');
    const selectedProject=!pins&&key===selected;
    if(selectedProject)section.classList.add('current-project');
    head.append(el('span','group-title',name));
    const working=rows.filter(live).length,unread=rows.filter(t=>t.unread).length;
    if(!pins&&working)head.append(el('span','group-live',working+' 进行中'));
    else if(!pins&&unread)head.append(el('span','group-unread',unread+' 未读'));
    head.append(el('span','group-count',rows.length));
    const visibilityKey=view+'|'+key;
    items.hidden=!q&&view!=='pinned'&&!(groupVisibility.get(visibilityKey)??(pins||view!=='all'));
    head.setAttribute('aria-expanded',String(!items.hidden));
    head.onclick=()=>{
      items.hidden=!items.hidden;head.setAttribute('aria-expanded',String(!items.hidden));
      if(!q){groupVisibility.set(visibilityKey,!items.hidden);savePosition();}
      if(items.hidden)items.replaceChildren();else fillRows();
    };
    bar.append(head);
    const valid=projects.find(p=>pathKey(p)===key);
    if(!pins&&valid&&!archivedView()){
      bar.append(projectTools(valid));
      const plus=button('group-new','+','在「'+name+'」新建对话');plus.onclick=()=>createChat(valid);bar.append(plus);
    }
    // Most projects are collapsed on mobile. Don't allocate thousands of
    // hidden buttons and listeners on every refresh or streamed status.
    if(!items.hidden)fillRows();
    function fillRows(){
      for(const t of rows){
        const wrap=el('div','thread-row');
        const cls=['thread',t.id===current?'active':'',t.status==='running'?'running':'',t.status==='error'?'error':'',t.unread?'unread':'',t.pinned?'pinned':'',t.paused?'paused':''].filter(Boolean).join(' ');
        const btn=button(cls,null,t.title||'新对话');btn.dataset.id=t.id;
        const label=view==='trash'?'已删除':view==='archive'?'已归档':t.queued?(t.queued.state==='held'?'待核对':'已排队'):t.status==='running'?(t.external?'桌面运行中':'工作中'):t.paused?'已暂停':t.status==='error'?'出错了':t.status==='interrupted'?'已停止':t.draft?'草稿':t.unread?'未读':t.turnId?'已完成':'就绪';
        const person=t.agent||'Codex';
        btn.append(el('span','thread-title',btn.title),el('time','thread-time',formatTime(t.updatedAt)),el('span','thread-meta',pins?projectName(t.cwd)+' · '+person:person),el('span','thread-state',label));
        btn.onclick=()=>archivedView()?menu(t.id,true,btn):openThread(t.id);
        const more=button('thread-more','','更多操作 · '+btn.title);more.onclick=()=>menu(t.id,archivedView(),more);
        wrap.append(btn,more);items.append(wrap);
      }
    }
    if(view!=='pinned')section.append(bar);
    section.append(items);frag.append(section);
  }
  const empty={all:'暂无对话',running:'没有进行中的任务',pinned:'没有置顶的对话',unread:'没有未读的对话',archive:'还没有归档的对话',trash:'回收站为空'};
  if(!frag.childNodes.length)frag.append(el('div','thread-empty',q?'没有匹配的对话':empty[view]));
  box.replaceChildren(frag);
}
function patchRow(id,patch){
  revision++;
  const row=threads.find(t=>t.id===id);
  if(row)Object.assign(row,patch);
  if(id===current)active={...active,...patch};
}
function mergeList(data){
  threads=data.threads||[];
  for(const [id,entry] of recent){
    const row=threads.find(t=>t.id===id);
    if(row||entry.expires<Date.now()){recent.delete(id);continue;}
    threads.unshift(entry.row);
  }
  updateProjects(data);list();
  const here=threads.find(t=>t.id===current);
  if(here){
    Object.assign(active,pinFields(here));
    if(Object.hasOwn(here,'queued')){active.queued=here.queued;controls();}
    if(!loading&&!creating&&!sending&&!acting&&!syncing&&(here.external||active.external||active.status!=='running')&&
      (here.status!==active.status||(here.turnId&&here.turnId!==active.turnId)))reconcile();
  }
  if(here?.autoUnread&&here.unread&&here.turnId===active.turnId&&active.status!=='running')seenIfVisible(here.id,here.turnId);
}
async function refresh(){
  if(refreshing)return refreshing;
  const token=revision;
  refreshing=api('/api/threads').then(data=>{
    if(token===revision)mergeList(data);
  }).catch(()=>{}).finally(()=>{refreshing=null;});
  return refreshing;
}
async function loadTrash(){
  try{const d=await api('/api/trash');trash=d.threads||[];archive=d.archive||[];list();}catch(e){if(archivedView())toast(e.message);}
}
function efforts(preferred){
  const m=models.find(x=>x.id===$('modelSelect').value),select=$('effortSelect');
  const names={none:'关闭',minimal:'最小',low:'低',medium:'中',high:'高',xhigh:'很高',max:'最高',ultra:'极高',persistent:'持续'};
  select.replaceChildren(...(m?.efforts?.length?m.efforts:['']).map(v=>new Option(names[v]||v||'默认',v)));
  const effort=m?.efforts?.includes(preferred)?preferred:m?.defaultEffort;
  if(effort&&m?.efforts?.includes(effort))select.value=effort;syncEffort();syncModel();
}
function options(){return {model:$('modelSelect').value,effort:$('effortSelect').value};}
function bottom(){const area=$('scrollArea');area.scrollTop=area.scrollHeight;}
function nearBottom(){const a=$('scrollArea');return pref('follow')!=='no'&&a.scrollHeight-a.scrollTop-a.clientHeight<110;}
async function copyText(text,isLink=false){
  try{
    if(!navigator.clipboard?.writeText)throw Error();
    await navigator.clipboard.writeText(text);
  }catch{
    const area=el('textarea','copy-source'),previous=document.activeElement;
    area.value=text;area.readOnly=true;document.body.append(area);
    try{
      area.focus({preventScroll:true});area.select();area.setSelectionRange(0,text.length);
      if(!document.execCommand('copy'))throw Error();
    }catch{
      if(isLink)prompt('请复制任务链接',text);else toast('请长按文字进行复制');
      return;
    }finally{area.remove();previous?.focus({preventScroll:true});}
  }
  toast(isLink?'已复制任务链接':'已复制');
}
async function copyTaskLink(id){
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(id))return toast('无法生成此任务的链接');
  let origin=location.origin;
  if(localPC){
    try{
      const info=await api('/api/settings');
      if(info.lan===true&&info.address){
        const target=new URL(info.address);
        if(['http:','https:'].includes(target.protocol))origin=target.origin;
      }
    }catch{origin=location.origin;}
  }
  await copyText(origin+'/#thread/'+id,true);
}
function format(body,text){
  body.replaceChildren();
  text.split('```').forEach((part,i)=>{
    if(i%2){const pre=el('pre','');pre.append(el('code','',part.replace(/^[\w.+-]*\r?\n/,'')));body.append(pre);}
    else body.append(document.createTextNode(part));
  });
}
function message(role,text,used=[]){
  const node=el('article','message '+role),head=el('div','message-head',role==='user'?'你':role==='status'?'工作状态':selectedAgent),body=el('div','message-body');
  if(role!=='status'){
    const copy=button('copy-btn','复制');copy.onclick=()=>copyText(body.innerText);head.append(copy);
  }
  if(used?.length){
    const names=used.map(name=>({pdf:'PDF',documents:'文档',presentations:'演示文稿',spreadsheets:'电子表格','template-creator':'模板制作'})[name.split(':').at(-1)]||name.split(':').at(-1));
    head.prepend(el('span','used-tools',names.join(' · ')));
  }
  format(body,text||'');node.append(head,body);$('messages').append(node);$('emptyState').hidden=true;return body;
}
function select(id){
  clearTimeout(viewTimer);
  restoreDraft(id);
  closeBox();pickedByThread.set(current,tools.get());tools.set(pickedByThread.get(id)||[]);
  resetLog(id);drafts.set(current,$('promptInput').value);current=id;seq++;version++;live=null;active={};selectedAgent='Codex';loading=false;stopping=false;
  $('promptInput').value=drafts.get(current)||'';resize();drawer(false);
  $('messages').replaceChildren();$('emptyState').hidden=!!id;
  if(threadLinkId()&&threadLinkId()!==id&&!queuedLink)history.replaceState(null,'',location.pathname);
  save('current',id);
  recovery.saveView(id,savedView?.id===id?savedView.top:null,groupVisibility);
}
function renderDoc(doc){
  selectedAgent=doc.agent||'Codex';
  const {messages,...summary}=doc;
  patchRow(doc.id,summary);
  resetLog(doc.id);$('messages').replaceChildren();live=null;
  if(doc.hasEarlier)message('status','已显示最近的对话内容，较早记录可在桌面端查看');
  for(const m of messages||[]){
    if(m.role==='activity'){addStep(m);continue;}
    const body=message(m.role,m.text,m.tools);
    if(m.streaming&&doc.status==='running'&&m.role==='assistant'){
      live=body;live.textContent=m.text;live.dataset.item=m.itemId||'';
    }
  }
  $('emptyState').hidden=!!$('messages').childElementCount;
  $('chatTitle').textContent=doc.title||'新对话';project(doc.cwd);state(summary);list();
}
async function reconcile(force=false){
  if(!current||loading||sending||creating||acting||syncing)return;
  const token=seq,v=version,id=current;
  syncing=true;
  try{
    const doc=await api(pathOf(id));
    if(token!==seq)return;
    if(v!==version||sending||loading||creating||acting){if(force)resyncNeeded=true;return;}
    const follow=nearBottom(),pos=$('scrollArea').scrollTop;
    if(!force&&doc.status==='running'&&live&&!doc.external&&Date.now()-lastSignal<15000){
      state({status:doc.status,stoppable:doc.stoppable,external:doc.external});return;
    }
    renderDoc(doc);
    if(follow)bottom();else $('scrollArea').scrollTop=pos;
    if(doc.autoUnread)scheduleRead();
  }catch{if(force)resyncNeeded=true;}finally{syncing=false;}
}
const marking=new Set();
window.addEventListener('focus',scheduleRead);
document.addEventListener('close',scheduleRead,true);
async function seenIfVisible(id,turnId){
  if(!turnId||id!==current||turnId!==active.turnId||marking.has(id)||document.hidden||!document.hasFocus()||document.body.classList.contains('sidebar-open')||document.querySelector('dialog[open]'))return;
  const area=$('scrollArea');
  if(area.scrollHeight-area.scrollTop-area.clientHeight>120)return;
  const row=threads.find(t=>t.id===id);
  if(!row?.autoUnread||!row.unread)return;
  marking.add(id);
  try{await api(pathOf(id)+'/unread',{value:false,auto:true,turnId});}catch{}finally{marking.delete(id);}
}
async function markRead(id){
  if(!threads.find(t=>t.id===id)?.unread)return;
  patchRow(id,{unread:false});list();
  try{await api(pathOf(id)+'/unread',{value:false});}
  catch(e){patchRow(id,{unread:true});list();toast(e.message);}
}
async function openThread(id,manual=true){
  if(sending||creating||acting)return;
  const top=!manual&&savedView?.id===id?savedView.top:null;
  select(id);const token=seq;loading=true;state({status:'idle'},'读取中…');
  savedView=null;
  const row=threads.find(t=>t.id===id);$('chatTitle').textContent=row?.title||'对话';project(row?.cwd);list();
  try{
    const doc=await api(pathOf(id));if(token!==seq)return;
    if(models.some(m=>m.id===doc.model)){$('modelSelect').value=doc.model;efforts(doc.effort);}
    renderDoc({...row,...doc});if(manual)markRead(id);
    if(Number.isFinite(top)&&top>=0)$('scrollArea').scrollTop=top;else bottom();
    if(!manual&&doc.autoUnread)requestAnimationFrame(scheduleRead);
  }catch(e){if(token===seq){state({status:'error'});message('status',e.message);if(!e.status)resyncNeeded=true;}}
  finally{if(token===seq){loading=false;controls();}}
}
function openLink(){
  const id=threadLinkId();
  if(!id||!ready)return;
  if(creating||acting||sending){queuedLink=id;return;}
  $('workspaceDialog').close();$('actionDialog').close();
  view='all';$('searchInput').value='';
  openThread(id,false);
}
function acceptDoc(doc){
  if(!doc.id)throw Error('未收到新会话编号，请刷新后重试');
  const {messages,...summary}=doc;
  const row={...summary,updatedAt:doc.updatedAt||Date.now()/1000};
  recent.set(doc.id,{row,expires:Date.now()+60000});
  threads=[row,...threads.filter(t=>t.id!==doc.id)];
  view='all';$('searchInput').value='';groupVisibility.set('all|'+pathKey(doc.cwd),true);
  select(doc.id);renderDoc(doc);bottom();
}
async function createChat(cwd,autoSend=false){
  if(!ready||sending||creating||acting||!cwd)return false;
  const fromBlank=!current;
  const keepTools=(!current||active.draft)&&pathKey(cwd)===pathKey(directory);
  const attachments=tools.get();const model=$('modelSelect').value,carry=!current||active.draft?$('promptInput').value:'';
  creating=true;controls();drawer(false);
  if($('workspaceDialog').open)$('workspaceDialog').close();
  state({},'正在创建…');
  try{
    const info=projectInfo.get(pathKey(cwd));
    const doc=await api('/api/threads',{cwd,model,projectId:info?.id});
    acceptDoc({...doc,cwd:doc.cwd||cwd,draft:doc.draft??true});
    if(autoSend||keepTools)tools.set(attachments);
    if(autoSend||carry){$('promptInput').value=carry;resize();}
    if(autoSend||carry||keepTools){
      saveInput();
      if(fromBlank)setDraft('',{text:'',attachments:[]});
    }
    if(!autoSend){toast('已在「'+projectName(cwd)+'」新建对话');$('promptInput').focus();}
    return true;
  }catch(e){state();toast(e.message);return false;}
  finally{creating=false;controls();}
}
function menu(id,deleted=false,anchor=$('chatMore')){
  if(acting||creating||sending)return;
  const row=(deleted?(view==='archive'?archive:trash):threads).find(t=>t.id===id);
  if(!row)return;
  menuId=id;inTrash=deleted;
  const t=id===current?{...row,...active}:row;
  $('actionTitle').textContent=t.title||'新对话';
  const area=$('actionList');area.replaceChildren();
  const add=(action,label,danger=false)=>{
    const btn=button('action-item'+(danger?' danger':''),label);btn.dataset.action=action;
    btn.onclick=()=>{$('actionDialog').close();runAction(menuId,action,inTrash);};area.append(btn);
  };
  if(deleted)add('restore',view==='archive'?'取消归档':'恢复对话');
  else{
    if(t.status==='running'&&t.stoppable&&!t.external)add('pause','暂停任务');
    if(t.paused&&t.status!=='running')add('resume','继续任务');
    if(!t.draft&&(t.status!=='running'||t.external&&!t.queued))add('fork','分叉为新对话');
    add('link','复制任务链接');
    add(t.pinned?'unpin':'pin',t.pinned?(t.desktopPinned?'取消置顶（同步电脑）':'取消置顶'):'置顶对话');
    add(t.unread?'read':'unread',t.unread?'标为已读':'标为未读');
    if(t.status!=='running'&&!t.draft)add('archive','归档对话');
    if(t.status!=='running')add('trash','移至回收站',true);
    else if(t.stoppable&&!t.external)add('trash','停止并移至回收站',true);
  }
  closeBox();const panel=$('actionDialog'),r=anchor.getBoundingClientRect();
  panel.showModal();
  function placeActions(){
    const pad=10,{left,right,top,bottom}=safeRect(),w=panel.offsetWidth,h=panel.offsetHeight;
    const pos=anchor.isConnected?anchor.getBoundingClientRect():r;
    panel.style.left=Math.max(left+pad,Math.min(pos.right-w,right-w-pad))+'px';
    panel.style.top=Math.max(top+pad,Math.min(pos.bottom+h+pad>bottom?pos.top-h-4:pos.bottom+4,bottom-h-pad))+'px';
  }
  placeActions();
  const opened=new AbortController();
  for(const target of [window,window.visualViewport])target?.addEventListener('resize',placeActions,{signal:opened.signal});
  panel.addEventListener('close',()=>opened.abort(),{once:true});
}
async function runAction(id,action,deleted=false){
  if(!id||acting||sending||creating)return;
  if(action==='resume'&&(id===current?active:threads.find(t=>t.id===id))?.status==='running')return;
  if(action==='link')return copyTaskLink(id);
  const selected=id===current?active:threads.find(t=>t.id===id);
  const selectedTurn=selected?.turnId;
  if(action==='fork'&&selected?.status==='running'){
    if(!await confirmAction('从当前进度分叉？','电脑原任务会继续。分叉只复制已保存的历史，不会自动发送，也不会隔离项目文件。请避免两边同时改同一文件。','创建分叉'))return;
    if(acting||creating||sending)return;
  }
  if(action==='pause'&&!await confirmAction('暂停这轮任务？','继续时，Codex 会根据对话记录接着处理。已执行的修改会保留。','暂停任务'))return;
  const post={pin:['pin',{value:true}],unpin:['pin',{value:false}],read:['unread',{value:false}],unread:['unread',{value:true}],trash:['trash',{}],archive:['archive',{}],resume:['resume',options()]};
  const [op,body]=post[action]||[action,{}];
  if(action==='trash'){
    const row=id===current?active:threads.find(t=>t.id===id);
    if(row?.status==='running'){
      if(!row.stoppable||row.external||!row.turnId)return toast('请先在任务发起端停止本轮。');
      if(!await confirmAction('停止并移至回收站？','之后可以恢复对话，已经执行的修改会保留。','停止并移入',true))return;
      body.stopFirst=true;body.turnId=selectedTurn;
    }
  }
  if(op==='pause'){if(!selectedTurn)return toast('任务状态已变化');body.turnId=selectedTurn;}
  const token=turnRevisions.get(id);acting=true;controls();
  const request=action==='resume'?beginAttempt(id,'resume',{text:continueText,attachments:[]}):null;
  try{
    const result=await api(pathOf(id)+'/'+op,body);
    if(request){
      if(request.failed)return;
      request.turnId=result.turnId||request.turnId;
      if(writerConflicts.get(id)?.attempt.action==='resume')writerConflicts.delete(id);
    }
    if(action==='fork'){
      const draft=getDraft(id);
      if(selected?.status==='running'&&draft.text&&pathKey(result.cwd)===pathKey(selected.cwd))setDraft(result.id,draft);
      acceptDoc(result);toast('已创建分叉对话，请核对后再发送');
    }
    else if(action==='trash'||action==='archive'||action==='restore'){
      if(deleted){
        const doc=(view==='archive'?archive:trash).find(t=>t.id===id);archive=archive.filter(t=>t.id!==id);
        trash=trash.filter(t=>t.id!==id);
        if(doc)threads=[{...doc,...result,archived:false},...threads.filter(t=>t.id!==id)];
        toast('已恢复对话');
      }
      else{
        recent.delete(id);threads=threads.filter(t=>t.id!==id);
        if(id===current){select('');$('chatTitle').textContent='新对话';state({status:'idle'});}
        toast(action==='archive'?'已归档，可在「归档」中恢复':'已移至回收站，可在回收站恢复');
      }
      revision++;list();loadTrash();
    }else if(op==='pin'||op==='unread'){
      patchRow(id,op==='pin'?pinFields(result):{unread:body.value,autoUnread:false});
      if(action==='pin'){
        groupVisibility.set('all|'+pinGroup,true);
        if(view==='all'||view==='pinned')$('threadList').scrollTop=0;
      }
      list();
      if(op==='pin')toast(result.pinned?(result.desktopPinned?'已置顶，同步到电脑':'已在网页置顶'):'已取消置顶');
    }else{
      const latest=id===current?active:threads.find(t=>t.id===id);
      const incoming=turnRevisions.get(id)!==token;
      const patch={};
      if(!incoming){
        patch.paused=result.paused??(action==='pause'&&result.status==='interrupted');
        patch.status=result.status||(patch.paused?'interrupted':action==='resume'?'running':latest?.status);
        patch.stoppable=patch.status==='running'&&result.stoppable===true;
        patch.turnId=result.turnId||latest?.turnId||null;patch.external=!!result.external;
      }
      patchRow(id,patch);
      if(id===current){state(patch);setTimeout(()=>{if(id===current)reconcile();},1200);}
      list();toast(action==='pause'?(result.paused===false?'任务状态已更新':'已请求暂停，继续时会根据对话记录接着处理'):'已请求继续');
    }
    setTimeout(refresh,1400);
  }catch(e){
    if(request&&e.code==='THREAD_WRITER_BUSY')recoverWriter(request);
    if(request&&attempts.get(id)===request&&e.status)attempts.delete(id);
    if(!request?.failed||id!==current)toast(e.message);
  }
  finally{acting=false;controls();}
}
function handleEvent(ev){
  if(ev.type==='guideResult'){
    if(ev.id===current)toast(ev.matched?'已引导当前轮次':ev.delivered?'消息已进入其他轮次，请核对对话':'未确认引导结果，请先核对原对话');
    return;
  }
  if(ev.type==='queue'){
    patchRow(ev.id,{queued:ev.queued});
    list();if(ev.id===current){controls();if(!ev.queued)for(const ms of [350,2400,6500])setTimeout(()=>{if(current===ev.id)reconcile(true);},ms);}
    return;
  }
  if(ev.type==='updated'){
    if(ev.id===current)setTimeout(()=>{if(current===ev.id)reconcile(true);},450);
    return;
  }
  if(ev.type==='project'){projectChanged(ev);return;}
  if(ev.type==='codex'){
    checks.clear();
    api('/api/bootstrap').then(data=>{
      csrf=data.csrf;loadModels(data.models);mergeList(data);checkProject(directory);
      if(current)reconcile();
    }).catch(e=>toast(e.message));
    return;
  }
  if(ev.type==='flags'){patchRow(ev.id,{...pinFields(ev),unread:ev.unread,autoUnread:ev.autoUnread});list();return;}
  if(ev.type==='library'){setTimeout(()=>{refresh();loadTrash();},350);return;}
  const row=threads.find(t=>t.id===ev.id);
  const r=ev.id===current?active:row;
  const attempt=attempts.get(ev.id);
  if(attempt&&!attempt.turnId&&ev.turnId&&ev.turnId===attempt.previousTurn)return;
  const sameAttempt=attempt&&(!ev.turnId||!attempt.turnId||ev.turnId===attempt.turnId);
  const conflict=ev.type==='error'&&ev.code==='THREAD_WRITER_BUSY';
  if(sameAttempt&&conflict)recoverWriter(attempt);
  if(!r)return;
  if(ev.turnId&&r.turnId&&ev.turnId!==r.turnId&&ev.type!=='status'&&!sameAttempt)return;
  if(sameAttempt&&ev.type==='status'&&ev.turnId)attempt.turnId=ev.turnId;
  if(sameAttempt&&ev.type==='done')attempts.delete(ev.id);
  const terminal=ev.type==='done'||ev.type==='error';
  const status=ev.status||(ev.type==='error'?'error':terminal?'idle':'running');
  const patch={status,turnId:ev.turnId||r.turnId,external:!!ev.external,stoppable:status==='running'&&(ev.stoppable??r.stoppable)===true};
  if(ev.paused!=null)patch.paused=ev.paused;
  for(const field of ['startedAt','durationMs','unread','autoUnread'])if(ev[field]!=null)patch[field]=ev[field];
  if(ev.type==='status'&&status==='running'){patch.draft=false;patch.paused=false;}
  if(terminal||ev.type==='status'){
    turnRevisions.set(ev.id,(turnRevisions.get(ev.id)||0)+1);
    patchRow(ev.id,patch);list();
  }
  if(ev.id!==current||loading){if(terminal)setTimeout(refresh,1300);return;}
  version++;lastSignal=Date.now();
  const follow=nearBottom();
  if(ev.type==='step'){
    if(live){format(live,live.textContent);live=null;}
    addStep(ev.step);
    const labels={commandExecution:'正在运行命令',fileChange:'正在修改文件',reasoning:'正在思考',plan:'更新计划',webSearch:'正在搜索',mcpToolCall:'正在调用工具',dynamicToolCall:'正在调用工具'};
    state(patch,ev.step.state==='running'?(labels[ev.step.kind]||ev.step.title):'正在处理');
  }else if(ev.type==='delta'){
    if(live&&ev.itemId&&live.dataset.item!==ev.itemId){format(live,live.textContent);live=null;}
    if(!live){live=message('assistant','');live.parentElement.classList.add('new-message');live.dataset.item=ev.itemId||'';}
    live.append(document.createTextNode(ev.text||''));state(patch,'正在回复');
  }else if(ev.type==='activity')state(patch,ev.text);
  else if(ev.type==='status')state(patch,ev.text);
  else if(terminal){
    if(live)format(live,live.textContent);live=null;
    if(ev.type==='error'&&ev.text&&!(conflict&&writerConflicts.has(ev.id)))message('status',ev.text);
    state(patch);setTimeout(refresh,1300);
    if(ev.type==='done'){
      if(ev.status==='idle'&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
        $('chatStatus').animate([{transform:'scale(.94)',backgroundColor:'#b9e3ca'},{transform:'scale(1.07)',offset:.4},{transform:'scale(1)',backgroundColor:'#edf5f0'}],{duration:490,easing:'ease-out'});
      }
      if(ev.autoUnread)setTimeout(()=>seenIfVisible(ev.id,ev.turnId),320);
      setTimeout(()=>{if(current===ev.id&&active.status!=='running')reconcile();},1300);
    }
  }
  if(follow)bottom();
}
function confirmGuide(alreadyQueued){
  return confirmAction('引导电脑端当前任务？',
    (alreadyQueued?'将使用已排队的这条消息。':'消息会先进入 Codex 原生队列。')+
    '电脑可能切换到此对话，并通过 Windows 辅助功能点击「引导」。沿用桌面端权限。若未能引导，消息可能仍会在下一轮执行。','确认引导');
}
async function guideQueued(){
  const id=current,item=active.queued,turnId=active.turnId;
  const valid=()=>id===current&&turnId&&turnId===active.turnId&&active.external&&active.status==='running'&&
    item?.state==='desktop'&&active.queued?.key===item.key&&ready&&!sending&&!creating&&!loading&&!acting;
  if(!valid()||!await confirmGuide(true)||!valid())return;
  acting=true;controls();
  try{await api(pathOf(id)+'/guide',{key:item.key,turnId});}
  catch(e){toast(e.message);}
  finally{acting=false;controls();if(id===current)reconcile(true);}
}
async function followUp(conflict=null,guide=false){
  const id=current,turnId=conflict?conflict.attempt.previousTurn:active.turnId,queue=!!conflict||!!active.external;
  const text=$('promptInput').value.trim();
  const valid=()=>id===current&&turnId&&text&&ready&&!active.queued&&!sending&&!creating&&!loading&&!acting&&
    (conflict?writerConflicts.get(id)===conflict&&!conflict.separate:active.status==='running'&&turnId===active.turnId);
  if(!valid())return;
  if(tools.get().length)return toast('本轮只能追加文字，请先移除已选插件。');
  if(guide&&(!queue||conflict||!await confirmGuide(false)))return;
  if(queue&&!guide&&!await confirmAction('发送到电脑端原对话？','沿用电脑原对话的模型、权限和审批设置。若任务正在运行，这条消息会接在本轮之后。请保持电脑端打开。关闭网页后仍会执行，开始前可以撤回。','确认发送'))return;
  if(!valid()||text!==$('promptInput').value.trim()||tools.get().length)return;
  sending=true;controls();
  try{
    const result=await api(pathOf(id)+(queue?'/queue':'/steer'),{turnId,text,...(queue?{native:true}:{})});
    if(queue){writerConflicts.delete(id);patchRow(id,{queued:result.queued});list();}
    if(getDraft(id).text.trim()===text)setDraft(id,{text:'',attachments:[]});
    if(guide){
      if(current===id)controls();
      await api(pathOf(id)+'/guide',{turnId,key:result.queued.key});
    }else if(!queue){
      if(id===current){live=null;message('user',text);bottom();}
      toast('已补充到当前任务');
    }
  }catch(error){toast(error.message);}
  finally{sending=false;controls();setTimeout(()=>{if(current===id)reconcile(true);},650);}
}
async function unqueue(){
  const id=current,item=active.queued;
  if(!item||acting||creating||sending||item.state==='sending')return;
  acting=true;controls();
  try{
    const result=await api(pathOf(id)+'/unqueue',{key:item.key});
    patchRow(id,{queued:null});
    const draft=getDraft(id);
    const text=draft.text.trim()&&draft.text.trim()!==result.text?result.text+'\n\n'+draft.text:result.text;
    setDraft(id,{...draft,text});toast('已取回到输入框，未再次发送');
  }catch(error){toast(error.message);}
  finally{acting=false;controls();if(current===id)reconcile(true);}
}
async function submit(e,retry){
  e?.preventDefault();
  if(!ready||loading||acting||sending||creating||active.status==='running'||active.queued||(!retry&&$('sendBtn').disabled))return;
  const source=retry||getDraft(current);
  const text=source.text.trim(),attachments=source.attachments,opts=options();
  if(!text)return;
  if(!current&&!await createChat(directory,true))return;
  const id=current,token=++version;
  sending=true;stopReadyAt=Date.now()+750;lastSignal=Date.now();
  live=null;const pending=message('user',text,attachments.map(t=>t.label)).parentElement;pending.classList.add('new-message');
  const request=beginAttempt(id,'send',source,pending);
  if(!request.keepDraft){
    recovery.saveDraft(id,source,directory,true);
    $('promptInput').value='';drafts.delete(id);
  }
  resize();state({turnId:null,status:'idle',stoppable:false},'发送中…');bottom();
  try{
    const sent=await api(pathOf(id)+'/send',{text,...opts,tools:attachments.map(t=>t.id)});
    if(request.failed)return;
    request.turnId=sent.turnId||request.turnId;
    if(!request.keepDraft){tools.clear();pickedByThread.delete(id);saveInput();}
    if(retry||!writerConflicts.get(id)?.separate)writerConflicts.delete(id);
    const patch={draft:false,paused:false,updatedAt:Math.floor(Date.now()/1000)};
    if(active.draft||active.title==='新对话'){patch.title=text.slice(0,55);$('chatTitle').textContent=patch.title;}
    if(token===version)Object.assign(patch,{startedAt:sent.startedAt,turnId:sent.turnId,status:sent.status||'running',external:!!sent.external,stoppable:sent.stoppable===true});
    patchRow(id,patch);if(token===version)state(patch);list();
    setTimeout(refresh,1400);
    setTimeout(()=>{if(current===id&&version===token)reconcile();},2000);
  }catch(e){
    if(e.code==='THREAD_WRITER_BUSY')recoverWriter(request);
    if(request.failed){
      if(current===id&&active.status!=='running')state({turnId:request.previousTurn,status:'idle'},'等待确认');
      const conflict=writerConflicts.get(id);
      if(e.canHandoff&&id===current&&conflict?.attempt===request&&!conflict.separate&&request.previousTurn&&!attachments.length){
        sending=false;controls();
        await followUp(conflict);
      }
      setTimeout(()=>{if(current===id)reconcile(true);},600);
      return;
    }
    if(e.status&&attempts.get(id)===request)attempts.delete(id);
    if(token===version){
      pending.remove();if(!request.keepDraft)setDraft(id,request,!e.status);
      state({status:'error'});$('emptyState').hidden=!!$('messages').childElementCount;
      toast(e.message);if(!e.status)setTimeout(reconcile,1200);
    }else toast('发送连接中断，已收到任务状态，请勿重复发送');
  }finally{
    sending=false;controls();setTimeout(controls,Math.max(0,stopReadyAt-Date.now())+5);
  }
}
async function stop(){
  if($('stopBtn').disabled||$('stopBtn').hidden||stopping)return;
  const id=current;stopping=true;state({},'正在停止…');
  try{await api(pathOf(id)+'/stop',{turnId:active.turnId});}
  catch(e){if(current===id){stopping=false;state();toast(e.message);}}
  finally{setTimeout(()=>{if(current===id){stopping=false;controls();reconcile();}},1200);}
}
function portChanged(event){
  let port;
  try{port=event.detail?.port??JSON.parse(event.data).port;}catch{return;}
  if(!Number.isInteger(port)||port<1024||port>65535||String(port)===location.port||port===newPort)return;
  if(!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(location.hostname)&&location.hostname!=='localhost')return;
  newPort=port;
  const url=new URL('/',location.origin);url.port=String(port);
  if(current)url.hash='thread/'+current;
  stream?.close();ready=false;controls();
  if(!$('promptInput').value.trim()&&![...drafts.values()].some(text=>text.trim())){
    location.replace(url.href);return;
  }
  clearTimeout(toastTimer);
  const link=el('a','','打开新地址');link.href=url.href;link.target='_blank';link.rel='noopener';
  link.style.color='inherit';link.style.textDecoration='underline';
  $('toast').replaceChildren('服务端口已更改。未发送的草稿保留在此页，请复制后再切换。 ',link);
  $('toast').hidden=false;$('connectionStatus').textContent='端口已更改';
}
function connectionLabel(text,lost){
  const badge=$('connectionStatus');
  badge.textContent=text;badge.classList.toggle('offline',lost);
  $('reconnectBtn').hidden=!lost;
  $('reconnectBtn').textContent=revoked?'重新配对':text+' · 重连';
}
async function syncAfterReconnect(){
  if(!ready||newPort||document.hidden||revoked)return;
  if(resyncing){resyncNeeded=true;return;}
  resyncing=true;
  try{
    // Refresh server state even when the browser never raised an error. The
    // preceding server may have restarted while this tab was asleep.
    const data=await api('/api/bootstrap');
    if(newPort||revoked)return;
    csrf=data.csrf;
    if(!sending&&!creating&&!acting)mergeList(data);
    if(offline)connectionLabel('轮询中',true);
    if(!sending&&!creating&&!acting&&!loading&&!syncing)await reconcile(true);
    else resyncNeeded=true;
  }catch{resyncNeeded=true;}
  finally{resyncing=false;}
}
function connect(){
  stream?.close();
  stream=watchEvents({event:handleEvent,port:portChanged,
    connected(sync){
      offline=false;connectionLabel('已连接',false);
      if(sync)syncAfterReconnect();
    },
    disconnected(noNetwork){
      const first=!offline;offline=true;connectionLabel(noNetwork?'网络离线':'重连中',true);
      if(first&&!noNetwork)syncAfterReconnect();
    }
  });
}
function loadModels(available){
    models=available;
    $('modelSelect').replaceChildren(...models.map(m=>new Option(m.name||m.id,m.id,false,!!m.default)));
    if(!models.length)$('modelSelect').add(new Option('默认模型',''));
    if(models.some(m=>m.id===pref('model')))$('modelSelect').value=pref('model');
    efforts(pref('effort'));
}
async function start(){
  controls();$('connectionStatus').textContent='连接中…';
  try{
    const data=await api('/api/bootstrap');csrf=data.csrf;loadModels(data.models);
    savedView=recovery.view();
    for(const entry of savedView?.groups||[]){
      if(Array.isArray(entry)&&typeof entry[0]==='string'&&typeof entry[1]==='boolean')groupVisibility.set(entry[0],entry[1]);
    }
    mergeList(data);ready=true;state({status:'idle'});connect();loadTrash();
    const last=savedView?.id??pref('current');
    const blank=restoreDraft('');
    $('promptInput').value=drafts.get('')||'';tools.set(pickedByThread.get('')||[]);resize();
    if(threadLinkId())openLink();
    else if(last&&threads.some(t=>t.id===last))openThread(last,false);
    else{
      // Server-created blank threads disappear on a PC restart. Recover the
      // text into a new composer only when its original project still exists.
      const orphan=last&&recovery.draft(last);
      if(blank?.cwd&&projects.includes(blank.cwd))project(blank.cwd);
      if(orphan&&!blank&&projects.includes(orphan.cwd)){
        project(orphan.cwd);setDraft('',orphan,orphan.pending);
        save('current','');savePosition();
        toast('原对话不在列表中，已取回草稿。请核对工作区和发送记录。');
      }
      savedView=null;checkProject(directory);
    }
  }catch(e){if(revoked)return;$('connectionStatus').textContent='重试中';toast(e.message);setTimeout(start,5000);}
}
$('newChat').onclick=$('quickNewChat').onclick=$('workspaceBtn').onclick=chooseProject;
$('closeWorkspace').onclick=()=>$('workspaceDialog').close();
$('workspaceSearch').oninput=workspaceList;
$('cwdInput').onchange=()=>createChat($('cwdInput').value);
$('chatMore').onclick=()=>menu(current);
$('closeActions').onclick=()=>$('actionDialog').close();
$('pauseBtn').onclick=()=>runAction(current,'pause');
$('resumeBtn').onclick=()=>runAction(current,'resume');
$('searchInput').oninput=list;
$('searchInput').placeholder='搜索对话、工作区、成员或任务 ID';
$('searchInput').setAttribute('aria-label',$('searchInput').placeholder);
$('menuBtn').onclick=()=>{drawer(true);refresh();};
$('closeSidebar').onclick=$('backdrop').onclick=()=>drawer(false);
$('modelSelect').onchange=()=>{save('model',$('modelSelect').value);efforts();save('effort',$('effortSelect').value);};
$('effortSelect').onchange=()=>save('effort',$('effortSelect').value);
$('promptInput').oninput=()=>{resize();saveInput();};
$('composer').onsubmit=submit;
$('retryOriginal').onclick=()=>recoverAction(false);
$('forkContinue').onclick=()=>recoverAction(true);
$('stopBtn').onclick=stop;
$('followBtn').onclick=()=>followUp();
$('guideBtn').onclick=()=>followUp(null,true);
$('guideQueued').onclick=guideQueued;
$('waitWriter').onclick=()=>followUp(writerConflicts.get(current));
$('branchLive').onclick=()=>runAction(current,'fork');
$('unqueueBtn').onclick=unqueue;
$('promptInput').onkeydown=e=>{
  const mode=pref('enterMode')||'auto';
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229&&(mode==='send'||e.ctrlKey||e.metaKey||(mode==='auto'&&!matchMedia('(pointer: coarse)').matches))){
    e.preventDefault();$('composer').requestSubmit();
  }
};
window.addEventListener('bedside:close-drawer',()=>drawer(false));
window.addEventListener('bedside:port',portChanged);
window.addEventListener('hashchange',openLink);
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!document.querySelector('dialog[open]'))drawer(false);});
document.querySelectorAll('[data-prompt]').forEach(btn=>btn.onclick=()=>{if(!ready||sending||creating)return;$('promptInput').value=btn.dataset.prompt;resize();saveInput();$('promptInput').focus();});
document.querySelectorAll('[data-view]').forEach(btn=>btn.onclick=()=>{
  view=btn.dataset.view;$('searchInput').value='';$('threadList').scrollTop=0;list();
  if(archivedView())loadTrash();else refresh();
});
for(const id of ['workspaceDialog','actionDialog']){
  $(id).addEventListener('click',e=>{
    if(e.target!==$(id))return;
    const rect=$(id).getBoundingClientRect();
    if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)$(id).close();
  });
}
if(localPC)$('connectPhone').hidden=false;
setInterval(()=>{if(ready&&!document.hidden){refresh();if(archivedView())loadTrash();}},20000);
setInterval(()=>{if(ready&&!document.hidden&&!offline&&active.status==='running'&&(active.external||Date.now()-lastSignal>9000))reconcile();},5000);
$('scrollArea').addEventListener('scroll',()=>{
  if(active.autoUnread&&active.unread)seenIfVisible(current,active.turnId);
  clearTimeout(viewTimer);viewTimer=setTimeout(savePosition,180);
},{passive:true});
document.addEventListener('visibilitychange',()=>{if(document.hidden)savePosition();});
document.addEventListener('freeze',savePosition);
window.addEventListener('pagehide',savePosition);
function recoveryChanged(){
  if(!revoked&&recoveryScope){
    recovery.use(recoveryScope);
    if(ready&&!sending&&!creating){saveInput();savePosition();}
  }
}
window.addEventListener('bedside:restore',recoveryChanged);
window.addEventListener('storage',e=>{
  if(e.key==='bedside.restore')recoveryChanged();
});
$('reconnectBtn').onclick=()=>{
  if(revoked){window.open('/','_blank','noopener');return;}
  stream?.resume();syncAfterReconnect();
};
setInterval(()=>{
  if(!ready||document.hidden||newPort||revoked||resyncing||sending||creating||acting||loading||syncing)return;
  if(navigator.onLine!==false&&(resyncNeeded||offline)){
    resyncNeeded=false;syncAfterReconnect();
  }
},6000);
if(window.visualViewport){
  const viewport=window.visualViewport;
  let frame;
  const syncViewport=()=>{
    if(frame)return;
    frame=requestAnimationFrame(()=>{
      frame=null;if(Math.abs(viewport.scale-1)>.02)return;
      const follow=nearBottom();
      document.documentElement.style.setProperty('--screen-height',viewport.height+'px');
      document.documentElement.style.setProperty('--screen-top',viewport.offsetTop+'px');
      if(follow)bottom();
    });
  };
  viewport.addEventListener('resize',syncViewport);
  viewport.addEventListener('scroll',syncViewport);
  syncViewport();
}
start();
// Keep vertical scrolling native. A short inward edge swipe opens the task list.
let gesture;
document.addEventListener('touchstart',e=>{
  gesture=null;
  if(e.touches.length!==1||!matchMedia('(max-width: 800px)').matches||document.querySelector('dialog[open]'))return;
  if(e.target.closest('input,textarea,select,pre,.side-filters'))return;
  const open=document.body.classList.contains('sidebar-open'),touch=e.touches[0];
  if(!open&&touch.clientX>30)return;
  gesture={x:touch.clientX,y:touch.clientY,open,at:Date.now()};
},{passive:true});
document.addEventListener('touchend',e=>{
  const g=gesture;gesture=null;
  if(!g||!e.changedTouches.length||Date.now()-g.at>700||e.touches.length)return;
  const dx=e.changedTouches[0].clientX-g.x,dy=e.changedTouches[0].clientY-g.y;
  if(Math.abs(dx)>58&&Math.abs(dx)>Math.abs(dy)*1.7&&((g.open&&dx<0)||(!g.open&&dx>0)))drawer(!g.open);
},{passive:true});
document.addEventListener('touchcancel',()=>{gesture=null;},{passive:true});

window.addEventListener('bedside:scale',resize);
