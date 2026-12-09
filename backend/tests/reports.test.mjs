import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createApi} from '../api.mjs';
import {createReports} from '../reports.mjs';
import {openDatabase} from '../database.mjs';
import {encrypt,loginIndex,hashPassword} from '../security.mjs';
const db=openDatabase(':memory:');let server,base;const sessions={};let chartCalls=[],agentCalls=[],anonCalls=[],failChart=false;
before(async()=>{
  const hash=await hashPassword('SenhaParaTestes-2026');
  for(const [email,adm,rh] of [['adm',1,0],['rh',0,1],['pessoa',0,0]])db.prepare('INSERT INTO Usuario(Login,LoginHash,Senha,IsADM,IsRH,TrocarSenha) VALUES (?,?,?,?,?,0)').run(encrypt(email+'@test.local'),loginIndex(email+'@test.local'),hash,adm,rh);
  db.prepare('INSERT INTO Equipe(NomeEquipe) VALUES (?)').run('Equipe real de teste');
  for(let i=0;i<5;i++){const u=db.prepare('INSERT INTO Usuario(Login,LoginHash,Senha,IdEquipe,TrocarSenha) VALUES (?,?,?,1,0)').run(encrypt('membro'+i+'@test.local'),loginIndex('membro'+i+'@test.local'),hash);for(const [date,score]of[['2026-11-23',2],['2026-11-24',3],['2026-11-30',4]])db.prepare('INSERT INTO Avaliacao(IdUsuario,Data,ScoreGeral,ScorePilaresJSON) VALUES (?,?,?,?)').run(u.lastInsertRowid,date,score,JSON.stringify({'Exaustão':score}));}
  db.prepare('INSERT INTO Avaliacao(IdUsuario,Data,ScoreGeral) VALUES (3,?,?)').run('2026-11-24',2.5);
  // Uma resposta com nome e cargo para testar a anonimização da explicabilidade do RH.
  const member=db.prepare("SELECT IdAvaliacao FROM Avaliacao WHERE IdUsuario=4 AND Data='2026-11-24'").get();
  db.prepare('INSERT INTO Respostas(IdAvaliacao,Pilar,Pergunta,Resposta,Nota,JustificativaAgente,PerguntaAgente) VALUES (?,?,?,?,?,?,?)').run(member.IdAvaliacao,'Exaustão','Item',encrypt('Meu chefe Carlos me cobra'),4,encrypt('"Meu chefe Carlos me cobra"'),encrypt('Como anda o cansaço?'));
  const personal=db.prepare('SELECT IdAvaliacao FROM Avaliacao WHERE IdUsuario=3').get();
  const names=['Exaust\u00e3o','Distanciamento Mental','Preju\u00edzo Cognitivo','Preju\u00edzo Emocional'];
  db.prepare('UPDATE Avaliacao SET ScorePilaresJSON=? WHERE IdAvaliacao=?').run(JSON.stringify(Object.fromEntries(names.map(name=>[name,2.5]))),personal.IdAvaliacao);
  for(const name of names)for(let i=1;i<=3;i++)db.prepare('INSERT INTO Respostas(IdAvaliacao,Pilar,Pergunta,Resposta,Nota,JustificativaAgente) VALUES (?,?,?,?,?,?)').run(personal.IdAvaliacao,name,'Question '+i,'Fixture answer',2,'Fixture');
  const reports=createReports({getChart:async(history,individual)=>{chartCalls.push({history,individual});if(failChart)throw Object.assign(Error('API indisponível'),{status:503});return null;},bridge:async payload=>{if(payload.operation==='anonymize'){anonCalls.push(payload);return {textos:payload.textos.map(t=>typeof t==='string'?t.replace(/Carlos/g,'[pessoa]'):t)};}agentCalls.push(payload);return {analise:{analise_scores_e_historico:'Análise de teste identificada',pontos_de_atencao:[],recomendacoes:['Recomendação de teste'],diretrizes_nr01:'Diretriz da NR-01 de teste',conclusao_grupo:'Conclusão de teste',conclusao_individual:'Conclusão individual de teste'},fontes:['Fonte de teste']};}});
  const api=createApi({db,reports});server=http.createServer((req,res)=>api.route(req,res));await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}`;
  for(const role of ['adm','rh','pessoa']){const r=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:role+'@test.local',password:'SenhaParaTestes-2026'})});const data=await r.json();sessions[role]={cookie:r.headers.get('set-cookie').split(';')[0],csrf:data.csrf};}
});
after(async()=>{await new Promise(r=>server.close(r));db.close();});
async function call(role,p,method='GET',body){const s=sessions[role];const r=await fetch(base+'/api'+p,{method,headers:{'content-type':'application/json',cookie:s.cookie,'x-csrf-token':s.csrf},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json()};}
test('ADM e usuário não acessam equipes do RH, inclusive por URL direta',async()=>{for(const role of ['adm','pessoa']){assert.equal((await call(role,'/rh/teams')).status,403);assert.equal((await call(role,'/rh/reports/1')).status,403);assert.equal((await call(role,'/rh/reports/1/pdf')).status,403);assert.equal((await call(role,'/rh/teams/1/reports','POST',{date:'2026-11-24'})).status,403);}});
test('Todos têm acesso apenas ao próprio histórico, sem IDOR',async()=>{for(const role of ['adm','rh','pessoa'])assert.equal((await call(role,'/me/evaluations')).status,200);const own=await call('pessoa','/me/evaluations');assert.equal(own.data.evaluations.length,1);const ownId=own.data.evaluations[0].id;assert.equal((await call('pessoa','/me/evaluations/'+ownId)).status,200);assert.equal((await call('rh','/me/evaluations/'+ownId)).status,404);assert.equal((await call('pessoa','/me/evaluations/1/pdf')).status,404);});
test('Relatório semanal usa uma avaliação por membro, chama gráfico antes do agente e congela o resultado',async()=>{const generated=await call('rh','/rh/teams/1/reports','POST',{date:'2026-11-24'});assert.equal(generated.status,201);assert.equal(chartCalls.length,1);assert.equal(agentCalls.length,1);const result=await call('rh','/rh/reports/'+generated.data.id);assert.equal(result.data.report.grupo.score_geral,3);assert.equal(result.data.report.grupo.participantes,5);assert.equal(result.data.report.inicio,'2026-11-23');assert.ok(!('membros' in result.data.report));assert.deepEqual(result.data.report.analise.recomendacoes,['Recomendação de teste']);assert.equal(result.data.report.analise.diretrizes_nr01,'Diretriz da NR-01 de teste');assert.ok(!JSON.stringify(result.data).includes('membro0@'));db.prepare("UPDATE Avaliacao SET ScoreGeral=5 WHERE Data='2026-11-24'").run();assert.equal((await call('rh','/rh/reports/'+generated.data.id)).data.report.grupo.score_geral,3);assert.equal((await call('rh','/rh/teams/1/reports','POST',{date:'2026-11-25'})).status,409);assert.equal((await call('rh','/rh/teams/1/reports')).data.reports.length,1);});
test('Quórum é semanal e não reaproveita participantes de outras semanas',async()=>{assert.equal((await call('rh','/rh/teams/1/reports','POST',{date:'2026-12-08'})).status,409);});
test('RH recebe os IDs e a explicabilidade por ID, sem e-mails; o Agente 2 não recebe a explicabilidade',async()=>{
  const {data}=await call('rh','/rh/reports/1');
  const ids=data.report.grupo.ids_participantes;
  assert.equal(ids.length,5);assert.equal(new Set(ids).size,5);
  for(const identifier of ids)assert.match(identifier,/^NKS-[A-F0-9]{32}$/);
  const registered=db.prepare('SELECT PublicId FROM Usuario WHERE IdEquipe=1 ORDER BY PublicId').all().map(u=>u.PublicId);
  assert.deepEqual(ids,registered);
  assert.ok(!Object.hasOwn(data.report,'membros'));
  assert.ok(!Object.hasOwn(data.report,'usuarios'));
  assert.ok(!JSON.stringify(data).includes('@'));
  assert.ok(!Object.hasOwn(agentCalls[0].dados,'ids_participantes'));
  assert.deepEqual(data.report.grupo.explicabilidade.map(p=>p.id),ids);
  assert.ok(!Object.hasOwn(agentCalls[0].dados,'explicabilidade'));
  const textos=JSON.stringify(data.report.grupo.explicabilidade);
  assert.ok(anonCalls.length>=1);assert.ok(textos.includes('[pessoa] me cobra'));assert.ok(!/Carlos|chefe/.test(textos));assert.equal(data.report.anonimizado,true);
});
test('Falha da API de gráficos impede salvar análise incompleta',async()=>{failChart=true;assert.equal((await call('rh','/rh/teams/1/reports','POST',{date:'2026-12-01'})).status,503);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM RelatorioEquipe').get().n,1);failChart=false;});
test('Transferir usuário não muda a equipe das avaliações já coletadas',async()=>{db.prepare('UPDATE Usuario SET IdEquipe=NULL WHERE IdUsuario=4').run();assert.equal(db.prepare('SELECT IdEquipeColeta FROM Avaliacao WHERE IdUsuario=4 LIMIT 1').get().IdEquipeColeta,1);});
test('A lista de IDs permanece congelada mesmo após transferir um participante',async()=>{
  const transferred=db.prepare('SELECT PublicId FROM Usuario WHERE IdUsuario=4').get().PublicId;
  const {data}=await call('rh','/rh/reports/1');
  assert.ok(data.report.grupo.ids_participantes.includes(transferred));
});
test('Análise individual envia exclusivamente a avaliação do dono ao agente',async()=>{const a=(await call('pessoa','/me/evaluations')).data.evaluations[0];assert.equal((await call('pessoa',`/me/evaluations/${a.id}/generate`,'POST',{})).status,200);const last=agentCalls.at(-1);assert.equal(last.individual,true);assert.ok(!('membros' in last.dados));assert.equal(last.dados.id_avaliacao,a.id);assert.equal((await call('adm',`/me/evaluations/${a.id}/generate`,'POST',{})).status,404);});
