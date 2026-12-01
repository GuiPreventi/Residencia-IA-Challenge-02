import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { projectRoot, pythonExecutable } from './config.mjs';

const cache=path.join(projectRoot,'.runtime','huggingface');fs.mkdirSync(cache,{recursive:true});
const workdir=path.resolve(projectRoot,process.env.AGENT_WORKDIR||'backend/upstream');
const child=spawn(pythonExecutable(),[path.join(projectRoot,'backend/index-rag.py'),workdir],{stdio:'inherit',windowsHide:true,env:{...process.env,HF_HOME:cache,HF_HUB_DISABLE_SYMLINKS_WARNING:'1',PYTHONIOENCODING:'utf-8'}});
child.on('error',error=>{console.error(error.message);process.exitCode=1;});child.on('exit',code=>{process.exitCode=code||0;});
