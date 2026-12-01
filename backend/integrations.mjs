import { spawn } from 'node:child_process';
import path from 'node:path';
import { projectRoot, pythonExecutable } from './config.mjs';
import { ApiError } from './api.mjs';

export function pythonBridge(payload) {
  return new Promise((resolve,reject) => {
    const child=spawn(pythonExecutable(),[path.join(projectRoot,'backend/bridge.py')],{cwd:projectRoot,windowsHide:true,env:{...process.env,HF_HOME:path.join(projectRoot,'.runtime','huggingface'),PYTHONIOENCODING:'utf-8'}});
    let output=''; let size=0;
    const timer=setTimeout(()=>{child.kill();reject(new ApiError(504,'O serviço de análise excedeu o tempo limite.'));},300000);
    child.stdout.on('data',chunk=>{size+=chunk.length;if(size>24*1024*1024){child.kill();return;}output+=chunk;});
    child.stderr.on('data',()=>{}); // Dependency diagnostics must not leak account or health data.
    child.on('error',()=>{clearTimeout(timer);reject(new ApiError(503,'Python não disponível. Configure PYTHON_EXECUTABLE e instale as dependências do backend.'));});
    child.on('close',code=>{clearTimeout(timer);try {const data=JSON.parse(output);if(code||data.error)reject(new ApiError(503,data.error||'Serviço de análise indisponível.'));else resolve(data);}catch {reject(new ApiError(503,'O serviço Python não respondeu corretamente. Verifique as dependências locais.'));}});
    child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify(payload));
  });
}

export async function chart(history, individual=false) {
  try {
    const url=new URL('/graficos/evolucao-score',process.env.GRAFICOS_API_URL||'http://127.0.0.1:8000');
    const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({historico:history,escopo:individual?'individual':'grupo'}),signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw Error();const data=await response.json();
    if(!Object.hasOwn(data,'grafico_b64'))throw Error();
    if(data.grafico_b64!==null&&(!/^[A-Za-z0-9+/]+=*$/.test(data.grafico_b64)||!Buffer.from(data.grafico_b64,'base64').subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))))throw Error();
    return data.grafico_b64;
  } catch { throw new ApiError(503,'A API de gráficos está indisponível ou respondeu incorretamente. Inicie a API antes de gerar a análise.'); }
}
