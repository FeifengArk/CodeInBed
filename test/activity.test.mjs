import assert from 'node:assert/strict';
import test from 'node:test';
import {LiveSteps,presentItem,displayText,discoverTools} from '../activity.mjs';
import {Bridge} from '../bridge.mjs';

test('只展示公开思考摘要和工具名称，排除私有内容及工具参数',()=>{
  const item={type:'reasoning',id:'a',summary:[],content:['internal-only'],encryptedContent:'not-public'};
  assert.equal(presentItem(item,'t'),null);
  const summary=presentItem({...item,summary:['检查输入','验证结果']},'t');
  assert.equal(summary.detail,'检查输入\n\n验证结果');
  assert.doesNotMatch(JSON.stringify(summary),/internal-only|not-public/);
  const tool=presentItem({type:'mcpToolCall',id:'b',tool:'inspect',server:'local',arguments:{data:'not-public'},result:{text:'not-public'}},'t');
  assert.equal(tool.detail,'local · inspect');
  assert.doesNotMatch(JSON.stringify(tool),/not-public/);
  assert.equal(presentItem({type:'unknown',text:'not-public'},'t'),null);
});
test('实时事件按任务和步骤隔离，收到退出码时回填命令状态',()=>{
  const batch=new LiveSteps();
  const p={threadId:'a',turnId:'turn',itemId:'i1'};
  const item={id:'i1',type:'commandExecution',command:'npm test',cwd:'project'};
  assert.equal(batch.update('item/started',{...p,item}).state,'running');
  batch.update('item/commandExecution/outputDelta',{...p,delta:'test failed\n'});
  assert.equal(batch.snapshot('a')[0].output,'test failed\n');
  assert.equal(batch.snapshot('b').length,0);
  const step=batch.update('item/completed',{...p,item:{...item,exitCode:1,durationMs:200,status:'completed'}});
  assert.equal(step.state,'failed');assert.equal(step.code,1);assert.equal(step.duration,200);
  assert.equal(step.output,'test failed\n');
  assert.equal(batch.update('item/reasoning/textDelta',{...p,itemId:'r',delta:'internal-only'}),undefined);
  const delta=batch.update('item/reasoning/summaryTextDelta',{...p,itemId:'r',summaryIndex:0,delta:'公开摘要'});
  assert.equal(delta.detail,'公开摘要');
  batch.clear('a');assert.deepEqual(batch.snapshot('a'),[]);
});
test('截断过长输出，并对敏感配置和常见凭据做遮盖',()=>{
  const body=displayText('Authorization: Bearer example12345\napi_key=EXAMPLE_012345\nhttp://site/#12345678\n?token=sample123\n');
  assert.doesNotMatch(body,/example12345|EXAMPLE_012345|12345678|sample123/);
  const item=presentItem({type:'commandExecution',id:'c',command:'Get-Content .env',aggregatedOutput:'secret value'},'t');
  assert.doesNotMatch(JSON.stringify(item),/secret value/);
  assert.match(displayText('A'.repeat(11000),500),/省略/);
});
test('插件和技能仅使用工作区已启用目录，页面不接收本地技能路径',async()=>{
  const skills=[{name:'pdf:pdf',pluginId:'pdf@local',enabled:true,path:'C:/plugin/PDF/SKILL.md'},
    {name:'disabled',enabled:false,path:'C:/other/SKILL.md'},
    {name:'blocked',pluginId:'off@local',enabled:true,path:'C:/blocked/SKILL.md'}];
  const plugins=[{id:'pdf@local',installed:true,enabled:true,name:'pdf'},{id:'off@local',installed:true,enabled:false,name:'off'},
    {id:'tool@local',installed:true,enabled:true,name:'tool'}];
  const bridge={rpc:async method=>method==='skills/list'?{data:[{skills}]}:{marketplaces:[{plugins}]}};
  const catalog=await discoverTools(bridge,'C:/first');
  const other=await discoverTools(bridge,'C:/second');
  assert.equal(catalog.size,2);
  const [pdf,tool]=catalog.values();
  assert.equal(pdf.entry.label,'PDF');assert.equal(pdf.input.path,skills[0].path);
  assert.equal(tool.input.type,'mention');assert.equal(tool.input.path,'plugin://tool@local');
  assert.ok(!other.has(pdf.entry.id));
  assert.doesNotMatch(JSON.stringify([pdf.entry,tool.entry]),/SKILL.md|C:\//);
});
test('桥接层忽略其他轮次进度，任务结束后清理计时及实时步骤',()=>{
  const b=new Bridge(),events=[];
  b.active.set('id','one');b.started.set('id',Math.floor(Date.now()/1000));b.on('event',e=>events.push(e));
  const item={id:'cmd',type:'commandExecution',command:'echo ok'};
  b.notify('item/started',{threadId:'id',turnId:'other',item});assert.equal(events.length,0);
  b.notify('item/started',{threadId:'id',turnId:'one',item});
  b.notify('turn/completed',{threadId:'id',turn:{id:'one',status:'completed',durationMs:300}});
  assert.deepEqual(events.map(e=>e.type),['step','done']);
  assert.equal(events[0].stoppable,true);assert.equal(events[1].stoppable,false);
  assert.equal(events[1].durationMs,300);
  assert.equal(b.steps.snapshot('id').length,0);
});
test('流式命令输出跨数据包时先合并再遮盖，完成时补齐末行',()=>{
  const batch=new LiveSteps(),p={threadId:'a',turnId:'t',itemId:'i'};
  const item={id:'i',type:'commandExecution',command:'sample'};
  batch.update('item/started',{...p,item});
  assert.equal(batch.update('item/commandExecution/outputDelta',{...p,delta:'api_key=EXAMP'}),undefined);
  const part=batch.update('item/commandExecution/outputDelta',{...p,delta:'LE_012345\nlast'});
  assert.doesNotMatch(JSON.stringify(part),/EXAMP|LE_012345/);
  const done=batch.update('item/completed',{...p,item:{...item,exitCode:0}});
  assert.match(done.output,/last$/);
  assert.doesNotMatch(done.output,/EXAMP|LE_012345/);
});
