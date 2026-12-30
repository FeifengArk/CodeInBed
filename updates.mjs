import {Buffer} from 'node:buffer';

export const currentVersion = '1.2.0';
const repo = 'FeifengArk/CodeInBed';
const releases = 'https://github.com/' + repo + '/releases';
const api = 'https://api.github.com/repos/' + repo + '/releases?per_page=100';
const versionTag = /^v(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5}))?$/;
const kinds = [['setup','setup.exe'],['zip','windows.zip']];
const hash = /^sha256:([0-9a-f]{64})$/i;
const clean = (value, limit) => typeof value === 'string'
  ? value.slice(0, limit).replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').trim() : '';
const normalize = tag => tag.slice(1).split('.').length === 2 ? tag.slice(1) + '.0' : tag.slice(1);
function compare(a,b) {
  const left=a.split('.').map(Number), right=b.split('.').map(Number);
  return left[0]-right[0] || left[1]-right[1] || left[2]-right[2];
}
function release(tag,title,notes,date,assets) {
  return {tag,version:normalize(tag),title:clean(title,180)||tag,notes:clean(notes,16000),
    url:releases+'/tag/'+tag,publishedAt:Number.isFinite(Date.parse(date))?new Date(date).toISOString():'',assets};
}
function asset(tag,kind,name,digest,size) {
  const sha256=typeof digest==='string' && hash.exec(digest)?.[1];
  return sha256 ? {kind,name,sha256:sha256.toLowerCase(),size,url:releases+'/download/'+tag+'/'+name} : null;
}
function apiHistory(rows) {
  if(!Array.isArray(rows))throw Error('Invalid releases response');
  const history=[];
  for(const row of rows.slice(0,100)){
    const tag=row?.tag_name;
    if(typeof tag!=='string'||!versionTag.test(tag)||row.draft!==false||row.prerelease!==false||
       row.html_url!==releases+'/tag/'+tag||!row.published_at||!Number.isFinite(Date.parse(row.published_at)))continue;
    const assets=[];
    for(const [kind,suffix] of kinds){
      const name='CodeInBed-'+tag+'-'+suffix;
      const matches=Array.isArray(row.assets)?row.assets.filter(a=>a?.name===name):[];
      if(matches.length!==1)continue;
      const a=matches[0];
      if(a.state!=='uploaded'||!Number.isSafeInteger(a.size)||a.size<1||
         a.browser_download_url!==releases+'/download/'+tag+'/'+name)continue;
      const valid=asset(tag,kind,name,a.digest,a.size);
      if(valid)assets.push(valid);
    }
    history.push(release(tag,row.name,row.body,row.published_at,assets));
  }
  return history.sort((a,b)=>compare(b.version,a.version));
}

async function text(response,limit) {
  if(!response.ok||!response.body||Number(response.headers.get('content-length'))>limit)throw Error('Unavailable');
  const parts=[];let size=0;
  for await(const chunk of response.body){
    size+=chunk.length;
    if(size>limit)throw Error('Response too large');
    parts.push(chunk);
  }
  return Buffer.concat(parts).toString('utf8');
}
function get(url,signal,options={}) {
  return fetch(url,{signal,redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',
    headers:{'User-Agent':'CodeInBed','Accept':url===api?'application/vnd.github+json':'*/*'},...options});
}

// Public fallback for anonymous GitHub API rate limits. Only GitHub's latest
// redirect can select an update. Atom supplies plain-text history, never links
// to downloads. Asset hashes come from GitHub's own expanded assets list.
function decode(s) {
  return s.replace(/&(amp|lt|gt|quot|apos|#39|#x27);/gi,(_,key)=>
    ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",'#39':"'",'#x27':"'"})[key.toLowerCase()]);
}
function readFeed(xml,latest) {
  const rows=[];
  for(const entry of xml.split('<entry>').slice(1,101)){
    const part=entry.split('</entry>')[0];
    const url=/<link\s+[^>]*\bhref="([^"]+)"/.exec(part)?.[1];
    if(!url?.startsWith(releases+'/tag/'))continue;
    const tag=url.slice((releases+'/tag/').length);
    if(!versionTag.test(tag)||compare(normalize(tag),normalize(latest))>0)continue;
    const title=decode(/<title>([\s\S]*?)<\/title>/.exec(part)?.[1]||'');
    const date=/<updated>([^<]+)<\/updated>/.exec(part)?.[1];
    const html=decode(/<content type="html">([\s\S]*?)<\/content>/.exec(part)?.[1]||'');
    const notes=decode(html.replace(/<li>/gi,'• ').replace(/<[^>]{1,4096}>/g,'').replace(/\n{3,}/g,'\n\n'));
    rows.push(release(tag,title,notes,date,[]));
  }
  return rows;
}
function readAssets(markup,tag) {
  const rows=markup.match(/<li\b[^>]*>[\s\S]*?<\/li>/gi)||[], result=[];
  for(const [kind,suffix] of kinds){
    const name='CodeInBed-'+tag+'-'+suffix;
    const href='/'+repo+'/releases/download/'+tag+'/'+name;
    const matches=rows.filter(row=>row.includes('href="'+href+'"'));
    if(matches.length!==1)continue;
    const digests=[...new Set(matches[0].match(/sha256:[a-f0-9]{64}(?![a-z0-9])/gi)||[])];
    if(digests.length!==1)continue;
    const valid=asset(tag,kind,name,digests[0],null);
    if(valid)result.push(valid);
  }
  return result;
}
async function webHistory(signal) {
  const response=await get(releases+'/latest',signal,{redirect:'manual'});
  const target=response.headers.get('location');
  await response.body?.cancel();
  const prefix=releases+'/tag/';
  if(response.status!==302||!target?.startsWith(prefix))throw Error('Invalid redirect');
  const tag=target.slice(prefix.length);
  if(!versionTag.test(tag))throw Error('Invalid release tag');
  const [rows,assets]=await Promise.all([
    get(releases+'.atom',signal).then(r=>text(r,2_000_000)).then(xml=>readFeed(xml,tag)).catch(()=>[]),
    get(releases+'/expanded_assets/'+tag,signal).then(r=>text(r,500_000)).then(s=>readAssets(s,tag)).catch(()=>[])
  ]);
  const latest=rows.find(r=>r.tag===tag)||release(tag,tag,'','',[]);
  latest.assets=assets;
  return [latest,...rows.filter(r=>r.tag!==tag).sort((a,b)=>compare(b.version,a.version))];
}
async function query() {
  let history,source='api';
  try{
    const response=await get(api,AbortSignal.timeout(6500));
    history=apiHistory(JSON.parse(await text(response,5_000_000)));
  }catch{
    source='web';
    history=await webHistory(AbortSignal.timeout(8500));
  }
  const latestVersion=history[0]?.version||null;
  return {currentVersion,latestVersion,available:!!latestVersion&&compare(latestVersion,currentVersion)>0,
    history,source,checkedAt:Date.now()};
}

let pending,lastResult,lastAttempt=0,failure;
export async function getUpdates(force=false) {
  if(pending)return pending;
  const age=Date.now()-lastAttempt;
  const delay=force?15_000:failure?10*60_000:6*60*60_000;
  if(lastAttempt&&age>=0&&age<delay){
    if(failure)throw failure;
    return lastResult;
  }
  lastAttempt=Date.now();
  pending=query().then(data=>{failure=null;lastResult=data;return data;},()=>{
    failure=Object.assign(Error('暂时无法访问 GitHub Releases，请稍后重试。'),{statusCode:503});
    throw failure;
  }).finally(()=>{pending=null;});
  return pending;
}
