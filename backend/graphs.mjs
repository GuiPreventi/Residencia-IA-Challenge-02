import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { projectRoot, pythonExecutable } from './config.mjs';

const url=new URL(process.env.GRAFICOS_API_URL||'http://127.0.0.1:8000');
const cache=path.join(projectRoot,'.runtime','matplotlib');fs.mkdirSync(cache,{recursive:true});
if(!['127.0.0.1','localhost'].includes(url.hostname)) throw Error('GRAFICOS_API_URL aponta para um serviço externo. Inicie esse serviço no ambiente correspondente.');
const child=spawn(pythonExecutable(),['-m','uvicorn','api:app','--app-dir',path.join(projectRoot,'backend/upstream'),'--host','127.0.0.1','--port',url.port||'8000'],{stdio:'inherit',windowsHide:true,env:{...process.env,MPLCONFIGDIR:cache}});
child.on('error',error=>{console.error(error.message);process.exitCode=1;});
child.on('exit',code=>{process.exitCode=code||0;});
process.on('SIGINT',()=>child.kill());process.on('SIGTERM',()=>child.kill());
