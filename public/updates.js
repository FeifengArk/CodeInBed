const $=id=>document.getElementById(id);
const releases='https://github.com/FeifengArk/CodeInBed/releases';
const pref='bedside.autoUpdates', dismissed='bedside.dismissedUpdate';
const auto=$('bsAutoUpdates'),summary=$('bsUpdateSummary'),checkButton=$('bsCheckUpdates');
const styles=document.createElement('link');
styles.rel='stylesheet';styles.href='/updates.css';document.head.append(styles);
const get=key=>{try{return localStorage.getItem(key);}catch{return 'no';}};
function put(key,value){try{localStorage.setItem(key,value);return true;}catch{return false;}}
function node(tag,text,cls){
  const el=document.createElement(tag);
  if(text!=null)el.textContent=text;
  if(cls)el.className=cls;
  return el;
}
function button(text,click,cls){
  const el=node('button',text,cls);el.type='button';el.onclick=click;
  return el;
}
function link(text,href,cls){
  const a=node('a',text,cls);
  a.href=href;a.target='_blank';a.rel='noopener noreferrer';a.referrerPolicy='no-referrer';
  return a;
}
const version=value=>'v'+value.replace(/^(\d+\.\d+)\.0$/,'$1');
const validTag=tag=>typeof tag==='string'&&/^v(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5}))?$/.test(tag);
const dialog=node('dialog');dialog.id='releaseCenter';dialog.setAttribute('aria-labelledby','releaseTitle');
const header=node('div',null,'ru-head'),title=node('h2','软件更新'),close=button('×',()=>dialog.close(),'ru-close');
close.setAttribute('aria-label','关闭更新窗口');title.id='releaseTitle';
header.append(title,close);
const body=node('div',null,'ru-body'),message=node('div',null,'ru-message'),content=node('div');
message.setAttribute('role','status');body.append(message,content);
const footer=node('div',null,'ru-footer');
const refresh=button('重新检查',()=>check(true),'ru-check');
footer.append(link('查看全部 GitHub Releases ↗',releases),refresh);
dialog.append(header,body,footer);document.body.append(dialog);
dialog.addEventListener('click',event=>{
  if(event.target!==dialog)return;
  const r=dialog.getBoundingClientRect();
  if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close();
});

const tip=node('div');tip.id='releaseNotice';tip.hidden=true;tip.setAttribute('role','status');
const headline=node('strong'),details=button('查看更新',()=>show(false),'ru-open');
const dismiss=button('×',()=>{tip.hidden=true;if(result)put(dismissed,result.latestVersion);},'ru-close');
dismiss.setAttribute('aria-label','忽略本次更新提示');
tip.append(headline,details,dismiss);document.body.append(tip);
let result=null,pending=null;
function fileCards(latest) {
  const list=node('div',null,'ru-files');
  if(!validTag(latest.tag))return list;
  for(const a of latest.assets||[]){
    const suffix=a.kind==='setup'?'setup.exe':a.kind==='zip'?'windows.zip':null;
    if(!suffix)continue;
    const name='CodeInBed-'+latest.tag+'-'+suffix;
    const href=releases+'/download/'+latest.tag+'/'+name;
    if(a.name!==name||a.url!==href||!/^([a-f0-9]{64})$/i.test(a.sha256))continue;
    const card=node('div',null,'ru-file'),row=node('div',null,'ru-row');
    const choice=link(a.kind==='setup'?'下载安装版 EXE':'下载便携版 ZIP',href,'ru-download');
    choice.download=name;
    const size=Number.isSafeInteger(a.size)&&a.size>0?' · '+(a.size/1048576).toFixed(1)+' MB':'';
    row.append(choice,node('span','Windows x64'+size));
    const digest=node('code',a.sha256);
    card.append(row,node('small',name),node('small','SHA-256'),digest);
    list.append(card);
  }
  return list;
}
function render(data){
  const now=version(data.currentVersion),latest=data.history[0];
  const label=!latest?'未找到已发布的稳定版':data.available?'发现新版本 '+latest.tag:
    data.currentVersion===data.latestVersion?'已是最新稳定版':'当前版本高于已发布的稳定版';
  summary.textContent=now+' · '+label;
  message.replaceChildren(node('strong',label),node('small','当前版本 '+now+'　·　检查于 '+new Date(data.checkedAt).toLocaleString('zh-CN',{hour12:false})));
  content.replaceChildren();
  if(latest&&data.available){
    const cards=fileCards(latest);
    if(cards.childElementCount){
      content.append(node('p','请选择一个版本下载。浏览器只保存文件，不会自动安装。运行前请核对文件名和 SHA-256。','ru-hint'),cards);
    }else{
      content.append(node('p','暂未找到带有 GitHub SHA-256 校验值的 Windows 安装包。请稍后重新检查。','ru-hint'));
    }
  }
  if(!latest)return;
  content.append(node('h3','更新记录'));
  for(const [i,row] of data.history.entries()){
    if(!validTag(row.tag)||row.url!==releases+'/tag/'+row.tag)continue;
    const box=node('details',null,'ru-release');
    const summary=node('summary'),date=row.publishedAt?new Date(row.publishedAt).toLocaleDateString('zh-CN'):'';
    summary.append(node('b',row.tag),node('span',date));
    const title=node('h4',row.title===row.tag?'':row.title);
    const notes=node('div',row.notes||'此版本未提供更新说明。','ru-notes');
    box.append(summary,title,notes,link('在 GitHub 查看此版本 ↗',row.url));
    box.open=i===0;content.append(box);
  }
}
async function check(force){
  if(pending)return pending;
  if(!force&&!auto.checked)return;
  refresh.disabled=true;
  if(dialog.open)message.textContent='正在检查 GitHub Releases…';
  pending=(async()=>{
    try{
      const response=await fetch('/api/local/updates'+(force?'?check=1':''),{cache:'no-store',signal:AbortSignal.timeout(20000)});
      if(!response.ok)throw Error();
      const data=await response.json();
      render(data);result=data;
      tip.hidden=!data.available||dialog.open||!auto.checked||get(dismissed)===data.latestVersion;
      if(!tip.hidden)headline.textContent='CodeInBed '+version(data.latestVersion)+' 可用';
    }catch{
      summary.textContent='暂时无法检查更新';
      message.textContent='未能连接到 GitHub，请稍后重试。'+(result?'下方保留上次获取的记录。':'');
    }finally{refresh.disabled=false;pending=null;}
  })();
  return pending;
}
function show(force){
  tip.hidden=true;
  if(!dialog.open)dialog.showModal();
  body.scrollTop=0;
  if(force||!result){
    message.textContent='正在检查 GitHub Releases…';
    check(true);
  }
}
checkButton.onclick=()=>show(true);
auto.checked=get(pref)!=='no';
auto.onchange=()=>{
  if(!put(pref,auto.checked?'yes':'no')){
    auto.checked=false;summary.textContent='浏览器无法保存设置，请允许本地存储。';
  }
  if(!auto.checked)tip.hidden=true;
  else check(false);
};
window.addEventListener('storage',event=>{
  if(event.key===pref){auto.checked=get(pref)!=='no';if(!auto.checked)tip.hidden=true;}
  if(event.key===dismissed&&event.newValue===result?.latestVersion)tip.hidden=true;
});
$('bsUpdates').hidden=false;
if(auto.checked)setTimeout(()=>check(false),900);
