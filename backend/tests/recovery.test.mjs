import { test,before,after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApi } from '../api.mjs';
import { openDatabase } from '../database.mjs';
import { encrypt,hashPassword,loginIndex,digestToken,randomToken } from '../security.mjs';

const db=openDatabase(':memory:');
const emails=[], oldPassword='previous-password-2026!', newPassword='replacement-password-2026!';
let api,server,base,rejectMail=false;
before(async()=>{
  process.env.APP_URL='http://127.0.0.1:5173';
  db.prepare('INSERT INTO Usuario(Login,LoginHash,Senha,TrocarSenha) VALUES (?,?,?,0)').run(encrypt('person@fixture.test'),loginIndex('person@fixture.test'),await hashPassword(oldPassword));
  db.prepare('INSERT INTO Usuario(Login,LoginHash,Senha,Ativo,TrocarSenha) VALUES (?,?,?,0,0)').run(encrypt('inactive@fixture.test'),loginIndex('inactive@fixture.test'),await hashPassword(oldPassword));
  api=createApi({db,deliverRecovery:async(email,link)=>{if(rejectMail)throw Object.assign(Error('secret'),{code:'EAUTH'});emails.push({email,link});}});
  server=http.createServer((req,res)=>api.route(req,res));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base=`http://127.0.0.1:${server.address().port}`;
});
after(async()=>{await api.drainRecovery();await new Promise(resolve=>server.close(resolve));db.close();});
async function post(path,data,headers={}){const response=await fetch(base+'/api'+path,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(data)});return {response,data:await response.json()};}
const request=async(email='person@fixture.test')=>{const result=await post('/password/recover',{email});await api.drainRecovery();return result;};
const token=()=>new URLSearchParams(new URL(emails.at(-1).link).hash.slice(1)).get('redefinir-senha');
const reset=(value,password=newPassword,confirmation=password)=>post('/password/reset',{token:value,password,confirmation});

test('Solicitação é idêntica para contas existentes, ausentes e desativadas; link usa URL confiável e somente hash fica no banco',async()=>{
  const known=await post('/password/recover',{email:'person@fixture.test'},{host:'attacker.invalid'});await api.drainRecovery();
  const missing=await request('missing@fixture.test'), inactive=await request('inactive@fixture.test');
  assert.equal(known.response.status,202);assert.deepEqual(known.data,missing.data);assert.deepEqual(known.data,inactive.data);
  assert.equal(emails.length,1);assert.equal(new URL(emails[0].link).origin,process.env.APP_URL);
  assert.equal(emails[0].email,'person@fixture.test');assert.equal(JSON.stringify(known.data).includes(token()),false);
  const stored=db.prepare('SELECT * FROM RecuperacaoSenha').get();assert.equal(stored.TokenHash,digestToken(token()));assert.ok(!JSON.stringify(stored).includes(token()));
  assert.equal((await post('/login',{email:'person@fixture.test',password:oldPassword})).response.status,200);
});

test('Link exige confirmação e senha forte; expira, é de uso único e revoga sessões antigas',async()=>{
  const login=await post('/login',{email:'person@fixture.test',password:oldPassword});const cookie=login.response.headers.get('set-cookie').split(';')[0];
  const value=token();
  assert.equal((await reset(value,'short')).response.status,400);
  assert.equal((await reset(value,newPassword,'different-password')).response.status,400);
  db.prepare('UPDATE RecuperacaoSenha SET ExpiraEm=0').run();assert.equal((await reset(value)).response.status,400);
  await request();const fresh=token();
  assert.equal((await reset(fresh)).response.status,200);
  assert.equal((await reset(fresh)).response.status,400);
  assert.equal((await fetch(base+'/api/session',{headers:{cookie}})).status,401);
  assert.equal((await post('/login',{email:'person@fixture.test',password:oldPassword})).response.status,401);
  assert.equal((await post('/login',{email:'person@fixture.test',password:newPassword})).response.status,200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM RecuperacaoSenha').get().n,0);
});

test('Falha SMTP não altera a senha nem deixa link utilizável; limite sobrevive à recriação da API',async()=>{
  db.exec('DELETE FROM LimiteRecuperacao');rejectMail=true;
  const result=await request();assert.equal(result.response.status,202);assert.equal(db.prepare('SELECT COUNT(*) n FROM RecuperacaoSenha').get().n,0);rejectMail=false;
  assert.equal((await post('/login',{email:'person@fixture.test',password:newPassword})).response.status,200);
  await request();await request();
  assert.equal((await request()).response.status,429);
  api=createApi({db,deliverRecovery:async()=>{throw Error('must not send');}});
  assert.equal((await request()).response.status,429);
});

test('Origem externa e tokens inválidos são recusados; requisições concorrentes só consomem o link uma vez',async()=>{
  db.exec('DELETE FROM LimiteRecuperacao');
  assert.equal((await post('/password/recover',{email:'person@fixture.test'},{origin:'https://attacker.invalid'})).response.status,403);
  assert.equal((await reset(randomToken())).response.status,400);
  api=createApi({db,deliverRecovery:async(email,link)=>emails.push({email,link})});
  await request();const value=token();
  const results=await Promise.all([reset(value),reset(value)]);
  assert.deepEqual(results.map(r=>r.response.status).sort(),[200,400]);
});
