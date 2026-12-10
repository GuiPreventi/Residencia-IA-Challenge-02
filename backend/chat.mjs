import fs from 'node:fs';
import {randomToken,digestToken,encrypt} from './security.mjs';
import {transaction} from './database.mjs';
import {createAgentWorker} from './agent1-worker.mjs';

const items=JSON.parse(fs.readFileSync(new URL('./agent1-items.json',import.meta.url),'utf8'));
const frequency=['','Nunca','Raramente','Algumas vezes','Com frequência','Sempre'];
const activeStates=['active','incomplete'];
const mean=values=>values.length?Math.round(values.reduce((sum,n)=>sum+n,0)/values.length*100)/100:null;
const sem=values=>values.length<2?null:Math.round(Math.sqrt(values.reduce((sum,n)=>sum+(n-values.reduce((a,b)=>a+b,0)/values.length)**2,0)/(values.length-1))/Math.sqrt(values.length)*100)/100;
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date());
const formatTotal=ms=>{const s=Math.max(0,Math.floor(ms/1000));return `${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;};

export function createChat({db,fail,json,workerFactory=createAgentWorker}){
  const sessions=new Map(),starting=new Set();
  function rowFor(user,id){const row=db.prepare('SELECT * FROM ConversaAgente1 WHERE IdConversa=? AND IdUsuario=?').get(id,user.IdUsuario);if(!row)fail(404,'Conversa não encontrada.');return row;}
  function validSession(user){if(!db.prepare('SELECT 1 FROM SessaoWeb s JOIN Usuario u ON s.IdUsuario=u.IdUsuario WHERE s.TokenHash=? AND s.ExpiraEm>? AND u.Ativo=1').get(user.TokenHash,Date.now()))fail(401,'Sua sessão expirou. Entre novamente.');}
  function clear(id,state='expired'){
    if(state==='cancelled'){
      const row=db.prepare('SELECT IdAvaliacao FROM ConversaAgente1 WHERE IdConversa=? AND Estado IN (?,?)').get(id,'active','incomplete');
      if(row?.IdAvaliacao)db.prepare('DELETE FROM Avaliacao WHERE IdAvaliacao=? AND ScoreGeral IS NULL').run(row.IdAvaliacao);
    }
    const memory=sessions.get(id);
    if(memory){
      if(state==='cancelled'&&!memory.closed&&memory.publicId){
        console.log(`[AFD-TIMER] session=${String(memory.publicId).slice(0,12)} | turno=${memory.turns||0} | estado=ABORTED | turno_s=0.00 | total=${formatTotal(Date.now()-(memory.startedAt||Date.now()))}`);
      }
      memory.worker?.stop();memory.messages=[];sessions.delete(id);
    }
    db.prepare('UPDATE ConversaAgente1 SET Estado=?,AtualizadaEm=? WHERE IdConversa=? AND Estado IN (?,?)').run(state,Date.now(),id,'active','incomplete');
  }
  function cancelUser(userId){for(const row of db.prepare('SELECT IdConversa FROM ConversaAgente1 WHERE IdUsuario=?').all(userId))clear(row.IdConversa,'cancelled');}
  function clean(){for(const [id,m] of sessions)if(Date.now()-m.updated>1800000&&!m.busy)clear(id);while(sessions.size>100){const old=[...sessions].find(([,m])=>m.closed);if(!old)break;clear(old[0]);}}
  const timer=setInterval(clean,60000);timer.unref();
  function view(row){const m=sessions.get(row.IdConversa);return {id:row.IdConversa,state:row.Estado,turn:row.Versao,evaluationId:row.IdAvaliacao,messages:m?.messages||[],answered:m?.answered??null,busy:!!m?.busy};}
  function save(row,answers){
    if(!Array.isArray(answers)||answers.length>12)fail(503,'O Agente 1 retornou dados inválidos.');
    const seen=new Set();
    for(const answer of answers){if(!answer||typeof answer.key!=='string'||!Object.hasOwn(items,answer.key)||seen.has(answer.key)||!Number.isInteger(answer.nota)||answer.nota<1||answer.nota>5||['pergunta','resposta','justificativa'].some(field=>answer[field]!==undefined&&(typeof answer[field]!=='string'||answer[field].length>2000)))fail(503,'O Agente 1 retornou dados inválidos.');seen.add(answer.key);}
    const missing=12-answers.length,pillars={};
    for(const answer of answers)(pillars[items[answer.key].pilar]??=[]).push(answer.nota);
    const scores=Object.fromEntries(Object.entries(pillars).map(([name,notes])=>[name,mean(notes)]));
    const errors=Object.fromEntries(Object.entries(pillars).map(([name,notes])=>[name,sem(notes)]));
    let evaluation=row.IdAvaliacao;
    if(!evaluation)evaluation=Number(db.prepare('INSERT INTO Avaliacao(IdUsuario,IdEquipeColeta,Data,ItensFaltantes) VALUES (?,?,?,?)').run(row.IdUsuario,row.IdEquipe,today(),missing).lastInsertRowid);
    db.prepare('UPDATE Avaliacao SET ScoreGeral=?,ScorePilaresJSON=?,MargemErroGeral=?,MargemErroPilaresJSON=?,ItensFaltantes=? WHERE IdAvaliacao=? AND IdUsuario=?').run(missing?null:mean(answers.map(a=>a.nota)),missing?null:JSON.stringify(scores),missing?null:sem(answers.map(a=>a.nota)),missing?null:JSON.stringify(errors),missing,evaluation,row.IdUsuario);
    db.prepare('DELETE FROM Respostas WHERE IdAvaliacao=?').run(evaluation);
    // Explicabilidade: a resposta da pessoa, a justificativa da nota e a pergunta feita pelo Agente 1 são gravadas criptografadas.
    const secret=text=>typeof text==='string'&&text.trim()?encrypt(text.trim()):null;
    for(const answer of answers){const item=items[answer.key];db.prepare('INSERT INTO Respostas(IdAvaliacao,Pilar,Pergunta,Resposta,Nota,JustificativaAgente,PerguntaAgente) VALUES (?,?,?,?,?,?,?)').run(evaluation,item.pilar,item.pergunta,secret(answer.resposta)??frequency[answer.nota],answer.nota,secret(answer.justificativa)??`Frequência validada pelo Agente 1 para o item ${item.codigo}.`,secret(answer.pergunta));}
    return evaluation;
  }
  async function advance(user,id,command,userMessage){
    const memory=sessions.get(id);if(!memory)fail(409,'A conversa expirou. Inicie uma nova conversa.');
    if(memory.busy)fail(409,'Aguarde a resposta anterior.');
    memory.busy=true;
    if(command?.operation==='message')memory.turns=(memory.turns||0)+1;
    try{
      const result=await memory.worker.call(command);
      validSession(user);
      const row=rowFor(user,id);
      if(!activeStates.includes(row.Estado))fail(409,'Esta conversa já foi encerrada.');
      if(!['active','completed','incomplete','risk','cancelled','error'].includes(result.state)||!Number.isInteger(result.answered)||result.answered<0||result.answered>12||!Array.isArray(result.messages)||result.messages.some(text=>typeof text!=='string'||text.length>12000))fail(503,'O Agente 1 retornou uma resposta inválida.');
      let evaluation=row.IdAvaliacao;
      transaction(db,()=>{
        if(['risk','cancelled'].includes(result.state)&&evaluation){db.prepare('DELETE FROM Avaliacao WHERE IdAvaliacao=? AND IdUsuario=? AND ScoreGeral IS NULL').run(evaluation,user.IdUsuario);evaluation=null;}
        if(['completed','incomplete'].includes(result.state)){
          if(result.answers?.length!==result.answered)fail(503,'A contagem de itens do coletor é inválida.');
          if(result.state==='completed'&&result.answers?.length!==12)fail(503,'A coleta não contém todos os 12 itens.');
          evaluation=save(row,result.answers);
        }
        db.prepare('UPDATE ConversaAgente1 SET Estado=?,Versao=Versao+1,IdAvaliacao=?,AtualizadaEm=? WHERE IdConversa=?').run(result.state,evaluation,Date.now(),id);
      });
      if(userMessage)memory.messages.push({role:'user',text:userMessage});
      memory.messages.push(...result.messages.map(text=>({role:'assistant',text})));
      memory.answered=result.answered;memory.updated=Date.now();
      if(!activeStates.includes(result.state)){memory.worker.stop();memory.closed=true;}
      return {...view(rowFor(user,id)),busy:false};
    }catch(error){
      clear(id,'error');throw error;
    }finally{memory.busy=false;}
  }
  async function route({req,res,url,user,data}){
    if(!url.pathname.startsWith('/api/me/chat'))return false;
    clean();
    if(url.pathname==='/api/me/chat'&&req.method==='GET'){
      const row=db.prepare('SELECT * FROM ConversaAgente1 WHERE IdUsuario=? ORDER BY ConsentimentoEm DESC,rowid DESC LIMIT 1').get(user.IdUsuario);
      if(row&&activeStates.includes(row.Estado)&&!sessions.has(row.IdConversa)){clear(row.IdConversa);row.Estado='expired';}
      json(res,200,{conversation:row?view(row):null});return true;
    }
    if(url.pathname==='/api/me/chat/start'&&req.method==='POST'){
      const input=await data();if(input.consent!==true)fail(400,'Confirme seu consentimento antes de iniciar.');
      if(starting.has(user.IdUsuario))fail(409,'Aguarde o início da conversa.');
      const existing=db.prepare('SELECT * FROM ConversaAgente1 WHERE IdUsuario=? AND Estado IN (?,?) ORDER BY ConsentimentoEm DESC LIMIT 1').get(user.IdUsuario,'active','incomplete');
      if(existing&&sessions.has(existing.IdConversa)){json(res,200,{conversation:view(existing)});return true;}
      if(existing)clear(existing.IdConversa);
      if([...sessions.values()].filter(m=>m.worker&&!m.closed).length>=10)fail(503,'O serviço de conversa está ocupado. Tente novamente em alguns minutos.');
      starting.add(user.IdUsuario);
      try{
        const id=randomToken(),now=Date.now();
        db.prepare('INSERT INTO ConversaAgente1(IdConversa,IdUsuario,IdEquipe,Estado,ConsentimentoEm,AtualizadaEm) VALUES (?,?,?,?,?,?)').run(id,user.IdUsuario,user.IdEquipe,'active',now,now);
        const worker=workerFactory();sessions.set(id,{worker,messages:[],busy:false,updated:now,startedAt:now,turns:0,publicId:user.PublicId,answered:0});
        const team=user.IdEquipe?db.prepare('SELECT NomeEquipe FROM Equipe WHERE IdEquipe=?').get(user.IdEquipe):null;
        const conversation=await advance(user,id,{operation:'start',context:{publicId:user.PublicId,teamId:user.IdEquipe,teamName:team?.NomeEquipe||null}});
        json(res,201,{conversation});return true;
      }finally{starting.delete(user.IdUsuario);}
    }
    const match=url.pathname.match(/^\/api\/me\/chat\/([A-Za-z0-9_-]{40,100})\/(messages|cancel|resume)$/);
    if(!match||req.method!=='POST')return false;
    const [,id,operation]=match,row=rowFor(user,id);
    if(operation==='cancel'){clear(id,'cancelled');json(res,200,{conversation:view(rowFor(user,id))});return true;}
    const input=await data(),memory=sessions.get(id);
    if(!memory)fail(409,'Esta conversa foi encerrada ou expirou. Inicie uma nova conversa.');
    if(operation==='messages'){
      if(typeof input.message!=='string'||!input.message.trim()||input.message.length>800)fail(400,'Escreva uma mensagem de até 800 caracteres.');
      const hash=digestToken(input.message);
      if(memory.last?.turn===input.turn&&memory.last.hash===hash){json(res,200,{conversation:view(row)});return true;}
      if(!Number.isInteger(input.turn)||input.turn!==row.Versao)fail(409,'A conversa foi atualizada. Abra-a novamente antes de enviar.');
      if(row.Estado!=='active')fail(409,'Retome os itens pendentes antes de continuar.');
      const conversation=await advance(user,id,{operation:'message',message:input.message},input.message);
      memory.last={turn:input.turn,hash};json(res,200,{conversation});return true;
    }
    if(row.Estado!=='incomplete')fail(409,'Não há itens pulados para retomar.');
    const conversation=await advance(user,id,{operation:'resume'});json(res,200,{conversation});return true;
  }
  return {route,cancelUser,close(){clearInterval(timer);for(const id of sessions.keys())clear(id);}};
}
