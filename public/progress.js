const el=(tag,cls,text)=>{const n=document.createElement(tag);n.className=cls;if(text!=null)n.textContent=text;return n;};
const $=id=>document.getElementById(id);
const timespan=ms=>{
  if(!Number.isFinite(ms)||ms<0)return '';
  if(ms<1000)return Math.round(ms)+' ms';
  const s=Math.floor(ms/1000);
  return s<60?s+' 秒':Math.floor(s/60)+' 分 '+s%60+' 秒';
};
const rows=new Map(),folds=new Set();
let selected='',clockBase=0,clockId=0;
export function resetLog(id){
  if(selected!==id)folds.clear();
  selected=id;rows.clear();
}
function refreshGroup(group){
  const records=[...group.querySelectorAll('.step-line')];
  if(!records.length){group.remove();return;}
  const progress=records.filter(n=>n.dataset.state==='running');
  const count=records.filter(n=>n.dataset.kind==='commandExecution').length;
  const error=records.filter(n=>n.dataset.state==='failed').length;
  const last=progress.at(-1);
  group.classList.toggle('busy',!!last);
  group.querySelector('.group-log-name').textContent=last?last.querySelector('.step-label').textContent:'执行记录';
  group.querySelector('.group-log-count').textContent=records.length+' 步'+(count?' · '+count+' 条命令':'')+(error?' · '+error+' 项异常':'');
}
function newGroup(s,key){
  const group=el('details','log-batch');
  group.dataset.turn=s.turnId;
  const head=el('summary','log-toggle');
  head.append(el('i','log-wave'),el('span','group-log-name'),el('span','group-log-count'),el('i','log-caret'));
  group.append(head,el('div','log-lines'));
  group.open=folds.has('group:'+key);
  group.ontoggle=()=>{if(group.isConnected)group.open?folds.add('group:'+key):folds.delete('group:'+key);};
  $('messages').append(group);return group;
}
export function addStep(s){
  if(!s?.itemId)return;
  const key=s.turnId+'|'+s.itemId;
  let row=rows.get(key);
  if(s.omit){
    if(row){const group=row.closest('.log-batch');row.remove();rows.delete(key);if(group)refreshGroup(group);}
    return;
  }
  if(!row?.isConnected){
    let group=$('messages').lastElementChild;
    if(!group?.classList.contains('log-batch')||group.dataset.turn!==s.turnId)group=newGroup(s,key);
    row=el('details','step-line');row.dataset.kind=s.kind;
    const head=el('summary','step-head');
    head.append(el('i','step-mark'),el('span','step-label'),el('span','step-duration'),el('i','log-caret'));
    row.append(head,el('div','step-body'));row.open=folds.has(key);
    row.ontoggle=()=>{if(row.isConnected)row.open?folds.add(key):folds.delete(key);};
    group.querySelector('.log-lines').append(row);rows.set(key,row);
    $('emptyState').hidden=true;
  }
  row.dataset.state=s.state;
  const name=s.kind==='commandExecution'?(s.command||s.title).replace(/^.*?\s-Command\s+/i,'').replace(/\s+/g,' ').slice(0,130):s.kind==='reasoning'&&s.state==='running'?'思考中':s.title;
  row.querySelector('.step-label').textContent=name;
  row.querySelector('.step-duration').textContent=s.state==='running'?'进行中':s.state==='failed'?'未成功':s.state==='interrupted'?'已中断':timespan(s.duration)||'完成';
  const body=row.querySelector('.step-body');
  if(s.kind==='commandExecution'){
    if(!body.firstChild)body.append(el('code','step-command'),el('pre','step-output'),el('div','step-exit'));
    const [cmd,out,exit]=body.children;
    cmd.textContent=s.command||'正在启动命令';
    const follow=out.scrollHeight-out.clientHeight-out.scrollTop<30;
    out.textContent=s.output||'';out.hidden=!s.output;
    if(follow)out.scrollTop=out.scrollHeight;
    exit.textContent=[s.code!=null?'退出码 '+s.code:'',s.cwd].filter(Boolean).join(' · ');
  }else body.textContent=s.detail||(s.state==='running'?'等待进度更新…':'本步骤没有额外输出');
  refreshGroup(row.closest('.log-batch'));
}
export function finishSteps(interrupted){
  for(const row of rows.values()){
    if(row.dataset.state!=='running')continue;
    row.dataset.state=interrupted?'interrupted':'done';
    row.querySelector('.step-duration').textContent=interrupted?'已中断':'完成';
    if(row.dataset.kind==='reasoning'&&row.querySelector('.step-body').textContent==='等待进度更新…'){
      const group=row.closest('.log-batch');row.remove();if(group)refreshGroup(group);
    }else{
      if(row.dataset.kind==='reasoning')row.querySelector('.step-label').textContent='思考摘要';
      const group=row.closest('.log-batch');if(group)refreshGroup(group);
    }
  }
}
export function activityBar(task,label){
  const running=task.status==='running',paused=!!task.paused;
  const bar=$('liveStatus');
  bar.hidden=!running&&!paused;
  $('app').classList.toggle('is-working',running);
  $('app').classList.toggle('is-paused',paused&&!running);
  if(!running){
    clearInterval(clockId);clockId=0;clockBase=0;
    if(paused){$('stepText').textContent='任务已暂停';$('stepTime').textContent='';}
    return;
  }
  $('stepText').textContent=label||'正在处理';
  const start=task.startedAt?task.startedAt*1000:Date.now();
  if(!clockId||task.startedAt)clockBase=start;
  const tick=()=>{
    const seconds=Math.max(0,Math.floor((Date.now()-clockBase)/1000));
    $('stepTime').textContent=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
  };
  tick();if(!clockId)clockId=setInterval(tick,1000);
}
