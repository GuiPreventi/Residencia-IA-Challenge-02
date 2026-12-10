import {spawn} from 'node:child_process';
import path from 'node:path';
import {projectRoot,pythonExecutable} from './config.mjs';
const unavailable=()=>Object.assign(new Error('Não foi possível conversar com o Agente 1. Verifique se o servidor local de IA está disponível e inicie uma nova conversa.'),{status:503});

export function createAgentWorker(){
  const configured=Number(process.env.AGENT1_TIMEOUT_SECONDS||900);
  const timeout=Number.isFinite(configured)?Math.max(30,Math.min(3600,configured))*1000:900000;
  const names=['PATH','Path','SystemRoot','SYSTEMROOT','TEMP','TMP','LOCAL_MODEL','LLM_BACKEND','OPENAI_BASE_URL','OLLAMA_URL','CONTEXTO_LOCAL','AGENT1_LOG_AVALIADOR'];
  const env=Object.fromEntries(names.filter(name=>process.env[name]!==undefined).map(name=>[name,process.env[name]]));
  Object.assign(env,{PYTHONIOENCODING:'utf-8',PYTHONUNBUFFERED:'1'});
  const child=spawn(pythonExecutable(),[path.join(projectRoot,'backend/agent1_worker.py')],{cwd:projectRoot,env,windowsHide:true,stdio:['pipe','pipe','pipe']});
  let buffer='',errBuffer='',pending=null,stopped=false;
  function stop(reason){if(stopped)return;stopped=true;child.stdin.end();child.kill();if(pending){clearTimeout(pending.timer);pending.reject(reason?.status?reason:unavailable());pending=null;}}
  child.on('error',stop);child.on('close',stop);child.stdin.on('error',stop);
  child.stderr.setEncoding('utf8');
  child.stderr.on('data',chunk=>{
    errBuffer+=chunk;if(errBuffer.length>64*1024)errBuffer=errBuffer.slice(-32*1024);
    let end;
    while((end=errBuffer.indexOf('\n'))>=0){const line=errBuffer.slice(0,end).replace(/\r$/,'');errBuffer=errBuffer.slice(end+1);if(line.startsWith('[AFD-TIMER]'))console.log(line);}
  });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data',chunk=>{
    buffer+=chunk;if(buffer.length>2*1024*1024){stop();return;}
    let end;
    while((end=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,end);buffer=buffer.slice(end+1);if(!pending)continue;const current=pending;pending=null;clearTimeout(current.timer);
      try{const result=JSON.parse(line);if(!result.ok)throw Error();current.resolve(result);}catch{current.reject(unavailable());stop();}
    }
  });
  return {stop,call(command){
    if(stopped)return Promise.reject(unavailable());
    if(pending)return Promise.reject(Object.assign(new Error('Aguarde a resposta anterior.'),{status:409}));
    return new Promise((resolve,reject)=>{const timer=setTimeout(()=>stop(Object.assign(new Error('O modelo de IA excedeu o tempo limite para responder. Verifique os recursos do servidor e inicie uma nova conversa.'),{status:504})),timeout);pending={resolve,reject,timer};child.stdin.write(JSON.stringify(command)+'\n');});
  }};
}
