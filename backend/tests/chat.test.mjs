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
let analyzeCalls=0,renderPayloads=[];
const bridge=async payload=>{
  if(payload.operation==='analyze'){
    analyzeCalls++;
    return {analise:{analise_scores_e_historico:'Análise individual gerada pelo Agente 2',pontos_de_atencao:['Atenção à exaustão'],conclusao_individual:'Conclusão exploratória individual'},fontes:['NR-01 / BAT-12']};
  }
  if(payload.operation==='render'){
    renderPayloads.push(payload);
    return {html:'<html><body>Relatório individual</body></html>'};
  }
  if(payload.operation==='pdf'){
    return {pdf:Buffer.from('%PDF-1.4 fixture').toString('base64')};
  }
  throw Error('unexpected bridge op');
};
const reportsFactory=()=>createReports({getChart:async()=>null,bridge});
const result=(state='active',count=0)=>({ok:true,state,messages:['Mensagem de teste do coletor'],answered:count,answers:keys.slice(0,count).map(key=>({key,nota:3}))});
function factory(){return {stop(){},async call(command){calls.push(command);if(next){const work=next;next=null;return typeof work==='function'?work(command):work;}return result();}};}
before(async()=>{
  const hash=await hashPassword('fixture-password-2026!');db.prepare('INSERT INTO Equipe(NomeEquipe) VALUES (?)').run('Equipe cadastrada pelo ADM');
  for(const name of ['person','other'])db.prepare('INSERT INTO Usuario(Login,LoginHash,Senha,TrocarSenha,IdEquipe) VALUES (?,?,?,0,1)').run(encrypt(name+'@fixture.test'),loginIndex(name+'@fixture.test'),hash);
  api=createApi({db,agentWorkerFactory:factory,reports:reportsFactory()});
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
  const acomp=(await call('/me/acompanhamento')).data.acompanhamento;
  assert.equal(acomp.avaliacao.pronta,true);
  assert.equal(acomp.analise.analise_scores_e_historico,'Análise individual gerada pelo Agente 2');
  assert.deepEqual(acomp.fontes,['NR-01 / BAT-12']);
  assert.equal(acomp.respostas.length,12);
  assert.match(acomp.respostas[0].justificativa,/resposta do item/);
  assert.ok(analyzeCalls>=1);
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
const snapshotFor=(count=0)=>{
  const pillarIdx=Math.floor(count/3),itemIdx=count%3;
  const pillars=['P1_EXAUSTAO','P2_DISTANCIAMENTO','P3_COGNITIVO','P4_EMOCIONAL'];
  const pillar=pillars[pillarIdx]||'P4_EMOCIONAL';
  return {
    schema_version:1,
    pillar,
    substate:'ASKING',
    item_index:itemIdx,
    current_item:keys[count]||null,
    current_item_index:count,
    reformulation_count:0,
    user_turns:count,
    turns:count,
    elapsed_seconds:12.5,
    last_question:'Pergunta pendente da sessão',
    last_user_message:'',
    item_context_answers:[],
    scores:Object.fromEntries(keys.slice(0,count).map(k=>[k,3])),
    questions:Object.fromEntries(keys.slice(0,count).map(k=>[k,'Pergunta'])),
    user_answers:Object.fromEntries(keys.slice(0,count).map(k=>[k,'Às vezes'])),
    justifications:Object.fromEntries(keys.slice(0,count).map(k=>[k,'"Às vezes"'])),
    history:[{role:'assistant',content:'Pergunta pendente da sessão'}],
    terminal_state:'active',
  };
};

test('Reinício e logout preservam rascunho criptografado no SQLite e retomam sob demanda até concluir',async()=>{
  next=()=>({...result('active',4),messages:['Pergunta 5 pendente?'],stateSnapshot:snapshotFor(4)});
  conversation=await start();
  const rowBefore=db.prepare('SELECT RascunhoCifrado FROM ConversaAgente1 WHERE IdConversa=?').get(conversation.id);
  assert.match(rowBefore.RascunhoCifrado,/^enc1:/);
  assert.ok(!rowBefore.RascunhoCifrado.includes('Pergunta 5 pendente?'));

  // Simula reinício do servidor sem perder o rascunho
  api.closeChat();api=createApi({db,agentWorkerFactory:factory,reports:reportsFactory()});
  const callsAfterRestart=calls.length;
  const active=await call('/me/chat/active');
  assert.equal(active.status,200);
  assert.equal(active.data.active,true);
  assert.equal(active.data.answeredCount,4);
  assert.equal(active.data.totalItems,12);
  assert.equal(active.data.lastQuestion,'Pergunta 5 pendente?');
  assert.equal(active.data.conversation.resumed,true);
  assert.equal(calls.length,callsAfterRestart,'GET não deve subir worker Python');

  // Logout preserva o rascunho para retomada após novo login
  assert.equal((await call('/logout',{})).status,200);
  const relogin=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'person@fixture.test',password:'fixture-password-2026!'})});
  const reloginData=await relogin.json();
  sessions.person={cookie:relogin.headers.get('set-cookie').split(';')[0],csrf:reloginData.csrf};
  assert.equal((await call('/me/chat/active')).data.active,true);
  assert.equal((await call('/me/chat/start',{consent:true})).status,200);

  // Primeiro turno após retomada re-hidrata o worker via 'restore' e depois envia 'message'
  const seq=[];
  next=cmd=>{
    seq.push(cmd.operation);
    if(cmd.operation==='restore'){
      next=c2=>{seq.push(c2.operation);return {...result('completed',12),answers:keys.map(key=>({key,nota:3,pergunta:'Pergunta retomada',resposta:'Resposta retomada',justificativa:`Justificativa ${key} após retomada`}))};};
      return {ok:true,state:'active',messages:[],answered:4,answers:[],stateSnapshot:snapshotFor(4)};
    }
    return result();
  };
  const done=await call(`/me/chat/${conversation.id}/messages`,{message:'PRIVATE DRAFT MESSAGE nunca',turn:conversation.turn});
  assert.equal(done.status,200);
  assert.deepEqual(seq,['restore','message']);
  assert.equal(done.data.conversation.state,'completed');
  assert.equal(db.prepare('SELECT RascunhoCifrado FROM ConversaAgente1 WHERE IdConversa=?').get(conversation.id).RascunhoCifrado,null);
  assert.equal((await call('/me/chat/active')).data.active,false);

  // Pós-conclusão após retomada: RelatorioSnapshot salvo criptografado, acompanhamento com análise + 12 justificativas e PDF funcionando
  const evalId=done.data.conversation.evaluationId;
  const snapRow=db.prepare('SELECT Payload FROM RelatorioSnapshot WHERE IdAvaliacao=?').get(evalId);
  assert.match(snapRow.Payload,/^enc1:/);
  const acompAfter=await call(`/me/acompanhamento?evaluation=${evalId}`);
  assert.equal(acompAfter.status,200);
  assert.equal(acompAfter.data.acompanhamento.avaliacao.pronta,true);
  assert.equal(acompAfter.data.acompanhamento.analise.conclusao_individual,'Conclusão exploratória individual');
  assert.equal(acompAfter.data.acompanhamento.respostas.length,12);
  assert.match(acompAfter.data.acompanhamento.respostas[0].justificativa,/após retomada/);

  const rep=await call(`/me/evaluations/${evalId}`);
  assert.equal(rep.status,200);
  assert.equal(rep.data.report.analise.analise_scores_e_historico,'Análise individual gerada pelo Agente 2');
  assert.equal(rep.data.report.dados.respostas.length,12);

  const pdfRes=await fetch(`${base}/api/me/evaluations/${evalId}/pdf`,{headers:{cookie:sessions.person.cookie,'x-csrf-token':sessions.person.csrf}});
  assert.equal(pdfRes.status,200);
  assert.equal(pdfRes.headers.get('content-type'),'application/pdf');
  const pdfBytes=Buffer.from(await pdfRes.arrayBuffer()).toString('utf8');
  assert.match(pdfBytes,/^%PDF-/);
  assert.equal(renderPayloads.at(-1).snapshot.analise.analise_scores_e_historico,'Análise individual gerada pelo Agente 2');
  assert.equal(renderPayloads.at(-1).snapshot.dados.respostas.length,12);
});

test('Rascunho expira após 7 dias e é limpo em cancelamento, risco e falha transitória preserva estado',async()=>{
  next=()=>({...result('active',2),messages:['Pergunta 3?'],stateSnapshot:snapshotFor(2)});
  const convExpired=await start();
  db.prepare('UPDATE ConversaAgente1 SET AtualizadaEm=? WHERE IdConversa=?').run(Date.now()-(7*86400000+60000),convExpired.id);
  const afterTtl=await call('/me/chat/active');
  assert.equal(afterTtl.data.active,false);
  assert.equal(db.prepare('SELECT Estado,RascunhoCifrado FROM ConversaAgente1 WHERE IdConversa=?').get(convExpired.id).Estado,'expired');
  assert.equal(db.prepare('SELECT RascunhoCifrado FROM ConversaAgente1 WHERE IdConversa=?').get(convExpired.id).RascunhoCifrado,null);

  // Cancelamento limpa rascunho
  next=()=>({...result('active',1),messages:['Pergunta 2?'],stateSnapshot:snapshotFor(1)});
  const convCancel=await start();
  assert.equal((await call(`/me/chat/${convCancel.id}/cancel`,{})).status,200);
  assert.equal(db.prepare('SELECT RascunhoCifrado FROM ConversaAgente1 WHERE IdConversa=?').get(convCancel.id).RascunhoCifrado,null);

  // Risco limpa rascunho
  next=()=>({...result('active',1),messages:['Pergunta 2?'],stateSnapshot:snapshotFor(1)});
  const convRisk=await start();
  next={ok:true,state:'risk',messages:['CVV 188'],answered:0,answers:[]};
  const riskRes=await call(`/me/chat/${convRisk.id}/messages`,{message:'risco teste',turn:convRisk.turn});
  assert.equal(riskRes.data.conversation.state,'risk');
  assert.equal(db.prepare('SELECT RascunhoCifrado FROM ConversaAgente1 WHERE IdConversa=?').get(convRisk.id).RascunhoCifrado,null);

  // Falha transitória (503) ao retomar preserva o rascunho salvo no banco
  next=()=>({...result('active',3),messages:['Pergunta 4?'],stateSnapshot:snapshotFor(3)});
  const convRetry=await start();
  api.closeChat();api=createApi({db,agentWorkerFactory:factory,reports:reportsFactory()});
  next=()=>Promise.reject(Object.assign(new Error('IA offline'),{status:503}));
  assert.equal((await call(`/me/chat/${convRetry.id}/messages`,{message:'tentativa',turn:convRetry.turn})).status,503);
  const stillActive=await call('/me/chat/active');
  assert.equal(stillActive.data.active,true);
  assert.equal(stillActive.data.answeredCount,3);
});
