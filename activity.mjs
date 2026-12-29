import { createHash } from 'node:crypto';

const secret = /(?:authorization\s*[:=]\s*(?:bearer|basic)\s+|\b(?:sk-|agt_|gh[pousr]_|github_pat_|xox[baprs]-))[a-zA-Z0-9_.~+\/=:-]{6,}/gi;
export function displayText(raw,max=8000){
  let value=String(raw??'').replace(/\x1b\[[0-9;]*[a-zA-Z]/g,'')
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g,'[私钥已隐藏]')
    .replace(secret,'[凭据已隐藏]')
    .replace(/((?:password|passwd|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|cookie|bearer|bedside|session[_-]?token)\b["']?\s*(?:[:=]|\s)\s*["']?)[^\s"',;&}\]]+/gi,'$1[已隐藏]')
    .replace(/([?&](?:key|token|sig|code)=)[^\s&#'"]+/gi,'$1[已隐藏]')
    .replace(/(https?:\/\/)[^/\s:@]+:[^/\s@]+@/gi,'$1[已隐藏]@')
    .replace(/(http:\/\/[\w.:-]+\/#)\d{8}/g,'$1[已隐藏]');
  return value.length<=max?value:value.slice(0,Math.floor(max*.4))+'\n…（中间内容已省略）…\n'+value.slice(-Math.floor(max*.6));
}
const labels={
  commandExecution:'运行命令',fileChange:'修改文件',mcpToolCall:'调用工具',dynamicToolCall:'调用工具',
  collabAgentToolCall:'协作任务',webSearch:'搜索网页',imageGeneration:'生成图片',contextCompaction:'整理上下文',
  imageView:'查看图片',reasoning:'思考摘要',plan:'执行计划'
};
const state=s=>s==='failed'||s==='declined'||s==='error'?'failed':s==='inProgress'||s==='started'?'running':'done';
export function presentItem(item,turnId,live=false,previous={}){
  const kind=item.type;
  if(!labels[kind]||!Object.hasOwn(labels,kind))return null;
  const step={role:'activity',kind,itemId:item.id,turnId,title:labels[kind],state:live?'running':state(item.status),
    at:item.startedAtMs||previous.at||null,duration:item.durationMs??(item.completedAtMs&&item.startedAtMs?item.completedAtMs-item.startedAtMs:null)};
  if(kind==='reasoning'){
    // Only public reasoning summaries returned by the app-server can be displayed.
    step.detail=displayText(item.summary?.filter(s=>typeof s==='string').join('\n\n')||previous.detail||'',4000);
    if(!live&&!step.detail)return null;
  }else if(kind==='commandExecution'){
    step.command=displayText(item.command||previous.command,3200);
    step.cwd=displayText(item.cwd||previous.cwd,300);
    step.code=item.exitCode??null;
    if(step.code!==null&&step.code!==0)step.state='failed';
    const restricted=/(?:auth\.json|\.runtime[\\/](?:pair\.txt|device\.sha256)|\.env\b|private[_-]?key|(?:printenv|Get-ChildItem\s+env:|Get-Content\s+.*credentials))/i.test(step.command);
    step.output=restricted?'涉及敏感配置，输出已隐藏。':displayText(item.aggregatedOutput||previous.output||'',10000);
    if(restricted)step.restricted=true;
  }else if(kind==='plan')step.detail=displayText(item.text||previous.detail,4200);
  else if(kind==='fileChange')step.detail=(item.changes||[]).slice(0,20).map(c=>displayText(c.path,240)).join('\n');
  else if(kind==='webSearch')step.detail=displayText(item.query,500);
  else if(kind==='imageView')step.detail=displayText(item.path,300);
  else if(['mcpToolCall','dynamicToolCall','collabAgentToolCall'].includes(kind)){
    step.detail=displayText([item.server||item.namespace,item.tool].filter(Boolean).join(' · '),260);
    if(item.error?.message)step.detail+='\n'+displayText(item.error.message,300);
  }
  return step;
}

export class LiveSteps {
  threads=new Map();
  // A credential can cross event boundaries. Only publish complete, filtered lines.
  #partial=new WeakMap();
  clear(id){this.threads.delete(id);}
  snapshot(id){return [...(this.threads.get(id)?.values()||[])].map(s=>({...s}));}
  update(method,p){
    const id=p.threadId;
    if(!id)return;
    const turnId=p.turnId;
    const map=this.threads.get(id)||new Map();
    const itemId=p.item?.id||p.itemId||(method==='turn/plan/updated'?'plan-'+turnId:null);
    if(!itemId)return;
    const prev=map.get(itemId);
    let step;
    if(method==='item/started'||method==='item/completed'){
      const tail=prev&&this.#partial.get(prev);
      const prior=tail&&p.item.type==='commandExecution'?{...prev,output:(prev.output||'')+tail}:prev;
      step=presentItem(p.item,turnId,method==='item/started',prior);
      if(!step&&prev?.kind==='reasoning'&&method==='item/completed')step={...prev,state:'done',omit:!prev.detail};
    }else if(method==='item/reasoning/summaryTextDelta'){
      step={...(prev||presentItem({type:'reasoning',id:itemId},turnId,true)),detail:displayText((prev?.detail||'')+(prev?.section!=null&&prev.section!==p.summaryIndex?'\n\n':'')+p.delta,4000),section:p.summaryIndex};
    }else if(method==='item/commandExecution/outputDelta'&&prev&&!prev.restricted){
      const text=(this.#partial.get(prev)||'')+(p.delta||'');
      const end=text.lastIndexOf('\n')+1;
      const tail=text.slice(end);
      if(/-----BEGIN [^-]*PRIVATE KEY-----/.test(text)||tail.length>32000){
        step={...prev,restricted:true,output:'已隐藏敏感或过长的实时输出。'};
      }else{
        if(!end){this.#partial.set(prev,tail);return;}
        step={...prev,output:displayText((prev.output||'')+text.slice(0,end),10000)};
        if(tail)this.#partial.set(step,tail);
      }
    }else if(method==='turn/plan/updated'){
      const done=(p.plan||[]).every(s=>s.status==='completed');
      step={role:'activity',kind:'plan',itemId,turnId,title:'执行计划',state:done?'done':'running',
        detail:(p.plan||[]).map(s=>(s.status==='completed'?'✓ ':s.status==='inProgress'?'→ ':'· ')+displayText(s.step,320)).join('\n')};
    }else if(method==='item/plan/delta'&&prev)step={...prev,detail:displayText((prev.detail||'')+p.delta,4200)};
    if(!step)return;
    if(!step.at)step.at=Date.now();
    map.set(itemId,step);
    if(map.size>80)map.delete(map.keys().next().value);
    this.threads.set(id,map);
    return step;
  }
}

const toolKey=(...parts)=>createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0,24);
const aliases={documents:'文档',pdf:'PDF',presentations:'演示文稿',spreadsheets:'电子表格','template-creator':'模板制作',imagegen:'图像生成','openai-docs':'OpenAI 文档'};
export async function discoverTools(bridge,cwd){
  const [skills,installed]=await Promise.all([
    bridge.rpc('skills/list',{cwds:[cwd]}),
    bridge.rpc('plugin/installed',{cwds:[cwd]}).catch(()=>null)
  ]);
  const plugins=(installed?.marketplaces||[]).flatMap(m=>m.plugins||[]).filter(p=>p.installed&&p.enabled);
  const byId=new Map(plugins.map(p=>[p.id,p]));
  const catalog=new Map();
  for(const s of skills.data?.[0]?.skills||[]){
    if(!s.enabled||!s.path||!s.name)continue;
    const plugin=byId.get(s.pluginId);
    if(s.pluginId&&installed&&!plugin)continue;
    const owner=plugin?.name||s.pluginId?.split('@')[0]||'';
    const id=toolKey(cwd,s.name,s.path);
    const label=aliases[s.name.split(':').at(-1)]||s.interface?.displayName||s.name.split(':').at(-1);
    const entry={id,label,name:s.name,pluginId:s.pluginId||null,plugin:aliases[owner]||plugin?.interface?.displayName||owner,
      description:displayText(s.interface?.shortDescription||s.shortDescription||s.description||'',155)};
    catalog.set(id,{entry,input:{type:'skill',name:s.name,path:s.path}});
  }
  for(const plugin of plugins){
    if([...catalog.values()].some(row=>row.entry.pluginId===plugin.id))continue;
    const id=toolKey(cwd,plugin.id);
    const label=aliases[plugin.name]||plugin.interface?.displayName||plugin.name;
    catalog.set(id,{entry:{id,label,name:plugin.name,pluginId:plugin.id,plugin:label,description:displayText(plugin.interface?.shortDescription||'',155)},
      input:{type:'mention',name:plugin.name,path:'plugin://'+plugin.id}});
  }
  return catalog;
}
