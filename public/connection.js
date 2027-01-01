// An OPEN EventSource can be a dead socket after the OS suspends a mobile tab.
// Use a tab-specific stream, a heartbeat deadline and a single retry timer.
export function watchEvents({event,port,connected,disconnected},env=window){
  const doc=env.document,tab=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
  let source,timer,pulse=0,attempt=0,closed=false,opened=false,restoring=false;
  const visible=()=>!closed&&!doc.hidden&&env.navigator.onLine!==false;
  function detach(){
    env.clearTimeout(timer);timer=null;
    const old=source;source=null;old?.close();
  }
  function drop(){
    if(closed)return;
    detach();restoring=true;
    const offline=env.navigator.onLine===false;
    disconnected(offline);
    if(!visible())return;
    const delay=Math.min(10000,800*2**Math.min(attempt++,4));
    timer=env.setTimeout(open,delay+Math.floor(Math.random()*250));
  }
  function open(){
    detach();
    if(!visible())return;
    pulse=Date.now();
    let next;
    try{next=new env.EventSource('/api/events?tab='+tab);}catch{return drop();}
    source=next;
    const listen=(type,fn)=>next.addEventListener(type,e=>{
      if(next!==source||closed)return;
      pulse=Date.now();fn(e);
    });
    listen('heartbeat',()=>{});
    listen('port',port);
    listen('open',()=>{
      const sync=opened||restoring;
      attempt=0;opened=true;restoring=false;connected(sync);
    });
    listen('error',drop);
    listen('message',e=>{
      let data;
      try{data=JSON.parse(e.data);}catch{return drop();}
      event(data);
    });
  }
  function resume(){
    if(!visible())return;
    // A single wake can emit resume, visibilitychange and pageshow before
    // the first connection attempt has finished.
    if(source&&Date.now()-pulse<1200)return;
    restoring=true;attempt=0;open();
  }
  function sleep(){restoring=true;detach();}
  function visibility(){doc.hidden?sleep():resume();}
  function pageshow(e){if(e.persisted)resume();}
  const handlers=[[doc,'visibilitychange',visibility],[doc,'freeze',sleep],[doc,'resume',resume],
    [env,'pagehide',sleep],[env,'pageshow',pageshow],[env,'online',resume],[env,'offline',drop]];
  for(const [target,name,cb] of handlers)target.addEventListener(name,cb);
  const watchdog=env.setInterval(()=>{
    if(!visible())return;
    if(source&&Date.now()-pulse>(source.readyState===1?26000:12000))drop();
    else if(!source&&!timer)resume();
  },4000);
  if(env.navigator.onLine===false)drop();else open();
  return {resume,close(){
    closed=true;detach();env.clearInterval(watchdog);
    for(const [target,name,cb] of handlers)target.removeEventListener(name,cb);
  }};
}
