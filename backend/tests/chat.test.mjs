import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import {createApi} from '../api.mjs';
import {createReports} from '../reports.mjs';
import {openDatabase} from '../database.mjs';
import {encrypt,decrypt,hashPassword,loginIndex} from '../security.mjs';
const db=openDatabase(':memory:'),sessions={};
const keys=Object.keys(JSON.parse(fs.readFileSync(new URL('../agent1-items.json',import.meta.url),'utf8')));
let server,base,api,calls=[],next=null,conversation;
const result=(state='active',count=0)=>({ok:true,state,messages:['Mensagem de teste do coletor'],answered:count,answers:keys.slice(0,count).map(key=>({key,nota:3}))});
function factory(){return {stop(){},async call(command){calls.push(command);if(next){const work=next;next=null;return typeof work==='function'?work(command):work;}return result();}};}
before(async()=>{
  const hash=await hashPassword('fixture-password-2026!');db.prepare('INSERT INTO Equipe(NomeEquipe) VALUES (?)').run('Equipe cadastrada pelo ADM');
  for(const name of ['person','other'])db.prepare('INSERT INTO Usuario(Login,LoginHash,Senha,TrocarSenha,IdEquipe) VALUES (?,?,?,0,1)').run(encrypt(name+'@fixture.test'),loginIndex(name+'@fixture.test'),hash);
  api=createApi({db,agentWorkerFactory:factory,reports:createReports({getChart:async()=>null})});
  server=http.createServer((req,res)=>api.route(req,res));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base=`http://127.0.0.1:${server.address().port}`;
  for(const name of ['person','other']){const response=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:name+'@fixture.test',password:'fixture-password-2026!'})});const data=await response.json();sessions[name]={cookie:response.headers.get('set-cookie').split(';')[0],csrf:data.csrf};}
});
after(async()=>{api.closeChat();await new Promise(resolve=>server.close(resolve));db.close();});
async function call(path,body,who='person',headers={}){const s=sessions[who];const response=await fetch(base+'/api'+path,{method:body?'POST':'GET',headers:{cookie:s.cookie,'x-csrf-token':s.csrf,'content-type':'application/json',...headers},body:body?JSON.stringify(body):undefined});return {status:response.status,data:await response.json()};}
async function start(){const r=await call('/me/chat/start',{consent:true});assert.equal(r.status,201);return r.data.conversation;}

test('Chat exige sessão, CSRF e consentimento; usuário e equipe vêm do servidor',async()=>{
  assert.equal((await fetch(base+'/api/me/chat')).status,401);
  assert.equal((await call('/me/chat/start',{consent:true},'person',{'x-csrf-token':'invalid'})).status,403);
  assert.equal((await call('/me/chat/start',{consent:false})).status,400);assert.equal(calls.length,0);
  conversation=await start();assert.equal(conversation.state,'active');
  assert.match(calls[0].context.publicId,/^NKS-/);assert.equal(calls[0].context.teamId,1);assert.ok(!JSON.stringify(calls[0]).includes('@'));
  assert.equal(db.prepare('SELECT count(*) n FROM Usuario').get().n,2);assert.equal(db.prepare('SELECT count(*) n FROM Equipe').get().n,1);
});
test('Outra conta não lê nem altera a conversa; campos e versões inválidos não chamam o modelo',async()=>{
  const count=calls.length;
  assert.equal((await call(`/me/chat/${conversation.id}/messages`,{message:'text',turn:conversation.turn},'other')).status,404);
  assert.equal((await call('/me/chat',undefined,'other')).data.conversation,null);
  assert.equal((await call(`/me/chat/${conversation.id}/messages`,{message:'x'.repeat(801),turn:conversation.turn})).status,400);
  assert.equal((await call(`/me/chat/${conversation.id}/messages`,{message:'text',turn:99})).status,409);assert.equal(calls.length,count);
});
test('Reenvio não duplica o turno; 12 itens geram avaliação do titular e a explicabilidade fica criptografada',async()=>{
  const body={message:'PRIVATE ORIGINAL CHAT TEXT person@fixture.test',turn:conversation.turn};
  const first=await call(`/me/chat/${conversation.id}/messages`,body);assert.equal(first.status,200);const count=calls.length;
  assert.equal((await call(`/me/chat/${conversation.id}/messages`,body)).status,200);assert.equal(calls.length,count);
  next={...result('completed',12),answers:keys.map(key=>({key,nota:3,pergunta:'Pergunta feita ao vivo',resposta:'PRIVATE ORIGINAL resposta do item',justificativa:'"resposta do item" (frequência algumas vezes)'}))};
  const final=await call(`/me/chat/${conversation.id}/messages`,{message:'Fixture final answer',turn:first.data.conversation.turn});assert.equal(final.status,200);
  const a=db.prepare('SELECT * FROM Avaliacao WHERE IdAvaliacao=?').get(final.data.conversation.evaluationId);
  assert.equal(a.IdUsuario,1);assert.equal(a.IdEquipeColeta,1);assert.equal(a.ScoreGeral,3);assert.equal(a.ItensFaltantes,0);assert.match(a.Data,/^\d{4}-\d{2}-\d{2}$/);
  const stored=db.prepare('SELECT * FROM Respostas WHERE IdAvaliacao=?').all(a.IdAvaliacao);assert.equal(stored.length,12);assert.ok(!JSON.stringify(stored).includes('PRIVATE ORIGINAL'));
  assert.equal(decrypt(stored[0].Resposta),'PRIVATE ORIGINAL resposta do item');assert.equal(decrypt(stored[0].PerguntaAgente),'Pergunta feita ao vivo');assert.match(decrypt(stored[0].JustificativaAgente),/resposta do item/);
  assert.equal((await call('/me/acompanhamento')).data.acompanhamento.avaliacao.pronta,true);
});
test('Itens pulados não ganham score final; retomar conclui a mesma avaliação',async()=>{
  conversation=await start();next=result('incomplete',11);
  const partial=await call(`/me/chat/${conversation.id}/messages`,{message:'Fixture skip',turn:conversation.turn});assert.equal(partial.status,200);
  const id=partial.data.conversation.evaluationId;assert.equal(db.prepare('SELECT ScoreGeral FROM Avaliacao WHERE IdAvaliacao=?').get(id).ScoreGeral,null);
  assert.equal((await call('/me/acompanhamento')).data.acompanhamento.avaliacao.itens_respondidos,11);
  const resumed=await call(`/me/chat/${conversation.id}/resume`,{});assert.equal(resumed.status,200);
  next=result('completed',12);const final=await call(`/me/chat/${conversation.id}/messages`,{message:'Fixture pending answer',turn:resumed.data.conversation.turn});
  assert.equal(final.data.conversation.evaluationId,id);assert.equal(db.prepare('SELECT count(*) n FROM Avaliacao').get().n,2);
});
test('Cancelamento durante resposta impede gravação tardia',async()=>{
  conversation=await start();let release;next=()=>new Promise(resolve=>{release=resolve;});
  const pending=call(`/me/chat/${conversation.id}/messages`,{message:'Fixture waiting answer',turn:conversation.turn});
  while(!release)await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal((await call(`/me/chat/${conversation.id}/cancel`,{})).status,200);release(result('completed',12));
  assert.equal((await pending).status,409);assert.equal(db.prepare('SELECT count(*) n FROM Avaliacao').get().n,2);
});
test('Notas ou itens inválidos retornados pelo serviço não são persistidos',async()=>{
  conversation=await start();next={...result('completed',12),answers:keys.map(()=>({key:'invalid',nota:5}))};
  assert.equal((await call(`/me/chat/${conversation.id}/messages`,{message:'Fixture answer',turn:conversation.turn})).status,503);
  assert.equal(db.prepare('SELECT count(*) n FROM Avaliacao').get().n,2);
});
test('Reinício expira estado volátil sem reconstruir a conversa a partir de credenciais',async()=>{
  conversation=await start();api.closeChat();api=createApi({db,agentWorkerFactory:factory});
  const {data}=await call('/me/chat');assert.equal(data.conversation.state,'expired');assert.deepEqual(data.conversation.messages,[]);
});
