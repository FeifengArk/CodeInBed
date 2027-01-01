// Only an authenticated, remembered phone supplies a scope. It identifies
// the pairing for local cleanup and is never accepted as authentication.
const prefix='bedside.resume.v1.',owner=prefix+'owner',viewKey=prefix+'view',detailKey=prefix+'detail';
const draftPrefix=prefix+'draft.',week=7*86400000;
const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{0,100}$/.test(id);
function read(store,key,age){
  try{
    const item=JSON.parse(store?.getItem(key));
    if(Number.isFinite(item?.at)&&item.at<=Date.now()&&Date.now()-item.at<age)return item;
  }catch{}
  store?.removeItem(key);
}
function keys(store,start){
  const result=[];
  for(let i=0;i<store.length;i++){
    const key=store.key(i);
    if(key?.startsWith(start))result.push(key);
  }
  return result;
}
export function createRecovery(env,unavailable=()=>{}){
  let local,tab,scope='',warned=false;
  try{local=env.localStorage;}catch{}
  try{tab=env.sessionStorage;}catch{}
  function warn(){
    if(!warned){warned=true;unavailable();}
  }
  function enabled(){
    return !!scope&&local?.getItem(owner)===scope&&local.getItem('bedside.restore')!=='no';
  }
  function prune(){
    const entries=[];
    for(const key of keys(local,draftPrefix)){
      const item=read(local,key,week);
      if(item)entries.push([key,item.at]);
    }
    entries.sort((a,b)=>b[1]-a[1]);
    for(const [key] of entries.slice(12))local.removeItem(key);
  }
  function use(value){
    scope='';
    try{
      if(!local){if(value)warn();return;}
      if(/^[a-f0-9]{32}$/.test(value)&&local.getItem('bedside.restore')!=='no')scope=value;
      if(!scope||local.getItem(owner)!==scope){
        for(const key of keys(local,prefix))local.removeItem(key);
        if(scope)local.setItem(owner,scope);
      }
      for(const key of [detailKey,viewKey]){
        if(!scope||read(tab,key,week)?.scope!==scope)tab?.removeItem(key);
      }
      if(scope)prune();
    }catch{scope='';warn();}
  }
  function clear(){
    try{
      if(local&&local.getItem(owner)===scope)use('');
      tab?.removeItem(detailKey);tab?.removeItem(viewKey);
    }catch{}
    scope='';
  }
  function draft(id){
    try{
      if(!enabled()||!validId(id))return;
      const item=read(local,draftPrefix+id,week);
      if(typeof item?.text!=='string'||!Array.isArray(item.attachments))return;
      const attachments=item.attachments.filter(t=>/^[a-f0-9]{24}$/.test(t?.id)&&typeof t.label==='string').slice(0,5);
      return {text:item.text,attachments,cwd:item.cwd,pending:item.pending===true};
    }catch{}
  }
  function saveDraft(id,{text,attachments},cwd,pending=false){
    try{
      if(!enabled()||!validId(id))return;
      const key=draftPrefix+id;
      if(!text&&!attachments.length){local.removeItem(key);return;}
      if(text.length>60000){warn();return;}
      const fresh=local.getItem(key)===null;
      const tools=attachments.slice(0,5).map(t=>({id:t.id,label:t.label.slice(0,160)}));
      local.setItem(key,JSON.stringify({at:Date.now(),text,attachments:tools,cwd,pending}));
      if(fresh)prune();
    }catch{warn();}
  }
  function view(){
    try{
      if(!enabled())return;
      const item=read(tab,viewKey,week)||read(local,viewKey,week);
      if(item?.scope===scope&&validId(item.id)&&Array.isArray(item.groups))return item;
    }catch{}
  }
  function saveView(id,top,groups){
    try{
      if(!enabled()||!validId(id))return;
      const raw=JSON.stringify({scope,at:Date.now(),id,top,groups:[...groups].slice(-80)});
      local.setItem(viewKey,raw);
      tab?.setItem(viewKey,raw);
    }catch{}
  }
  // Keep one limited snapshot in the tab only. Reuse requires a fresh 304
  // from the authenticated detail endpoint. Never store bootstrap or CSRF.
  function detail(path){
    try{
      if(!enabled())return;
      const item=read(tab,detailKey,30*60000);
      if(item?.scope!==scope||item.path!==path||!/^W\/"[\w-]+"$/.test(item.tag))return;
      if('/api/threads/'+JSON.parse(item.raw)?.id===path)return item;
    }catch{}
  }
  function saveDetail({path,raw,tag}){
    try{
      if(!enabled()||!tab)return;
      if(raw.length>256*1024){tab.removeItem(detailKey);return;}
      tab.setItem(detailKey,JSON.stringify({scope,at:Date.now(),path,raw,tag}));
    }catch{}
  }
  return {use,clear,draft,saveDraft,view,saveView,detail,saveDetail};
}
