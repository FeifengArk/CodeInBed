import {picker,closeBox,confirmAction} from './controls.js';
const $=id=>document.getElementById(id);
const pc=['127.0.0.1','localhost'].includes(location.hostname);
const dialog=document.createElement('dialog');
dialog.id='bedsideSettings';
dialog.setAttribute('aria-labelledby','bsTitle');
dialog.innerHTML=`
  <form id="bsForm">
    <div class="bsTop"><h2 id="bsTitle">设置</h2><button type="button" id="bsClose" aria-label="关闭设置">×</button></div>
    <div class="bsBody">
      <div class="scale-row">
        <div><label for="bsSize">界面大小</label> <output id="bsValue" for="bsSize"></output><button type="button" id="bsReset">恢复默认</button></div>
        <div><button type="button" id="bsLess" aria-label="缩小界面">−</button><input id="bsSize" type="range" min="80" max="130" step="5" value="100"><button type="button" id="bsMore" aria-label="放大界面">＋</button></div>
      </div>
      <div class="bsRow bsCutout"><span>刘海屏顶部留白<small>竖屏时至少预留所选高度</small></span><select id="bsNotch"><option value="0">跟随系统</option><option value="24">24 px</option><option value="40">40 px</option><option value="52">52 px</option><option value="60">60 px</option><option value="72">72 px</option></select></div>
      <details id="bsGuide">
        <summary>使用教程<i class="log-caret"></i></summary>
        <dl>
          <dt>连接手机</dt><dd>电脑双击「连接手机.cmd」。首次使用请先按页面提示启用局域网访问。手机连到同一可信网络后扫码，电脑需保持唤醒。</dd>
          <dt>调整显示</dt><dd>拖动上方滑块调整大小。若竖屏顶部被遮挡，可把刘海屏留白调到 52 或 60 px，点「保存设置」。横屏会自动避开系统报告的缺口。</dd>
          <dt>发起任务</dt><dd>在侧栏点工作区旁的加号。点输入框下的模型名和推理强度进行选择，写好任务后点发送箭头。</dd>
          <dt>选择插件</dt><dd>点输入框左下的拼块，选插件或技能，再点「完成」。标签只对下一条消息生效，每次最多选 5 项。</dd>
          <dt>查看进度</dt><dd>输入框上方显示进度和用时。点「执行记录」查看可用的思考摘要和命令，再点某条命令查看输出和退出码。</dd>
          <dt>查看置顶</dt><dd>从左边缘右滑，点「已置顶」查看所有置顶对话。这里不受工作区折叠影响。电脑已有置顶分组时，普通对话的置顶和取消置顶会同步到电脑。</dd>
          <dt>项目改名和进度</dt><dd>点工作区旁的铅笔修改 Codex 项目名，磁盘目录不变。第一次打开项目时会核对进度，也可以在这里重新核对。</dd>
          <dt>管理对话</dt><dd>离开后完成的任务会显示未读。点对话的「···」可置顶、分叉、标记未读或归档。归档和回收站都能恢复对话。</dd>
          <dt>暂停与继续</dt><dd>网页任务可以暂停或停止。继续会根据上下文发起新一轮。桌面发起的任务请在电脑上控制。</dd>
        </dl>
      </details>
      <div id="bsLocation"><span>当前手机地址</span><b id="bsAddress">正在获取…</b></div>
      <div id="bsPC" hidden>
        <section id="bsUpdates" hidden aria-labelledby="bsUpdatesHeading">
          <h3 id="bsUpdatesHeading">CodeInBed 更新</h3>
          <div class="bsRow">
            <span id="bsUpdateSummary" role="status">查看稳定版本和更新记录</span>
            <button type="button" id="bsCheckUpdates" aria-haspopup="dialog">检查更新</button>
          </div>
          <label class="bsRow"><span>自动检查更新<small>在此浏览器打开电脑页面时检查 GitHub Releases。开关立即生效，只提示，不自动安装。</small></span><input id="bsAutoUpdates" type="checkbox" role="switch"></label>
        </section>
        <section id="bsCli">
          <div class="cli-title"><label for="bsCodexPath">Codex 路径</label><button type="button" id="bsDetect">自动检测</button></div>
          <div class="cli-input"><input type="text" dir="ltr" spellcheck="false" autocomplete="off" id="bsCodexPath" placeholder="留空自动检测，或粘贴完整路径"><button type="button" id="bsCheck">验证路径</button></div>
          <p class="bsTip">支持 codex.exe、npm 的 codex.cmd 或安装目录。保存后生效。</p>
          <div id="bsCliStatus" role="status"></div><div id="bsCliFile" dir="ltr"></div>
        </section>
        <h3>手机连接</h3>
        <p class="bsTip" id="bsLocalOnly" hidden>当前仅电脑可用。请打开下方「手机连接页」查看如何启用局域网访问。修改配对方式或端口不会开启网络访问。</p>
        <label class="bsRow"><span>使用 8 位配对码<small id="bsAuthHelp">新设备可扫码或输入配对码。</small></span><input id="bsPin" type="checkbox" role="switch"></label>
        <label class="bsRow"><span>记住已配对的手机<small>关闭后，重启服务需要重新连接。</small></span><input id="bsRemember" type="checkbox" role="switch"></label>
        <label class="bsRow" id="bsRotateRow"><span>每次打开快捷方式刷新配对码</span><input id="bsRotate" type="checkbox" role="switch"></label>
        <div class="bsRow"><a href="/connect" target="_blank" rel="noopener">打开手机连接页 ↗</a><button type="button" id="bsForget">解除配对</button></div>
        <h3>启动和端口</h3>
        <label class="bsRow"><span>双击快捷方式打开</span><select id="bsStart"><option value="connect">手机连接页</option><option value="chat">对话页</option></select></label>
        <label class="bsRow"><span>首选端口<small>默认 47831，保存后立即切换。</small></span><input id="bsPort" type="number" inputmode="numeric" min="1024" max="65535" required></label>
        <label class="bsRow"><span>占用时自动换端口<small>依次尝试后面的端口，下次启动仍优先使用指定端口。</small></span><input id="bsAuto" type="checkbox" role="switch"></label>
      </div>
      <h3>此浏览器</h3>
      <label class="bsRow"><span>回车键操作</span><select id="bsEnter"><option value="auto">电脑发送，手机换行</option><option value="send">发送消息</option><option value="newline">换行</option></select></label>
      <label class="bsRow"><span>自动跟随新回复</span><input id="bsFollow" type="checkbox" role="switch"></label>
      <label class="bsRow" id="bsRestoreRow" hidden><span>恢复草稿和阅读位置<small>电脑记住此手机时，草稿和插件选择在本机保留 7 天。关闭并保存会清除本机恢复记录。</small></span><input id="bsRestore" type="checkbox" role="switch"></label>
      <p class="bsTip" id="bsPhoneNote" hidden>配对方式和端口由电脑端管理。更换浏览器后可能需要重新连接。</p>
    </div>
    <div class="bsBottom"><span id="bsNote" role="status"></span><button type="submit" id="bsSave">保存设置</button></div>
  </form>`;
document.body.append(dialog);
let info,cliRev=0,recheckCodex=false;
function showCli(data,prefix='当前使用'){
  $('bsCliStatus').classList.toggle('problem',!data?.ok);
  $('bsCliStatus').textContent=data?.ok?prefix+' · '+data.source+' · v'+data.version:data?.error||'还未检测 Codex CLI';
  $('bsCliFile').textContent=data?.file||'';
}
async function checkCli(auto){
  if(!info?.onPC)return;
  const rev=++cliRev;recheckCodex=true;
  $('bsCliStatus').textContent='正在检测 Codex CLI…';$('bsCliFile').textContent='';
  const value=auto?'':$('bsCodexPath').value.trim();
  try{
    const result=await api('/api/local/codex-check',{codexPath:value});
    if(rev!==cliRev)return;
    if(auto)$('bsCodexPath').value='';
    recheckCodex=true;showCli(result,'验证通过，保存后使用');
  }catch(e){if(rev===cliRev)showCli({error:e.message});}
}
$('bsCheck').onclick=()=>checkCli(false);
$('bsDetect').onclick=()=>checkCli(true);
$('bsCodexPath').oninput=()=>{cliRev++;recheckCodex=true;$('bsCliFile').textContent='';$('bsCliStatus').textContent='保存时会验证路径';};

const pref=key=>{try{return localStorage.getItem('bedside.'+key);}catch{return null;}};
const syncEnter=picker($('bsEnter'),'回车键操作');
const syncStart=picker($('bsStart'),'启动时打开');
const syncNotch=picker($('bsNotch'),'竖屏顶部留白',{width:195});
function applyNotch(value){
  const px=[24,40,52,60,72].includes(Number(value))?Number(value):0;
  $('bsNotch').value=String(px);syncNotch();
  document.documentElement.style.setProperty('--notch-min',px+'px');
  window.dispatchEvent(new Event('bedside:scale'));
}
$('bsNotch').onchange=()=>applyNotch($('bsNotch').value);
applyNotch(pref('notch'));
const savedSize=()=>Number(pref('scale'))||100;
function applySize(value){
  const size=Math.min(130,Math.max(80,Math.round(value/5)*5));
  $('bsSize').value=size;
  $('bsValue').textContent=size+'%';
  $('bsLess').disabled=size<=80;$('bsMore').disabled=size>=130;
  document.documentElement.style.fontSize=16*size/100+'px';
  document.documentElement.toggleAttribute('data-large',size>110);
  window.dispatchEvent(new Event('bedside:scale'));
}
applySize(savedSize());
$('bsLess').onclick=()=>applySize(Number($('bsSize').value)-5);
$('bsMore').onclick=()=>applySize(Number($('bsSize').value)+5);
$('bsReset').onclick=()=>applySize(100);
$('bsSize').oninput=e=>applySize(Number(e.target.value));
dialog.addEventListener('close',()=>{closeBox();applySize(savedSize());applyNotch(pref('notch'));});
async function api(url,data){
  const res=await fetch(url,data?{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':info.csrf},body:JSON.stringify(data)}:{});
  const value=await res.json();
  if(!res.ok)throw Error(value.error||'保存失败');
  return value;
}
function authMode(){
  $('bsRotateRow').hidden=!$('bsPin').checked;
  $('bsAuthHelp').textContent=$('bsPin').checked?'新手机可以扫码或输入配对码。':'免输码。新手机点「申请连接」，电脑上点一次允许。';
}
$('bsPin').onchange=authMode;
$('bsClose').onclick=()=>dialog.close();
dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close();});
$('settingsBtn').onclick=async()=>{
  window.dispatchEvent(new Event('bedside:close-drawer'));
  $('bsNote').textContent='';$('bsSave').disabled=true;
  $('bsEnter').value=pref('enterMode')||'auto';$('bsFollow').checked=pref('follow')!=='no';
  $('bsRestoreRow').hidden=pc;$('bsRestore').checked=pref('restore')!=='no';
  $('bsPort').disabled=!pc;$('bsPhoneNote').hidden=pc;
  syncEnter();closeBox();$('bsGuide').open=false;dialog.showModal();dialog.querySelector('.bsBody').scrollTop=0;
  try{
    info=await api('/api/settings');
    $('bsAddress').textContent=info.lan===false?'仅电脑可用':info.address;
    $('bsPC').hidden=!info.onPC;$('bsPort').disabled=!info.onPC;
    if(info.onPC){
      $('bsLocalOnly').hidden=!!info.lan;
      const s=info.settings;
      cliRev++;recheckCodex=false;$('bsCodexPath').value=s.codexPath||'';showCli(info.codex);
      $('bsPin').checked=s.pairCode;$('bsRemember').checked=s.remember;
      $('bsRotate').checked=s.renewOnOpen;
      $('bsAuto').checked=s.autoPort;$('bsPort').value=s.preferredPort;
      $('bsStart').value=s.startPage;syncStart();authMode();
      $('bsNote').textContent=info.warning||(info.port!==s.preferredPort?'首选端口被占用，目前使用 '+info.port:'');
    }
    $('bsSave').disabled=false;
  }catch(e){$('bsNote').textContent=e.message;}
};
$('bsForget').onclick=async()=>{
  if(!await confirmAction('解除手机配对？','手机需要重新连接才能继续使用。','解除配对',true))return;
  try{await api('/api/local/forget',{});$('bsNote').textContent='已解除手机配对';window.dispatchEvent(new Event('bedside:settings'));}
  catch(e){$('bsNote').textContent=e.message;}
};
$('bsForm').onsubmit=async e=>{
  e.preventDefault();
  if(!info)return;
  $('bsSave').disabled=true;$('bsNote').textContent='正在保存…';
  try{
    let result;
    if(info.onPC){
      const cliChange=recheckCodex||$('bsCodexPath').value.trim()!==(info.settings.codexPath||'');
      const selection=cliChange?{codexPath:$('bsCodexPath').value.trim(),recheckCodex:true}:{};
      result=await api('/api/local/settings',{...selection,pairCode:$('bsPin').checked,remember:$('bsRemember').checked,
        renewOnOpen:$('bsRotate').checked,preferredPort:Number($('bsPort').value),autoPort:$('bsAuto').checked,startPage:$('bsStart').value});
    }
    localStorage.setItem('bedside.notch',$('bsNotch').value);
    localStorage.setItem('bedside.scale',$('bsSize').value);
    localStorage.setItem('bedside.enterMode',$('bsEnter').value);
    localStorage.setItem('bedside.follow',$('bsFollow').checked?'yes':'no');
    if(!info.onPC&&$('bsRestore').checked!==(pref('restore')!=='no')){
      localStorage.setItem('bedside.restore',$('bsRestore').checked?'yes':'no');
      window.dispatchEvent(new Event('bedside:restore'));
    }
    if(result&&result.port!==Number(location.port)){
      if(document.getElementById('composer')){
        dialog.close();
        window.dispatchEvent(new CustomEvent('bedside:port',{detail:{port:result.port}}));
        return;
      }
      const url=new URL(location.href);url.port=String(result.port);
      location.replace(url.href);return;
    }
    $('bsNote').textContent=result?.warning||'已保存';
    window.dispatchEvent(new Event('bedside:settings'));
    if(!result?.warning)setTimeout(()=>dialog.close(),420);
  }catch(e){$('bsNote').textContent=e.message;}
  finally{$('bsSave').disabled=false;}
};
if(pc){
  // Keep the PC-only update module independent of Codex startup and mobile pairing.
  import('./updates.js').catch(()=>{});
  const prompt=document.createElement('aside');
  prompt.id='bsApproval';prompt.hidden=true;
  prompt.innerHTML='<strong>新手机申请连接</strong><p></p><small>允许后，该浏览器可查看对话和操作项目，原设备会断开。</small><div><button type="button">拒绝</button><button type="button">允许连接</button></div>';
  document.body.append(prompt);
  let req,token='',pending=false;
  async function check(){
    if(document.hidden||pending)return;
    try{
      const state=await api('/api/local/requests');
      token=state.csrf;req=state.requests[0];
      prompt.hidden=!req;
      if(req)prompt.querySelector('p').textContent=req.device+' · '+req.ip;
    }catch{prompt.hidden=true;}
  }
  prompt.querySelectorAll('button').forEach((btn,i)=>btn.onclick=async()=>{
    if(!req||pending)return;
    pending=true;
    try{await fetch('/api/local/decide',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':token},body:JSON.stringify({id:req.id,allow:!!i})});}
    finally{pending=false;prompt.hidden=true;check();}
  });
  check();setInterval(check,3500);document.addEventListener('visibilitychange',check);
}
