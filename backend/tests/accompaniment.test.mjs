import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {openDatabase} from '../database.mjs';
import {createApi} from '../api.mjs';
import {createReports} from '../reports.mjs';
import {dimensionNames,assessmentState} from '../accompaniment.mjs';
import {encrypt,hashPassword,loginIndex} from '../security.mjs';
const db=openDatabase(':memory:');let server,base,cookie,csrf;let charts=[],agentCalls=0,chartFails=false;
function add(user,date,score,counts=[3,3,3,3]) {
  const result=db.prepare('INSERT INTO Avaliacao(IdUsuario,Data,ScoreGeral,ScorePilaresJSON) VALUES (?,?,?,?)').run(user,date,score,JSON.stringify(Object.fromEntries(dimensionNames.map(name=>[name,score]))));
  const id=Number(result.lastInsertRowid);
  dimensionNames.forEach((name,index)=>{for(let i=0;i<counts[index];i++)db.prepare('INSERT INTO Respostas(IdAvaliacao,Pilar,Pergunta,Resposta,Nota,JustificativaAgente) VALUES (?,?,?,?,?,?)').run(id,name,'Question '+i,'Answer',2,'Fixture');});
  return id;
}
before(async()=>{
  const hashed=await hashPassword('fixture-password-2026!');
  for(const name of ['person','other','empty'])db.prepare('INSERT INTO Usuario(Login,LoginHash,Senha,TrocarSenha) VALUES (?,?,?,0)').run(encrypt(name+'@fixture.test'),loginIndex(name+'@fixture.test'),hashed);
  // Insertion order intentionally differs from chronological order.
  add(1,'2026-12-02',3);add(1,'2026-11-01',2);add(1,'2026-12-03',4,[3,3,3,2]);add(2,'2026-11-01',5);
  const reports=createReports({getChart:async(history,individual)=>{charts.push({history,individual});if(chartFails)throw Error('unavailable');return 'fixture-image';},bridge:async()=>{agentCalls++;return {analise:{},fontes:[]};}});
  const api=createApi({db,reports});server=http.createServer((req,res)=>api.route(req,res));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base=`http://127.0.0.1:${server.address().port}`;
  const login=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'person@fixture.test',password:'fixture-password-2026!'})});const data=await login.json();cookie=login.headers.get('set-cookie').split(';')[0];csrf=data.csrf;
});
after(async()=>{await new Promise(resolve=>server.close(resolve));db.close();});
async function get(path='/me/acompanhamento',method='GET'){const response=await fetch(base+'/api'+path,{method,headers:{cookie,'content-type':'application/json','x-csrf-token':csrf},body:method==='POST'?'{}':undefined});return {status:response.status,data:await response.json()};}
test('Acompanhamento usa apenas dados próprios e gráfico cronológico de avaliações completas',async()=>{
  const {data,status}=await get();assert.equal(status,200);const a=data.acompanhamento;
  assert.equal(a.avaliacao.id,3);assert.equal(a.avaliacao.itens_respondidos,11);assert.equal(a.avaliacao.completa,false);assert.equal(a.avaliacao.score_geral,null);
  assert.ok(Object.values(a.avaliacao.pilares).every(p=>p.score===null));
  assert.deepEqual(a.historico,[{data:'2026-11-01',score_geral:2},{data:'2026-12-02',score_geral:3}]);
  assert.deepEqual(charts.at(-1),{history:a.historico,individual:true});assert.equal(agentCalls,0);assert.ok(!JSON.stringify(data).includes('@'));
});
test('Seleção respeita proprietário e data, sem exigir a API com apenas uma medição',async()=>{
  const count=charts.length;const {data}=await get('/me/acompanhamento?evaluation=2');
  assert.equal(data.acompanhamento.avaliacao.score_geral,2);assert.equal(data.acompanhamento.historico.length,1);assert.equal(charts.length,count);
  assert.equal((await get('/me/acompanhamento?evaluation=4')).status,404);
});
test('Ausência de avaliações produz estado vazio sem números inventados',async()=>{
  const login=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'empty@fixture.test',password:'fixture-password-2026!'})});
  const response=await fetch(base+'/api/me/acompanhamento',{headers:{cookie:login.headers.get('set-cookie').split(';')[0]}});
  const data=await response.json();assert.equal(data.acompanhamento.avaliacao,null);assert.deepEqual(data.acompanhamento.historico,[]);
});
test('Falha do gráfico preserva os dados e informa indisponibilidade',async()=>{
  db.prepare('UPDATE Avaliacao SET ScoreGeral=3.25 WHERE IdAvaliacao=1').run();
  chartFails=true;const {data,status}=await get('/me/acompanhamento?evaluation=1');assert.equal(status,200);assert.equal(data.acompanhamento.avaliacao.score_geral,3.25);assert.ok(data.acompanhamento.erro_grafico);chartFails=false;
  db.prepare('UPDATE Avaliacao SET ScoreGeral=3 WHERE IdAvaliacao=1').run();
});
test('Versão detecta apenas alterações do titular e consulta não gera gráfico; histórico igual reutiliza o gráfico',async()=>{
  const count=charts.length;
  const initial=await get('/me/acompanhamento/version');
  assert.match(initial.data.version,/^[a-f0-9]{64}$/);
  db.prepare('UPDATE Avaliacao SET ScoreGeral=4 WHERE IdUsuario=2').run();
  assert.equal((await get('/me/acompanhamento/version')).data.version,initial.data.version);
  assert.equal(charts.length,count);
  await get('/me/acompanhamento?evaluation=1');await get('/me/acompanhamento?evaluation=1');
  assert.equal(charts.length,count);
  db.prepare('UPDATE Respostas SET Nota=3 WHERE IdAvaliacao=3 AND Pergunta=?').run('Question 0');
  // Scores and response count did not change, so there is no visible update.
  assert.equal((await get('/me/acompanhamento/version')).data.version,initial.data.version);
  db.prepare('UPDATE Avaliacao SET ScoreGeral=3.5 WHERE IdAvaliacao=1').run();
  assert.notEqual((await get('/me/acompanhamento/version')).data.version,initial.data.version);
  await get('/me/acompanhamento?evaluation=1');assert.equal(charts.length,count+1);
});
test('Análise incompleta é bloqueada antes de chamar gráfico ou Agente 2',async()=>{
  const count=charts.length;assert.equal((await get('/me/evaluations/3/generate','POST')).status,409);assert.equal(charts.length,count);assert.equal(agentCalls,0);
  assert.equal((await get('/me/evaluations/3/pdf')).status,409);
  assert.equal((await get('/me/evaluations/3/html')).status,409);
  assert.equal((await get('/me/evaluations/3')).data.report.analise,null);
});
test('Duplicatas, respostas vazias e notas inválidas não completam a conversa',()=>{
  const id=add(1,'2026-12-04',3,[3,3,3,2]);
  db.prepare('INSERT INTO Respostas(IdAvaliacao,Pilar,Pergunta,Resposta,Nota,JustificativaAgente) VALUES (?,?,?,?,?,?)').run(id,dimensionNames[3],'Question 0','Duplicate',2,'Fixture');
  const row=db.prepare('SELECT * FROM Avaliacao WHERE IdAvaliacao=?').get(id);assert.equal(assessmentState(db,row).itens_respondidos,11);
  db.prepare('UPDATE Respostas SET Resposta=? WHERE IdAvaliacao=?').run(' ',id);assert.equal(assessmentState(db,row).itens_respondidos,0);
  db.prepare('UPDATE Respostas SET Resposta=?,Nota=9 WHERE IdAvaliacao=?').run('Answer',id);assert.equal(assessmentState(db,row).itens_respondidos,0);
});
