import { ApiError, fail, id, json } from './api.mjs';
import { decrypt, encrypt } from './security.mjs';
import { transaction } from './database.mjs';
import { chart, pythonBridge } from './integrations.mjs';
import { personalSnapshot, teamSnapshot, redactEmails } from './privacy.mjs';
import { userAssessments, assessmentState } from './accompaniment.mjs';
import { createHash } from 'node:crypto';

const parse = (value,fallback={}) => value ? JSON.parse(value) : fallback;
// Textos da explicabilidade são gravados criptografados; registros antigos continuam em texto simples.
const reveal = value => {
  if (typeof value !== 'string' || !value.startsWith('enc1:')) return value ?? null;
  try { return decrypt(value); } catch { return null; }
};
const interactions = (db,evaluation) => db.prepare('SELECT Pilar,Pergunta,PerguntaAgente,Resposta,Nota,JustificativaAgente FROM Respostas WHERE IdAvaliacao=? ORDER BY IdRespostas').all(evaluation)
  .map(r => ({pilar:r.Pilar,item:r.Pergunta,pergunta:reveal(r.PerguntaAgente)||r.Pergunta,resposta:reveal(r.Resposta),nota:r.Nota,justificativa:reveal(r.JustificativaAgente)}));
const mean = values => values.length ? values.reduce((a,b)=>a+b,0)/values.length : null;
const sem = values => values.length>1 ? Math.sqrt(values.reduce((sum,v)=>sum+(v-mean(values))**2,0)/(values.length-1))/Math.sqrt(values.length) : null;
const pillars = (scores,errors) => Object.fromEntries(Object.entries(scores).map(([key,value])=>[key,{score:typeof value==='object'?value.score:value,margem_erro:errors[key]??null}]));
function week(value) {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))fail(400,'Informe uma data no formato AAAA-MM-DD.');
  const d=new Date(value+'T12:00:00Z');if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==value)fail(400,'Data inválida.');
  d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);const start=d.toISOString().slice(0,10);d.setUTCDate(d.getUTCDate()+7);return {start,end:d.toISOString().slice(0,10)};
}
function ownData(db,user,evaluation) {
  const a=db.prepare('SELECT a.*,e.NomeEquipe FROM Avaliacao a LEFT JOIN Equipe e ON e.IdEquipe=a.IdEquipeColeta WHERE a.IdAvaliacao=? AND a.IdUsuario=?').get(id(evaluation),user.IdUsuario);
  if(!a)fail(404,'Avaliação não encontrada.');
  return redactEmails({id_avaliacao:a.IdAvaliacao,identificador:user.PublicId,equipe:a.NomeEquipe,periodo:a.Data,score_geral:a.ScoreGeral,margem_erro:a.MargemErroGeral,itens_faltantes:a.ItensFaltantes,
    pilares:pillars(parse(a.ScorePilaresJSON),parse(a.MargemErroPilaresJSON)),
    historico:db.prepare('SELECT Data AS data,ScoreGeral AS score_geral FROM Avaliacao WHERE IdUsuario=? AND IdAvaliacao<=? ORDER BY Data,IdAvaliacao').all(user.IdUsuario,a.IdAvaliacao),
    respostas:interactions(db,a.IdAvaliacao).map(r=>({pilar:r.pilar,pergunta:r.item,pergunta_agente:r.pergunta,resposta:r.resposta,nota:r.nota,justificativa:r.justificativa}))});
}
function aggregate(db,team,period) {
  const rows=db.prepare(`SELECT a.*,u.PublicId FROM Avaliacao a LEFT JOIN Usuario u ON u.IdUsuario=a.IdUsuario
    WHERE a.IdEquipeColeta=? AND length(a.Data)>=10 AND substr(a.Data,1,10)>=? AND substr(a.Data,1,10)<?
    AND (u.IdUsuario IS NULL OR (u.IsRH=0 AND u.IsADM=0)) ORDER BY a.Data DESC,a.IdAvaliacao DESC`).all(team,period.start,period.end);
  const latest=new Map();for(const row of rows){const key=row.IdUsuario??`anon:${row.IdAvaliacao}`;if(!latest.has(key))latest.set(key,row);}
  const valid=[...latest.values()].filter(row=>Number.isFinite(row.ScoreGeral));
  if(valid.length<5)fail(409,`A semana selecionada tem ${valid.length} participantes com score. São necessários pelo menos 5. Avaliações mensais ou trimestrais não são convertidas em dados semanais.`);
  const values=valid.map(r=>r.ScoreGeral);const names=new Set(valid.flatMap(r=>Object.keys(parse(r.ScorePilaresJSON))));const result={};
  for(const name of names){const scores=valid.map(r=>parse(r.ScorePilaresJSON)[name]).map(v=>typeof v==='object'?v?.score:v).filter(Number.isFinite);result[name]={score:mean(scores),margem_erro:sem(scores)};}
  const history=db.prepare('SELECT DataRelatorio AS data,ScoreGeral AS score_geral FROM RelatorioEquipe r JOIN RelatorioSnapshot s ON s.IdRelatorio=r.IdRelatorio WHERE r.IdEquipe=? AND r.DataRelatorio<? ORDER BY r.DataRelatorio,r.IdRelatorio').all(team,period.start);
  history.push({data:period.start,score_geral:mean(values)});
  // Explicabilidade do Agente 1 por participante (identificado só pelo ID). Não é enviada ao Agente 2.
  const explicabilidade=valid.filter(r=>r.PublicId).map(r=>({id:r.PublicId,interacoes:interactions(db,r.IdAvaliacao)})).sort((a,b)=>a.id.localeCompare(b.id));
  return {nome:db.prepare('SELECT NomeEquipe FROM Equipe WHERE IdEquipe=?').get(team).NomeEquipe,score_geral:mean(values),margem_erro:sem(values),pilares:result,historico:history,participantes:valid.length,ids_participantes:valid.map(r=>r.PublicId).filter(Boolean).sort(),explicabilidade};
}

// Explicabilidade para o RH: nomes e apelidos são trocados por [pessoa] com o spaCy (no Python);
// pronomes e cargos são trocados depois pela lista em anonymize.mjs (teamSnapshot).
const camposTexto=['pergunta','resposta','justificativa'];
async function anonymizeExplainability(bridge,explicabilidade) {
  const lista=Array.isArray(explicabilidade)?explicabilidade:[];
  const textos=lista.flatMap(p=>(p.interacoes||[]).flatMap(i=>camposTexto.map(campo=>typeof i[campo]==='string'?redactEmails(i[campo]):null)));
  if(!textos.some(Boolean))return lista;
  const result=await bridge({operation:'anonymize',textos});
  if(!Array.isArray(result?.textos)||result.textos.length!==textos.length)fail(503,'Não foi possível anonimizar a explicabilidade. O relatório não foi exibido.');
  let k=0;
  return lista.map(p=>({...p,interacoes:(p.interacoes||[]).map(i=>{const copia={...i};for(const campo of camposTexto)copia[campo]=result.textos[k++];return copia;})}));
}

export function createReports({ getChart=chart, bridge=pythonBridge }={}) {
  const chartCache=new Map();
  const revision=evaluations=>createHash('sha256').update(JSON.stringify(evaluations)).digest('hex');
  function personalRevision(db,userId,evaluations){
    const snapshots=db.prepare('SELECT s.IdAvaliacao AS id,length(s.Payload) AS size FROM RelatorioSnapshot s JOIN Avaliacao a ON a.IdAvaliacao=s.IdAvaliacao WHERE a.IdUsuario=? ORDER BY s.IdAvaliacao').all(userId);
    return revision({evaluations,snapshots});
  }
  function personalChart(userId,history) {
    const key=userId+':'+revision(history),now=Date.now();
    for(const [id,entry] of chartCache)if(entry.until<=now)chartCache.delete(id);
    if(chartCache.has(key))return chartCache.get(key).promise;
    if(chartCache.size>=100)chartCache.delete(chartCache.keys().next().value);
    const promise=Promise.resolve().then(()=>getChart(history,true)).catch(error=>{if(chartCache.get(key)?.promise===promise)chartCache.delete(key);throw error;});
    chartCache.set(key,{promise,until:now+300000});return promise;
  }
  const generating=new Set();
  async function generate(key,work) {if(generating.has(key))fail(409,'Esta análise já está sendo gerada.');generating.add(key);try{return await work();}finally{generating.delete(key);}}
  async function getTeamReport(db,key) {
    const r=db.prepare('SELECT r.*,s.Payload FROM RelatorioEquipe r LEFT JOIN RelatorioSnapshot s ON s.IdRelatorio=r.IdRelatorio WHERE r.IdRelatorio=?').get(id(key));
    if(!r)fail(404,'Relatório não encontrado.');
    if(!r.Payload)fail(409,'Este relatório legado ainda não possui snapshot de participantes e exportação segura. Gere um relatório semanal com as avaliações datadas.');
    const saved=parse(decrypt(r.Payload));
    // Relatórios gerados antes do spaCy: anonimiza na hora de exibir (o arquivo salvo não muda).
    if(!saved.anonimizado&&saved.grupo?.explicabilidade?.length)saved.grupo={...saved.grupo,explicabilidade:await anonymizeExplainability(bridge,saved.grupo.explicabilidade)};
    return teamSnapshot(saved);
  }
  async function download(res,snapshot,individual,format) {
    const {html}=await bridge({operation:'render',snapshot,individual});
    if(format==='html'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Disposition':'attachment; filename="relatorio-niksen.html"','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox"});res.end(html);return;}
    const {pdf}=await bridge({operation:'pdf',html});res.writeHead(200,{'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="relatorio-niksen.pdf"','Cache-Control':'no-store'});res.end(Buffer.from(pdf,'base64'));
  }
  async function generatePersonalReport(db,user,evaluationId) {
    const dados=ownData(db,user,evaluationId);
    const row=db.prepare('SELECT * FROM Avaliacao WHERE IdAvaliacao=? AND IdUsuario=?').get(dados.id_avaliacao,user.IdUsuario);
    if(!assessmentState(db,row).pronta)fail(409,'Termine a conversa e responda todos os 12 itens para concluir a análise. Os scores também precisam estar salvos pelo Agente 1.');
    const all=userAssessments(db,user.IdUsuario);const index=all.findIndex(a=>a.id===dados.id_avaliacao);
    dados.historico=all.slice(0,index+1).filter(a=>a.pronta).map(a=>({data:a.data,score_geral:a.score_geral}));
    return generate('own:'+dados.id_avaliacao,async()=>{
      const grafico_b64=await getChart(dados.historico,true);
      const result=await bridge({operation:'analyze',dados:{...dados,respostas:dados.respostas.map(r=>({pilar:r.pilar,pergunta:r.pergunta,nota:r.nota}))},grafico_b64,individual:true});
      const value=personalSnapshot({dados,analise:result.analise,fontes:result.fontes,grafico_b64,geradoEm:new Date().toISOString()},user.PublicId);
      value.dados.margem_erro=dados.margem_erro;
      db.prepare('INSERT INTO RelatorioSnapshot(IdAvaliacao,Payload) VALUES (?,?) ON CONFLICT(IdAvaliacao) DO UPDATE SET Payload=excluded.Payload').run(dados.id_avaliacao,encrypt(JSON.stringify(value)));
      return value;
    });
  }
  const handler = async ({req,res,url,user,db,data}) => {
    const p=url.pathname,method=req.method;
    if(p==='/api/me/acompanhamento/version'&&method==='GET'){
      json(res,200,{version:personalRevision(db,user.IdUsuario,userAssessments(db,user.IdUsuario))});return true;
    }
    if(p==='/api/me/acompanhamento'&&method==='GET'){
      const evaluations=userAssessments(db,user.IdUsuario);
      const selection=url.searchParams.get('evaluation');
      const selected=selection?evaluations.find(a=>a.id===id(selection)):evaluations.at(-1);
      if(selection&&!selected)fail(404,'Avaliação não encontrada.');
      const index=evaluations.indexOf(selected);
      const history=evaluations.slice(0,index+1).filter(a=>a.pronta).map(a=>({data:a.data,score_geral:a.score_geral})).slice(-1000);
      let grafico_b64=null,erro_grafico=null;
      if(history.length>=2){try{grafico_b64=await personalChart(user.IdUsuario,history);}catch{erro_grafico='Não foi possível carregar o gráfico. Tentaremos novamente automaticamente.';}}
      let analise=null,fontes=[],gerado_em=null,respostas=[];
      if(selected){
        const saved=db.prepare('SELECT Payload FROM RelatorioSnapshot WHERE IdAvaliacao=?').get(selected.id);
        if(saved){
          try{
            const decoded=personalSnapshot(parse(decrypt(saved.Payload)),user.PublicId);
            analise=decoded.analise??null;fontes=decoded.fontes??[];gerado_em=decoded.geradoEm??null;
          }catch{analise=null;fontes=[];gerado_em=null;}
        }
        if(selected.pronta)respostas=redactEmails(interactions(db,selected.id));
      }
      json(res,200,{acompanhamento:{version:personalRevision(db,user.IdUsuario,evaluations),avaliacao:selected||null,avaliacoes:evaluations.map(a=>({id:a.id,data:a.data,completa:a.completa})),historico:history,grafico_b64,erro_grafico,analise,fontes,gerado_em,respostas}});return true;
    }
    if(p.startsWith('/api/rh/')) {
      if(!user.IsRH||user.IsADM)fail(403,'Relatórios de equipe são exclusivos do RH. O ADM não tem acesso.');
      if(p==='/api/rh/teams'&&method==='GET'){
        json(res,200,{teams:db.prepare('SELECT e.IdEquipe AS id,e.NomeEquipe AS nome,e.Ativa AS ativa,(SELECT COUNT(*) FROM RelatorioEquipe r WHERE r.IdEquipe=e.IdEquipe) AS relatorios FROM Equipe e WHERE e.Ativa=1 OR EXISTS(SELECT 1 FROM RelatorioEquipe r WHERE r.IdEquipe=e.IdEquipe) ORDER BY e.NomeEquipe').all()});return true;
      }
      const list=p.match(/^\/api\/rh\/teams\/(\d+)\/reports$/);
      if(list){const team=id(list[1]);if(!db.prepare('SELECT 1 FROM Equipe WHERE IdEquipe=?').get(team))fail(404,'Equipe não encontrada.');
        if(method==='GET'){json(res,200,{reports:db.prepare('SELECT r.IdRelatorio AS id,r.DataRelatorio AS data,s.InicioSemana AS inicio,s.FimSemana AS fim FROM RelatorioEquipe r LEFT JOIN RelatorioSnapshot s ON s.IdRelatorio=r.IdRelatorio WHERE r.IdEquipe=? ORDER BY r.DataRelatorio DESC,r.IdRelatorio DESC').all(team)});return true;}
        if(method==='POST'){
          const input=await data();const period=week(input.date);const key=`team:${team}:${period.start}`;
          const value=await generate(key,async()=>{
            if(db.prepare('SELECT 1 FROM RelatorioEquipe WHERE IdEquipe=? AND DataRelatorio=?').get(team,period.start))fail(409,'Já existe um relatório para esta semana.');
            const grupo=aggregate(db,team,period);
            const grafico_b64=await getChart(grupo.historico,false);
            const {ids_participantes,explicabilidade,...analysisData}=grupo;
            const result=await bridge({operation:'analyze',dados:redactEmails(analysisData),grafico_b64,individual:false});
            const anonimo={...grupo,explicabilidade:await anonymizeExplainability(bridge,grupo.explicabilidade)};
            const snapshot=teamSnapshot({grupo:anonimo,analise:result.analise,fontes:result.fontes,grafico_b64,inicio:period.start,fim:period.end,geradoEm:new Date().toISOString(),anonimizado:true});
            return transaction(db,()=>{
              if(db.prepare('SELECT 1 FROM RelatorioEquipe WHERE IdEquipe=? AND DataRelatorio=?').get(team,period.start))fail(409,'Já existe um relatório para esta semana.');
              const r=db.prepare('INSERT INTO RelatorioEquipe(IdEquipe,DataRelatorio,ScoreGeral,MargemErroGeral,ScorePilaresJSON,MargemErroPilaresJSON,AnaliseAgente,ConclusaoAgente) VALUES (?,?,?,?,?,?,?,?)').run(team,period.start,grupo.score_geral,grupo.margem_erro,JSON.stringify(Object.fromEntries(Object.entries(grupo.pilares).map(([k,v])=>[k,v.score]))),JSON.stringify(Object.fromEntries(Object.entries(grupo.pilares).map(([k,v])=>[k,v.margem_erro]))),JSON.stringify(snapshot.analise),snapshot.analise?.conclusao_grupo??null);
              db.prepare('INSERT INTO RelatorioSnapshot(IdRelatorio,InicioSemana,FimSemana,Payload) VALUES (?,?,?,?)').run(r.lastInsertRowid,period.start,period.end,encrypt(JSON.stringify(snapshot)));return {id:Number(r.lastInsertRowid)};
            });
          });json(res,201,value);return true;
        }
      }
      const report=p.match(/^\/api\/rh\/reports\/(\d+)(?:\/(pdf|html))?$/);
      if(report&&method==='GET'){const snapshot=await getTeamReport(db,report[1]);if(report[2])await download(res,snapshot,false,report[2]);else json(res,200,{report:snapshot});return true;}
    }
    if(p==='/api/me/evaluations'&&method==='GET'){json(res,200,{evaluations:db.prepare('SELECT IdAvaliacao AS id,Data AS data,ItensFaltantes AS itens_faltantes FROM Avaliacao WHERE IdUsuario=? ORDER BY Data DESC,IdAvaliacao DESC').all(user.IdUsuario)});return true;}
    const mine=p.match(/^\/api\/me\/evaluations\/(\d+)(?:\/(generate|pdf|html))?$/);
    if(mine){const dados=ownData(db,user,mine[1]);const saved=db.prepare('SELECT Payload FROM RelatorioSnapshot WHERE IdAvaliacao=?').get(dados.id_avaliacao);let snapshot=personalSnapshot(saved?parse(decrypt(saved.Payload)):{dados,analise:null,fontes:[],grafico_b64:null},user.PublicId);snapshot.dados.margem_erro??=dados.margem_erro;
      if(mine[2]==='generate'&&method==='POST'){
        snapshot=await generatePersonalReport(db,user,dados.id_avaliacao);
        json(res,200,{report:snapshot});return true;
      }
      if(method==='GET'){
        const state=assessmentState(db,db.prepare('SELECT * FROM Avaliacao WHERE IdAvaliacao=?').get(dados.id_avaliacao));
        if(!state.pronta){snapshot=personalSnapshot({dados:{...dados,score_geral:state.score_geral,pilares:state.pilares},analise:null,fontes:[],grafico_b64:null},user.PublicId);snapshot.dados.margem_erro=null;if(['pdf','html'].includes(mine[2]))fail(409,'Termine a conversa e responda todos os itens antes de exportar a análise.');}
        if(['pdf','html'].includes(mine[2]))await download(res,snapshot,true,mine[2]);else if(!mine[2])json(res,200,{report:snapshot});else return false;return true;
      }
    }
    return false;
  };
  return Object.assign(handler, { generatePersonalReport });
}
