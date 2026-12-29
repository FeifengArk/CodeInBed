const $=id=>document.getElementById(id);
let current, pending=false, stopped=false, stamp=0;
async function load(path,post=false){
  const res=await fetch('/api/local/'+path,post?{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':current.csrf},body:'{}'}:{});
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
function show(data){
  current=data;
  $('lanCommand').textContent=(data.bundledNode?'.\\bin\\node.exe':'node')+' manage.mjs lan';
  $('cliWarning').hidden=data.codex?.ok!==false;
  $('cliWarning').textContent=data.codex?.ok===false?'未找到可用的 Codex CLI。请点右上角「设置」检查 Codex 路径。':'';
  const pin=!!data.pairCode;
  $('address').textContent=data.lan?data.address:'仅本机可用';
  $('deviceStatus').textContent=!data.lan?'局域网未启用':data.paired?'已有手机配对':pin?'等待配对':'免码申请';
  $('intro').textContent=data.lan?'用手机连接这台电脑，随时和 Codex 对话。':'可以直接在电脑上对话。需要手机连接时，再启用局域网访问。';
  $('lanHelp').hidden=!!data.lan;
  $('pairSteps').hidden=!data.lan;
  $('netWarning').hidden=!data.warning&&data.port===data.settings.preferredPort;
  $('netWarning').textContent=data.warning||'首选端口被占用，已改用 '+data.port+'。';
  $('refreshPin').disabled=$('refreshPin').hidden=!data.lan||!pin;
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
  $('address').textContent='';
  $('refreshPin').hidden=$('refreshPin').disabled=true;
  // Local setup asks users to stop the service before choosing an address.
  // Keep those instructions readable after they click Stop.
  $('pairSteps').hidden=$('netWarning').hidden=true;
  $('notice').textContent=notice;
}
async function poll(){
  if(stopped||pending||document.hidden)return;
  const turn=++stamp;
  try{const data=await load('pairing');if(turn===stamp)show(data);}
  catch{if(turn===stamp)disconnected('服务未连接','请双击「启动CodeInBed.cmd」重新启动。');}
}
async function act(action){
  if(pending||stopped||!current)return;
  pending=true;stamp++;
  $('refreshPin').disabled=$('stopService').disabled=true;
  try{
    await load(action,true);
    if(action==='stop'){
      stopped=true;disconnected('已停止','服务已关闭。双击「启动CodeInBed.cmd」即可再次启动。');
      $('enterChat').removeAttribute('href');$('enterChat').textContent='服务已停止';
    }else show(await load('pairing'));
  }catch(e){$('notice').textContent=e.message;}
  finally{pending=false;$('stopService').disabled=stopped;$('refreshPin').disabled=stopped||!current?.lan;}
}
$('refreshPin').onclick=()=>act('renew');
$('stopService').onclick=()=>{if(confirm('停止后，手机将无法访问这台电脑。确定停止 CodeInBed 吗？'))act('stop');};
window.addEventListener('bedside:settings',poll);
document.addEventListener('visibilitychange',poll);
setInterval(countdown,1000);
setInterval(poll,4000);
poll();
