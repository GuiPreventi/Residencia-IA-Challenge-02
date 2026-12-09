import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {projectRoot,pythonExecutable} from '../config.mjs';

test('spaCy troca nomes e apelidos por [pessoa] sem mexer no resto do texto',{timeout:60000},async()=>{
  const child=spawn(pythonExecutable(),['-m','unittest','discover','-s','backend/tests','-p','test_anonimizar.py'],{cwd:projectRoot,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let output='';child.stdout.on('data',data=>{output+=data;});child.stderr.on('data',data=>{output+=data;});
  const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',resolve);});
  assert.equal(code,0,output);assert.match(output,/Ran 2 tests/);
});
