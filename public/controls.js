const get=id=>document.getElementById(id);
const make=(tag,cls,label)=>{
  const el=document.createElement(tag);
  if(cls)el.className=cls;
  if(label!=null)el.textContent=label;
  return el;
};
const btn=(cls,label)=>{const node=make('button',cls,label);node.type='button';return node;};
let openBox,detach=()=>{};
const insetProbe=make('div','safe-probe');
insetProbe.setAttribute('aria-hidden','true');document.body.append(insetProbe);
export function safeRect(){
  const vv=window.visualViewport,style=getComputedStyle(insetProbe);
  const left=vv?.offsetLeft||0,top=vv?.offsetTop||0;
  return {top:top+(parseFloat(style.paddingTop)||0),left:left+(parseFloat(style.paddingLeft)||0),
    bottom:top+(vv?.height||innerHeight)-(parseFloat(style.paddingBottom)||0),
    right:left+(vv?.width||innerWidth)-(parseFloat(style.paddingRight)||0)};
}
export function closeBox(){detach();}
export function floatMenu(anchor,box,{width=270,height=365,align='left',prefer='auto',onClose}={}){
  closeBox();
  openBox=box;
  const dialog=anchor.closest('dialog[open]');
  const parent=dialog||document.body;
  const native=typeof box.showPopover==='function';
  box.classList.add('floating-panel');
  if(native)box.setAttribute('popover','manual');
  parent.append(box);
  if(native)box.showPopover();
  const cleanup=new AbortController();
  const listen=(node,type,handler,opt={})=>node?.addEventListener(type,handler,{...opt,signal:cleanup.signal});
  anchor.setAttribute('aria-expanded','true');
  detach=()=>{
    if(openBox!==box)return;
    cleanup.abort();openBox=null;
    if(native&&box.matches(':popover-open'))box.hidePopover();
    box.remove();anchor.setAttribute('aria-expanded','false');
    detach=()=>{};onClose?.();
  };
  function position(){
    if(!anchor.isConnected){closeBox();return;}
    const {left,right,top,bottom}=safeRect(),vw=right-left;
    const r=anchor.getBoundingClientRect(),pad=10;
    const w=Math.min(width,vw-2*pad);
    box.style.width=w+'px';
    const above=r.top-top-pad-6,below=bottom-r.bottom-pad-6;
    const up=prefer==='up'?above>130||above>below:prefer!=='down'&&below<Math.min(268,height)&&above>below;
    const available=up?above:below;
    const anchored=available>126;
    box.style.maxHeight=Math.max(84,Math.min(height,anchored?available:bottom-top-2*pad))+'px';
    const h=box.offsetHeight;
    let x=align==='right'?r.right-w:r.left;
    x=Math.max(left+pad,Math.min(x,right-w-pad));
    box.style.left=x+'px';
    box.style.top=Math.max(top+pad,Math.min(up?r.top-h-6:r.bottom+6,bottom-h-pad))+'px';
  }
  position();requestAnimationFrame(()=>{if(openBox===box)position();});
  listen(document,'pointerdown',e=>{if(!box.contains(e.target)&&!anchor.contains(e.target))closeBox();},{capture:true});
  listen(document,'keydown',e=>{
    if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();closeBox();anchor.focus({preventScroll:true});}
    if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key)||e.target.matches('input,textarea'))return;
    const choices=[...box.querySelectorAll('button:not(:disabled)')].filter(n=>n.getClientRects().length);
    if(!choices.length)return;
    e.preventDefault();
    const idx=choices.indexOf(document.activeElement),n=choices.length;
    const next=e.key==='Home'?0:e.key==='End'?n-1:(idx+(e.key==='ArrowUp'?-1:1)+n)%n;
    choices[next].focus();
  },{capture:true});
  listen(window,'resize',position);listen(window,'bedside:scale',position);listen(window.visualViewport,'resize',position);listen(window.visualViewport,'scroll',position);
  listen(document,'scroll',e=>{if(!box.contains(e.target))position();},{capture:true});
  listen(dialog,'close',closeBox);
  return position;
}
export function picker(select,label,{titles={},width=242}={}){
  select.hidden=true;
  const control=btn('choice-trigger');
  control.id=select.id+'Btn';control.setAttribute('aria-haspopup','listbox');control.setAttribute('aria-expanded','false');
  const value=make('span','choice-text');
  control.append(value,make('i','choice-arrow'));select.after(control);
  function sync(){
    const current=select.selectedOptions[0]?.textContent||'默认';
    value.textContent=current;control.disabled=select.disabled;
    control.setAttribute('aria-label',label+' · '+current);
    control.title=label+' · '+current;
  }
  new MutationObserver(sync).observe(select,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled','selected']});
  select.addEventListener('change',sync);
  control.onclick=()=>{
    if(control.getAttribute('aria-expanded')==='true'){closeBox();return;}
    const box=make('div','choice-list');
    box.setAttribute('role','listbox');box.setAttribute('aria-label',label);
    box.append(make('div','choice-heading',label));
    let selected;
    for(const option of select.options){
      const choice=btn('choice-item');choice.setAttribute('role','option');choice.disabled=option.disabled;
      const names=make('span','choice-label'),current=option.value===select.value;
      names.append(make('span','',option.textContent));
      const help=titles[option.value];
      if(help)names.append(make('small','',help));
      choice.append(names,make('i','choice-check'));choice.dataset.value=option.value;
      choice.setAttribute('aria-selected',String(current));if(current)selected=choice;
      choice.onclick=()=>{
        select.value=option.value;
        select.dispatchEvent(new Event('change',{bubbles:true}));sync();closeBox();
        control.focus({preventScroll:true});
      };
      box.append(choice);
    }
    floatMenu(control,box,{width,height:385,align:select.closest('#bsForm')?'right':'left',prefer:select.closest('#composer')?'up':'auto'});
    selected?.focus({preventScroll:true});selected?.scrollIntoView({block:'nearest'});
  };
  sync();return sync;
}

// Original outline illustrations, kept inline so they work on an offline LAN.
const toolPaths={
  documents:'M5 3h9l5 5v13H5z M14 3v5h5 M8 12h8m-8 4h6',
  pdf:'M5 3h10l4 4v14H5z M15 3v4h4 M8 16c5-3 5-8 3-8s2 8 5 7-6-2-8 1 1 2 2 0',
  presentations:'M3 4h18v12H3z M12 16v5m-4 0 4-4 4 4 M7 12l3-3 3 2 4-4',
  spreadsheets:'M3 4h18v16H3z M3 9h18M3 14h18M9 4v16m6-16v16',
  'template-creator':'M3 4h9v7H3z M16 4h5v7h-5zM3 15h5v5H3z M12 15h9v5h-9z',
  caveman:'M3 18 6 6l6-3 6 3 3 12-5 3H8z M7 11l3 1m7-1-3 1 M9 17l3-1 3 1',
  ponytail:'M5 20v-4l3-3-3-1 3-7 3 1 2-3 4 4c4 3 4 9 1 13 M9 20v-3l5-4m-4-4h.1m6-2 2-2 2 1',
  skill:'M10 3h4v5h6v8h-6v5h-4v-5H4V8h6z'
};
function toolIcon(t){
  const tile=make('i','tool-tile'),ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
  const owner=t.pluginId?.split('@')[0]||t.name;
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  path.setAttribute('d',Object.hasOwn(toolPaths,owner)?toolPaths[owner]:toolPaths.skill);
  svg.append(path);tile.append(svg);return tile;
}
function toolDescription(t){
  const text={pdf:'读取、制作和检查 PDF 文件',documents:'创建和编辑 Word 文档',presentations:'制作演示文稿和幻灯片',spreadsheets:'整理数据、计算并制作电子表格','template-creator':'用现有文件创建可复用模板'};
  return text[t.name.split(':').at(-1)]||t.description||t.name;
}
export function confirmAction(title,detail,yes,danger=false){
  closeBox();
  return new Promise(resolve=>{
    const dialog=make('dialog','confirm-action'),heading=make('h3','',title);
    const buttons=make('div','confirm-buttons'),cancel=btn('','取消'),ok=btn(danger?'danger':'accept',yes);
    buttons.append(cancel,ok);dialog.append(heading,make('p','',detail),buttons);
    dialog.setAttribute('aria-label',title);
    cancel.onclick=()=>dialog.close();ok.onclick=()=>dialog.close('ok');
    dialog.onclose=()=>{dialog.remove();resolve(dialog.returnValue==='ok');};
    document.body.append(dialog);dialog.showModal();cancel.focus();
  });
}
export function toolChooser({getDir,load,toast,onChange}){
  const trigger=get('toolBtn'),rack=get('selectedTools');
  let chosen=[],currentDir='',cache=[],lastLoad=0;
  function render(notify=true){
    rack.replaceChildren();
    for(const t of chosen){
      const remove=btn('picked-tool',t.label);
      remove.append(make('i','remove-tool'));remove.setAttribute('aria-label','移除 '+t.label);
      remove.onclick=()=>{chosen=chosen.filter(x=>x.id!==t.id);render();};
      rack.append(remove);
    }
    rack.hidden=!chosen.length;
    trigger.classList.toggle('has-tools',!!chosen.length);if(notify)onChange?.();
  }
  const set=items=>{chosen=[...(items||[])];render(false);};
  trigger.onclick=async()=>{
    if(trigger.getAttribute('aria-expanded')==='true'){closeBox();return;}
    const box=make('section','tools-list');
    box.setAttribute('aria-label','插件和技能');
    const bar=make('div','tool-tabs'),plugins=btn('tool-tab','插件'),skills=btn('tool-tab','技能'),done=btn('tool-done','完成');
    bar.append(plugins,skills,done);done.onclick=closeBox;
    const search=make('input','tool-search');search.placeholder='搜索插件或技能';search.type='search';search.setAttribute('aria-label','搜索插件或技能');
    const rows=make('div','tool-rows');rows.append(make('p','loading-tools','正在读取本机插件…'));
    box.append(bar,search,rows);
    const position=floatMenu(trigger,box,{width:350,height:422,prefer:'up'});
    const dir=getDir();
    let tab='plugin',group=null;
    function show(){
      const q=search.value.trim().toLowerCase();
      rows.replaceChildren();
      plugins.setAttribute('aria-pressed',String(tab==='plugin'));skills.setAttribute('aria-pressed',String(tab==='skill'));
      const groups=new Map();
      for(const t of cache){
        if(tab==='plugin'&&!t.pluginId)continue;
        if(q&&![t.label,t.name,t.description,t.plugin].join(' ').toLowerCase().includes(q))continue;
        const key=tab==='plugin'?t.pluginId:t.id;
        if(!groups.has(key))groups.set(key,[]);
        groups.get(key).push(t);
      }
      const add=t=>{
        const row=btn('tool-item');
        const names=make('span','tool-names');
        const title=tab==='plugin'&&!group?t.plugin:t.label;
        names.append(make('b','',title),make('small','',toolDescription(t)));
        const isOn=chosen.some(c=>c.id===t.id);
        row.setAttribute('aria-pressed',String(isOn));
        row.append(toolIcon(t),names,make('i','choice-check'));
        row.onclick=()=>{
          if(!isOn&&chosen.length>=5){toast('每次最多选择 5 项');return;}
          const y=rows.scrollTop;
          chosen=isOn?chosen.filter(i=>i.id!==t.id):[...chosen,t];render();show();rows.scrollTop=y;
        };
        rows.append(row);
      };
      if(group&&groups.has(group)){
        const back=btn('tool-back','‹  返回插件  /  '+groups.get(group)[0].plugin);
        back.onclick=()=>{group=null;show();};rows.append(back);
        groups.get(group).forEach(add);
      }else for(const [key,list] of groups){
        if(list.length===1){add(list[0]);continue;}
        const row=btn('tool-item'),name=list[0].plugin;
        const count=chosen.filter(t=>t.pluginId===key).length;
        const names=make('span','tool-names');
        names.append(make('b','',name),make('small','',list.length+' 项技能'+(count?' · 已选 '+count+' 项':'')));
        row.append(toolIcon(list[0]),names,make('span','more-tools','›'));
        row.onclick=()=>{group=key;show();};rows.append(row);
      }
      if(!rows.childElementCount)rows.append(make('p','loading-tools',q?'没有匹配项':tab==='plugin'?'当前工作区没有可用插件，可切换到技能。':'没有可用技能。'));
      rows.scrollTop=0;position();
    }
    try{
      if(dir!==currentDir||Date.now()-lastLoad>45000){
        const data=await load('/api/tools?cwd='+encodeURIComponent(dir));
        if(dir!==getDir()||!box.isConnected)return;
        cache=data.tools;currentDir=dir;lastLoad=Date.now();
      }
      plugins.onclick=()=>{tab='plugin';group=null;show();};
      skills.onclick=()=>{tab='skill';group=null;show();};
      search.oninput=()=>{group=null;show();};
      show();
    }catch(e){rows.replaceChildren(make('p','loading-tools',e.message));position();}
  };
  return {get:()=>[...chosen],set,clear:()=>set([])};
}
