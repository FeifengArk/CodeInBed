import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const helper=fileURLToPath(new URL('./desktop-guide.ps1',import.meta.url));

// The helper gets no executable arguments from the browser. Its sole action is
// InvokePattern on Codex's verified Steer button, after a second server check.
export async function invokeDesktopGuide(request,canInvoke) {
  if(process.platform!=='win32'||!process.env.SystemRoot)return 'unavailable';
  const shell=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const child=spawn(shell,['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',helper],
    {windowsHide:true,stdio:['pipe','pipe','ignore']});
  const lines=createInterface({input:child.stdout,crlfDelay:Infinity});
  const timer=setTimeout(()=>child.kill(),28000);
  child.on('error',()=>lines.close());
  child.stdin.on('error',()=>lines.close());
  let sent=false;
  try{
    child.stdin.write(JSON.stringify(request)+'\n');
    for await(const line of lines){
      if(line==='ready'&&!sent){
        if(!await canInvoke()||child.killed)return 'changed';
        sent=true;
        child.stdin.write('go\n');
      }else if(line==='invoked'&&sent)return 'invoked';
      else if(['unavailable','unmatched','changed'].includes(line))return line;
      else return 'unavailable';
    }
    return sent?'unknown':'unavailable';
  }finally{
    clearTimeout(timer);
    lines.close();child.stdin.end();
    if(child.exitCode===null)child.kill();
  }
}
