import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {projectRoot,pythonExecutable} from '../config.mjs';

test('Adaptador usa o AFD em LangGraph com o catálogo e as travas reais do Agente 1',{timeout:30000},async()=>{
  const child=spawn(pythonExecutable(),['-m','unittest','discover','-s','backend/tests','-p','test_agent1_adapter.py'],{cwd:projectRoot,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let output='';child.stdout.on('data',data=>{output+=data;});child.stderr.on('data',data=>{output+=data;});
  const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',resolve);});
  assert.equal(code,0,output);assert.match(output,/Ran 19 tests/);assert.match(output,/\bOK\b/);
});
