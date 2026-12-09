import fs from 'node:fs';
import path from 'node:path';
import {projectRoot} from './config.mjs';

export function agent1Runtime(){
  // No Mac (Apple Silicon) o modelo roda na GPU pelo Metal; no Windows continua na CPU. AGENT1_GPU_LAYERS sobrescreve.
  const gpuLayers=process.env.AGENT1_GPU_LAYERS||(process.platform==='darwin'?'99':'0');
  const executable=process.env.LLAMA_SERVER_EXECUTABLE||path.join(projectRoot,'.runtime','llama','llama-server.exe');
  const model=process.env.AGENT1_MODEL_PATH||path.join(projectRoot,'.runtime','models','Ternary-Bonsai-2.5-27B-Q2_0.gguf');
  const base=new URL(process.env.OPENAI_BASE_URL||'http://127.0.0.1:8080/v1');
  const local=['localhost','127.0.0.1','[::1]'].includes(base.hostname);
  return {ready:local&&fs.existsSync(executable)&&fs.existsSync(model),executable,base,
    args:['--model',model,'--alias',process.env.LOCAL_MODEL||'bonsai','--host','127.0.0.1','--port',base.port||'8080',
      '--ctx-size',process.env.CONTEXTO_LOCAL||'12288','--parallel','1','--batch-size','256','--ubatch-size','128','--threads','4','--n-gpu-layers',gpuLayers,'--jinja','--no-webui','--log-disable']};
}
