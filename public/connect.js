const $=id=>document.getElementById(id);
let current, pending=false, stopped=false, stamp=0, mode='lan', firstLoad=true;
const selection={lan:'',remote:''};
let optionKey='';
async function load(path,body){
  const res=await fetch('/api/local/'+path,body?{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':current.csrf},body:JSON.stringify(body)}:{});
  const data=await res.json();
  if(!res.ok)throw Error(data.error||'操作失败，请稍后重试。');
  return data;
}
function clearPin(){
  $('pin').textContent='––––––––';
  document.querySelector('.qrFrame').hidden=true;
  document.querySelector('.codeBox').hidden=true;
  $('qr').hidden=true;
  $('qr').removeAttribute('src');
  $('remaining').textContent='';
}
function countdown(){
  if(!current?.lan||!current.code||stopped)return;
  const secs=Math.max(0,Math.ceil((current.expires-Date.now())/1000));
  if(!secs){clearPin();$('notice').textContent='配对码已过期，请刷新配对码。';return;}
  $('remaining').textContent=[Math.floor(secs/60),secs%60].map(n=>String(n).padStart(2,'0')).join(':')+' 后过期';
}
function networkError(text=''){
  $('networkError').hidden=!text;
  $('networkError').textContent=text;
}
function modeButtons(){
  for(const key of ['lan','remote']){
    const tab=$(key+'Tab');
    tab.setAttribute?.('aria-pressed',String(key===mode));
    tab.disabled=pending||stopped;
  }
}
function networkControls(data){
  const net=data?.networks;
  $('networkPanel').hidden=!net;
  if(!net)return;
  modeButtons();
  $('lanDot').hidden=!net.lanIp;
  $('remoteDot').hidden=!net.remoteIp;
  const remote=mode==='remote';
  const active=remote?net.remoteIp:net.lanIp;
  const configured=remote?net.configuredRemote:net.configuredLan;
  const choices=net[mode]||[];
  const select=$('networkChoice');
  // Refresh the options only when a network changed. Keep the user's pending
  // choice independent for each mode while the pairing code refreshes.
  const key=JSON.stringify([mode,choices,active]);
  if(key!==optionKey){
    optionKey=key;
    const options=choices.map(n=>{
      const option=document.createElement('option');
      option.value=n.address;
      option.textContent=n.name+' · '+n.address+(n.address===active?'（使用中）':'');
      return option;
    });
    select.replaceChildren(...options);
    if(!choices.some(c=>c.address===selection[mode]))selection[mode]='';
    select.value=selection[mode]||[active,configured].find(ip=>choices.some(c=>c.address===ip))||choices[0]?.address||'';
  }
  const selected=select.value;
  const unavailable=pending||stopped||net.localOnly;
  const changing=!!active&&selected!==active;
  $('networkLabel').textContent=remote?'Tailscale 私网':active?'局域网网卡':'选择家庭网卡';
  $('detectNetwork').disabled=pending||stopped;
  select.hidden=!choices.length;
  select.disabled=unavailable||!choices.length;
  select.title=select.selectedOptions?.[0]?.textContent||'';
  $('applyNetwork').hidden=!choices.length||!!active&&!changing;
  $('applyNetwork').textContent=changing?'切换网卡':remote?'开启远程':'开启局域网';
  $('applyNetwork').disabled=unavailable||!selected||selected===active;
  $('disableNetwork').hidden=!active&&!configured;
  $('disableNetwork').disabled=unavailable;
  $('disableNetwork').textContent=active?'关闭':'取消配置';
  $('disableNetwork').title=remote?'关闭 Tailscale 远程访问':'关闭局域网访问';
  $('tailscaleHelp').hidden=!remote||!!choices.length||!!net.localOnly;
  let hint='';
  if(net.localOnly)hint='当前以仅本机模式启动。请停止服务，再用桌面快捷方式正常启动。';
  else if(!choices.length)hint=remote?'没有检测到已连接的 Tailscale 网卡。':'没有检测到可用的家庭网卡。请连接 Wi-Fi 或插入网线，然后重新检测。';
  else if(!active||changing)hint=remote?'仅在可信的 Tailscale 私网开启。局域网和远程访问可同时使用。':'仅在可信的家庭网络开启。请勿选择公共 Wi-Fi 或代理网卡。';
  else if(remote)hint='手机和电脑需连接同一个 Tailscale 私网。';
  else hint='换到公共网络前，请先关闭局域网访问。';
  if(configured&&!active&&!net.localOnly)hint='原地址 '+configured+' 当前不可用。'+hint;
  $('networkHint').textContent=hint;
}
function show(data){
  current=data;
  const remote=mode==='remote';
  networkControls(data);
  $('lanCommand').textContent=(data.bundledNode?'.\\bin\\node.exe':'node')+' manage.mjs lan';
  $('cliWarning').hidden=data.codex?.ok!==false;
  $('cliWarning').textContent=data.codex?.ok===false?'未找到可用的 Codex CLI。请点右上角「设置」检查 Codex 路径。':'';
  const pin=!!data.pairCode;
  const otherActive=remote?data.networks?.lanIp:data.networks?.remoteIp;
  $('address').textContent=data.lan?data.address:otherActive?(remote?'局域网仍可使用':'远程访问仍可使用'):'仅本机可用';
  $('deviceStatus').textContent=!data.lan?(remote?'远程未启用':'局域网未启用'):data.paired?'已有手机配对':pin?'等待配对':'免码申请';
  $('deviceStatus').setAttribute?.('data-enabled',String(!!data.lan));
  $('intro').textContent=data.lan?'用手机连接这台电脑，随时和 Codex 对话。':'在家选局域网，出门选 Tailscale 远程访问。两种方式可以同时开启。';
  $('lanHelp').hidden=!!data.lan||remote||!!data.networks?.localOnly;
  $('pairSteps').hidden=!data.lan;
  const portWarning=data.settings?.preferredPort&&data.port!==data.settings.preferredPort?'首选端口被占用，已改用 '+data.port+'。':'';
  $('netWarning').textContent=data.networks?.warning||data.warning||portWarning;
  $('netWarning').hidden=!$('netWarning').textContent;
  $('refreshPin').disabled=$('refreshPin').hidden=!data.lan||!pin;
  $('networkStep').textContent=remote?'让手机和电脑连接同一个 Tailscale 私网。':'让手机和电脑连接同一个家庭网络。';
  $('scanHelp').textContent=pin?'扫码即可自动配对，已配对的手机可直接打开网址。':'手机扫码或打开网址，点击「申请连接」。';
  $('pairHelp').textContent=pin?'首次手动访问时，输入电脑上的 8 位配对码。':'在电脑上核对设备并点「允许连接」。';
  $('notice').textContent=!data.lan?'':
    !pin?'配对码已关闭。只有在电脑上允许的新设备才能访问。':
    data.paired?(data.code?'已配对的手机可直接访问。配对新手机后，旧手机将断开。':'配对成功，使用原浏览器即可直接访问。'):
    data.code?'二维码和配对码仅可使用一次。':'请点击上方按钮获取新的配对码。';
  if(!data.lan||!data.qr){clearPin();return;}
  document.querySelector('.qrFrame').hidden=false;
  document.querySelector('.codeBox').hidden=!pin||!data.code;
  if($('qr').getAttribute('src')!==data.qr)$('qr').src=data.qr;
  $('qr').hidden=false;
  $('pin').textContent=data.code||'––––––––';
  $('remaining').textContent=data.code?'':data.paired?'已使用':'已失效';
  countdown();
}
function disconnected(status,notice){
  current=null;
  clearPin();
  $('deviceStatus').textContent=status;
  $('deviceStatus').setAttribute?.('data-enabled','false');
  $('address').textContent='';
  $('refreshPin').hidden=$('refreshPin').disabled=true;
  $('pairSteps').hidden=$('netWarning').hidden=$('networkPanel').hidden=true;
  $('notice').textContent=notice;
}
async function poll(){
  if(stopped||pending||document.hidden)return;
  const turn=++stamp;
  try{
    const data=await load('pairing?mode='+mode);
    if(turn!==stamp)return;
    const preferRemote=firstLoad&&mode==='lan'&&!data.networks?.lanIp&&data.networks?.remoteIp;
    firstLoad=false;
    if(preferRemote){mode='remote';return poll();}
    show(data);
  }catch{if(turn===stamp)disconnected('服务未连接','请双击「启动CodeInBed.cmd」重新启动。');}
}
function switchMode(next){
  if(pending||stopped||next===mode)return;
  mode=next;firstLoad=false;stamp++;
  clearPin();networkError();modeButtons();
  $('address').textContent='正在获取访问地址…';
  $('deviceStatus').textContent='正在检测';
  $('notice').textContent='';
  $('refreshPin').hidden=$('lanHelp').hidden=$('pairSteps').hidden=$('netWarning').hidden=true;
  if(current){
    current={...current,lan:false,code:'',qr:''};
    networkControls(current);
  }
  return poll();
}
async function act(action,body={}){
  if(pending||stopped||!current)return;
  pending=true;stamp++;networkError();
  $('refreshPin').disabled=$('stopService').disabled=true;
  networkControls(current);
  try{
    const result=await load(action,body);
    if(action==='stop'){
      stopped=true;disconnected('已停止','服务已关闭。双击「启动CodeInBed.cmd」即可再次启动。');
      $('enterChat').removeAttribute('href');$('enterChat').textContent='服务已停止';
      return;
    }
    if(action==='network'){
      selection[mode]='';optionKey='';
      clearPin();
      $('address').textContent='正在更新访问地址…';
      if(result.localUrl&&result.port&&Number(result.port)!==Number(current.port)){
        stopped=true;
        location.replace(result.localUrl+'connect');
        return;
      }
    }
    show(await load('pairing?mode='+mode));
  }catch(e){
    const text=e instanceof TypeError?'暂时无法连接服务，请检查电脑上的 CodeInBed 是否仍在运行。':e.message;
    if(action==='network')networkError(text);
    else $('notice').textContent=text;
  }finally{
    pending=false;$('stopService').disabled=stopped;
    $('refreshPin').disabled=stopped||!current?.lan||!current?.pairCode;
    if(current)networkControls(current);
  }
}
$('lanTab').onclick=()=>switchMode('lan');
$('remoteTab').onclick=()=>switchMode('remote');
$('networkChoice').onchange=()=>{
  selection[mode]=$('networkChoice').value;
  networkError();networkControls(current);
};
$('detectNetwork').onclick=()=>{networkError();return poll();};
$('applyNetwork').onclick=()=>{
  const address=$('networkChoice').value;
  if(address&&current?.networks?.[mode]?.some(n=>n.address===address))return act('network',{mode,address});
};
$('disableNetwork').onclick=()=>act('network',{mode,address:''});
$('refreshPin').onclick=()=>act('renew',{mode});
$('stopService').onclick=()=>{if(confirm('停止后，手机将无法访问这台电脑。确定停止 CodeInBed 吗？'))act('stop');};
window.addEventListener('bedside:settings',poll);
document.addEventListener('visibilitychange',poll);
setInterval(countdown,1000);
setInterval(poll,4000);
poll();
