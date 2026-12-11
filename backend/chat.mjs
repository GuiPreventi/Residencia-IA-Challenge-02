import fs from 'node:fs';
import {randomToken,digestToken,encrypt,decrypt} from './security.mjs';
import {transaction} from './database.mjs';
import {createAgentWorker} from './agent1-worker.mjs';

const items=JSON.parse(fs.readFileSync(new URL('./agent1-items.json',import.meta.url),'utf8'));
const frequency=['','Nunca','Raramente','Algumas vezes','Com frequência','Sempre'];
const activeStates=['active','incomplete'];
const DRAFT_TTL_MS=7*24*60*60*1000;
const MAX_STORED_MESSAGES=84;
const mean=values=>values.length?Math.round(values.reduce((sum,n)=>sum+n,0)/values.length*100)/100:null;
const sem=values=>values.length<2?null:Math.round(Math.sqrt(values.reduce((sum,n)=>sum+(n-values.reduce((a,b)=>a+b,0)/values.length)**2,0)/(values.length-1))/Math.sqrt(values.length)*100)/100;
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date());
const formatTotal=ms=>{const s=Math.max(0,Math.floor(ms/1000));return `${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;};

export function createChat({db,fail,json,workerFactory=createAgentWorker,onEvaluationCompleted=null}){
  const sessions=new Map(),starting=new Set(),restoring=new Set();
  function rowFor(user,id){const row=db.prepare('SELECT * FROM ConversaAgente1 WHERE IdConversa=? AND IdUsuario=?').get(id,user.IdUsuario);if(!row)fail(404,'Conversa não encontrada.');return row;}
  function validSession(user){if(!db.prepare('SELECT 1 FROM SessaoWeb s JOIN Usuario u ON s.IdUsuario=u.IdUsuario WHERE s.TokenHash=? AND s.ExpiraEm>? AND u.Ativo=1').get(user.TokenHash,Date.now()))fail(401,'Sua sessão expirou. Entre novamente.');}
  function isDraftExpired(row,now=Date.now()){return !row||now-Number(row.AtualizadaEm||0)>DRAFT_TTL_MS;}
  function encodeDraft({afd,messages,answered,turns,elapsedSeconds,lastQuestion}){
    const trimmed=(Array.isArray(messages)?messages:[])
      .filter(m=>m&&['user','assistant'].includes(m.role)&&typeof m.text==='string')
      .slice(-MAX_STORED_MESSAGES)
      .map(m=>({role:m.role,text:m.text.slice(0,2000)}));
    return encrypt(JSON.stringify({
      v:1,
      afd,
      messages:trimmed,
      answered:Number.isInteger(answered)?answered:0,
      turns:Number.isInteger(turns)?turns:0,
      elapsedSeconds:typeof elapsedSeconds==='number'&&Number.isFinite(elapsedSeconds)?Math.max(0,elapsedSeconds):0,
      lastQuestion:String(lastQuestion||'').slice(0,2000),
    }));
  }
  function decodeDraft(row){
    if(typeof row?.RascunhoCifrado!=='string'||!row.RascunhoCifrado)return null;
    try{
      const parsed=JSON.parse(decrypt(row.RascunhoCifrado));
      if(!parsed||parsed.v!==1||!parsed.afd||typeof parsed.afd!=='object'||!Array.isArray(parsed.messages)||!Number.isInteger(parsed.answered))return null;
      return parsed;
    }catch{
      return null;
    }
  }
  function suspend(id){
    const memory=sessions.get(id);
    if(memory){memory.worker?.stop();memory.messages=[];sessions.delete(id);}
  }
  function expireDraft(id){
    suspend(id);
    db.prepare('UPDATE ConversaAgente1 SET Estado=?,RascunhoCifrado=NULL,AtualizadaEm=? WHERE IdConversa=? AND Estado IN (?,?)').run('expired',Date.now(),id,'active','incomplete');
  }
  function clear(id,state='expired'){
    const memory=sessions.get(id);
    const existingRow=db.prepare('SELECT c.IdAvaliacao,c.RascunhoCifrado,u.PublicId FROM ConversaAgente1 c JOIN Usuario u ON u.IdUsuario=c.IdUsuario WHERE c.IdConversa=? AND c.Estado IN (?,?)').get(id,'active','incomplete');
    if(state==='cancelled'&&existingRow?.IdAvaliacao){
      db.prepare('DELETE FROM Avaliacao WHERE IdAvaliacao=? AND ScoreGeral IS NULL').run(existingRow.IdAvaliacao);
    }
    if(memory){
      if(state==='cancelled'&&!memory.closed&&memory.publicId){
        console.log(`[AFD-TIMER] session=${String(memory.publicId).slice(0,12)} | turno=${memory.turns||0} | estado=ABORTED | turno_s=0.00 | total=${formatTotal(Date.now()-(memory.startedAt||Date.now()))}`);
      }
      memory.worker?.stop();memory.messages=[];sessions.delete(id);
    }else if(state==='cancelled'&&existingRow?.RascunhoCifrado){
      const draft=decodeDraft(existingRow);
      console.log(`[AFD-TIMER] session=${String(existingRow.PublicId||'').slice(0,12)} | turno=${draft?.turns||0} | estado=ABORTED | turno_s=0.00 | total=${formatTotal((draft?.elapsedSeconds||0)*1000)}`);
    }
    db.prepare('UPDATE ConversaAgente1 SET Estado=?,RascunhoCifrado=NULL,AtualizadaEm=? WHERE IdConversa=? AND Estado IN (?,?)').run(state,Date.now(),id,'active','incomplete');
  }
  function cancelUser(userId){for(const row of db.prepare('SELECT IdConversa FROM ConversaAgente1 WHERE IdUsuario=?').all(userId))clear(row.IdConversa,'cancelled');}
  function suspendUser(userId){for(const row of db.prepare('SELECT IdConversa FROM ConversaAgente1 WHERE IdUsuario=? AND Estado IN (?,?)').all(userId,'active','incomplete'))suspend(row.IdConversa);}
  function clean(){
    for(const [id,m] of sessions){
      if(Date.now()-m.updated>1800000&&!m.busy){
        const row=db.prepare('SELECT Estado,RascunhoCifrado,AtualizadaEm FROM ConversaAgente1 WHERE IdConversa=?').get(id);
        if(row?.Estado==='active'&&!isDraftExpired(row)&&decodeDraft(row))suspend(id);
        else clear(id);
      }
    }
    while(sessions.size>100){const old=[...sessions].find(([,m])=>m.closed);if(!old)break;clear(old[0]);}
  }
  const timer=setInterval(clean,60000);timer.unref();
  function view(row,draft=null){
    const m=sessions.get(row.IdConversa);
    if(m){
      const lastAssistant=[...m.messages].reverse().find(msg=>msg.role==='assistant')?.text||null;
      return {id:row.IdConversa,state:row.Estado,turn:row.Versao,evaluationId:row.IdAvaliacao,messages:m.messages,answered:m.answered??null,busy:!!m.busy,resumed:!!m.resumed,lastQuestion:lastAssistant,expiresAt:row.AtualizadaEm+DRAFT_TTL_MS};
    }
    if(row.Estado==='active'&&draft){
      const lastAssistant=draft.lastQuestion||[...draft.messages].reverse().find(msg=>msg.role==='assistant')?.text||null;
      return {id:row.IdConversa,state:row.Estado,turn:row.Versao,evaluationId:row.IdAvaliacao,messages:draft.messages,answered:draft.answered??0,busy:false,resumed:true,lastQuestion:lastAssistant,expiresAt:row.AtualizadaEm+DRAFT_TTL_MS};
    }
    return {id:row.IdConversa,state:row.Estado,turn:row.Versao,evaluationId:row.IdAvaliacao,messages:[],answered:null,busy:false,resumed:false,lastQuestion:null,expiresAt:null};
  }
  function loadActiveConversation(user){
    const row=db.prepare('SELECT * FROM ConversaAgente1 WHERE IdUsuario=? ORDER BY ConsentimentoEm DESC,rowid DESC LIMIT 1').get(user.IdUsuario);
    if(!row)return {row:null,draft:null};
    if(!activeStates.includes(row.Estado))return {row,draft:null};
    if(isDraftExpired(row)){expireDraft(row.IdConversa);row.Estado='expired';row.RascunhoCifrado=null;return {row,draft:null};}
    if(sessions.has(row.IdConversa))return {row,draft:null};
    const draft=decodeDraft(row);
    if(!draft){expireDraft(row.IdConversa);row.Estado='expired';row.RascunhoCifrado=null;return {row,draft:null};}
    return {row,draft};
  }
  async function ensureWorker(user,row){
    const existing=sessions.get(row.IdConversa);
    if(existing)return existing;
    if(isDraftExpired(row)){expireDraft(row.IdConversa);fail(409,'Esta conversa expirou. Inicie uma nova conversa.');}
    const draft=decodeDraft(row);
    if(!draft){expireDraft(row.IdConversa);fail(409,'Esta conversa expirou. Inicie uma nova conversa.');}
    if(restoring.has(row.IdConversa))fail(409,'Aguarde a resposta anterior.');
    if([...sessions.values()].filter(m=>m.worker&&!m.closed).length>=10)fail(503,'O serviço de conversa está ocupado. Tente novamente em alguns minutos.');
    restoring.add(row.IdConversa);
    const worker=workerFactory();
    try{
      const team=row.IdEquipe?db.prepare('SELECT NomeEquipe FROM Equipe WHERE IdEquipe=?').get(row.IdEquipe):null;
      await worker.call({operation:'restore',context:{publicId:user.PublicId,teamId:row.IdEquipe,teamName:team?.NomeEquipe||null},state:draft.afd});
      const now=Date.now();
      const memory={
        worker,
        messages:[...draft.messages],
        busy:false,
        updated:now,
        startedAt:now-Math.round((draft.elapsedSeconds||0)*1000),
        turns:draft.turns||0,
        publicId:user.PublicId,
        answered:draft.answered,
        resumed:true,
      };
      sessions.set(row.IdConversa,memory);
      return memory;
    }catch(error){
      worker.stop();
      throw error;
    }finally{
      restoring.delete(row.IdConversa);
    }
  }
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
    const nextTurns=command?.operation==='message'?(memory.turns||0)+1:(memory.turns||0);
    try{
      let result;
      try{
        result=await memory.worker.call(command);
      }catch(workerError){
        const currentRow=db.prepare('SELECT Estado,RascunhoCifrado FROM ConversaAgente1 WHERE IdConversa=?').get(id);
        if(currentRow?.Estado==='active'&&decodeDraft(currentRow))suspend(id);
        else clear(id,'error');
        throw workerError;
      }
      validSession(user);
      const row=rowFor(user,id);
      if(!activeStates.includes(row.Estado))fail(409,'Esta conversa já foi encerrada.');
      if(!['active','completed','incomplete','risk','cancelled','error'].includes(result.state)||!Number.isInteger(result.answered)||result.answered<0||result.answered>12||!Array.isArray(result.messages)||result.messages.some(text=>typeof text!=='string'||text.length>12000))fail(503,'O Agente 1 retornou uma resposta inválida.');
      const nextMessages=[
        ...memory.messages,
        ...(userMessage?[{role:'user',text:userMessage}]:[]),
        ...result.messages.map(text=>({role:'assistant',text})),
      ];
      let encryptedDraft=null;
      if(result.state==='active'&&result.stateSnapshot&&typeof result.stateSnapshot==='object'){
        encryptedDraft=encodeDraft({
          afd:result.stateSnapshot,
          messages:nextMessages,
          answered:result.answered,
          turns:nextTurns,
          elapsedSeconds:result.stateSnapshot.elapsed_seconds??Math.round((Date.now()-(memory.startedAt||Date.now()))/1000),
          lastQuestion:result.messages.at(-1)||'',
        });
      }
      let evaluation=row.IdAvaliacao;
      transaction(db,()=>{
        if(['risk','cancelled'].includes(result.state)&&evaluation){db.prepare('DELETE FROM Avaliacao WHERE IdAvaliacao=? AND IdUsuario=? AND ScoreGeral IS NULL').run(evaluation,user.IdUsuario);evaluation=null;}
        if(['completed','incomplete'].includes(result.state)){
          if(result.answers?.length!==result.answered)fail(503,'A contagem de itens do coletor é inválida.');
          if(result.state==='completed'&&result.answers?.length!==12)fail(503,'A coleta não contém todos os 12 itens.');
          evaluation=save(row,result.answers);
        }
        db.prepare('UPDATE ConversaAgente1 SET Estado=?,Versao=Versao+1,IdAvaliacao=?,AtualizadaEm=?,RascunhoCifrado=? WHERE IdConversa=?').run(result.state,evaluation,Date.now(),encryptedDraft,id);
      });
      memory.messages=nextMessages;
      memory.turns=nextTurns;
      memory.answered=result.answered;
      memory.updated=Date.now();
      if(command?.operation==='message')memory.resumed=false;
      if(!activeStates.includes(result.state)){memory.worker.stop();memory.closed=true;}
      if(result.state==='completed'&&evaluation&&typeof onEvaluationCompleted==='function'){
        try{
          await onEvaluationCompleted(user,evaluation);
        }catch(analysisError){
          console.error('Análise individual pós-conclusão indisponível:',analysisError?.message||analysisError?.code||'erro');
        }
      }
      return {...view(rowFor(user,id)),busy:false};
    }catch(error){
      if(sessions.has(id))clear(id,'error');
      throw error;
    }finally{memory.busy=false;}
  }
  async function route({req,res,url,user,data}){
    if(!url.pathname.startsWith('/api/me/chat'))return false;
    clean();
    if(url.pathname==='/api/me/chat'&&req.method==='GET'){
      const {row,draft}=loadActiveConversation(user);
      json(res,200,{conversation:row?view(row,draft):null});return true;
    }
    if(url.pathname==='/api/me/chat/active'&&req.method==='GET'){
      const {row,draft}=loadActiveConversation(user);
      if(row&&row.Estado==='active'){
        const conversation=view(row,draft);
        json(res,200,{active:true,answeredCount:conversation.answered??0,totalItems:12,lastQuestion:conversation.lastQuestion,messages:conversation.messages,conversation});
        return true;
      }
      json(res,200,{active:false,answeredCount:0,totalItems:12,lastQuestion:null,messages:[],conversation:null});return true;
    }
    if(url.pathname==='/api/me/chat/start'&&req.method==='POST'){
      const input=await data();if(input.consent!==true)fail(400,'Confirme seu consentimento antes de iniciar.');
      if(starting.has(user.IdUsuario))fail(409,'Aguarde o início da conversa.');
      const existing=db.prepare('SELECT * FROM ConversaAgente1 WHERE IdUsuario=? AND Estado IN (?,?) ORDER BY ConsentimentoEm DESC,rowid DESC LIMIT 1').get(user.IdUsuario,'active','incomplete');
      if(existing){
        if(isDraftExpired(existing)){expireDraft(existing.IdConversa);}
        else if(sessions.has(existing.IdConversa)){json(res,200,{conversation:view(existing)});return true;}
        else{
          const draft=decodeDraft(existing);
          if(draft){json(res,200,{conversation:view(existing,draft)});return true;}
          expireDraft(existing.IdConversa);
        }
      }
      if([...sessions.values()].filter(m=>m.worker&&!m.closed).length>=10)fail(503,'O serviço de conversa está ocupado. Tente novamente em alguns minutos.');
      starting.add(user.IdUsuario);
      try{
        const id=randomToken(),now=Date.now();
        db.prepare('INSERT INTO ConversaAgente1(IdConversa,IdUsuario,IdEquipe,Estado,ConsentimentoEm,AtualizadaEm) VALUES (?,?,?,?,?,?)').run(id,user.IdUsuario,user.IdEquipe,'active',now,now);
        const worker=workerFactory();sessions.set(id,{worker,messages:[],busy:false,updated:now,startedAt:now,turns:0,publicId:user.PublicId,answered:0,resumed:false});
        const team=user.IdEquipe?db.prepare('SELECT NomeEquipe FROM Equipe WHERE IdEquipe=?').get(user.IdEquipe):null;
        const conversation=await advance(user,id,{operation:'start',context:{publicId:user.PublicId,teamId:user.IdEquipe,teamName:team?.NomeEquipe||null}});
        json(res,201,{conversation});return true;
      }finally{starting.delete(user.IdUsuario);}
    }
    const match=url.pathname.match(/^\/api\/me\/chat\/([A-Za-z0-9_-]{40,100})\/(messages|cancel|resume)$/);
    if(!match||req.method!=='POST')return false;
    const [,id,operation]=match,row=rowFor(user,id);
    if(operation==='cancel'){clear(id,'cancelled');json(res,200,{conversation:view(rowFor(user,id))});return true;}
    const input=await data();
    let memory=sessions.get(id);
    if(operation==='messages'){
      if(typeof input.message!=='string'||!input.message.trim()||input.message.length>800)fail(400,'Escreva uma mensagem de até 800 caracteres.');
      const hash=digestToken(input.message);
      if(memory?.last?.turn===input.turn&&memory.last.hash===hash){json(res,200,{conversation:view(row)});return true;}
      if(!Number.isInteger(input.turn)||input.turn!==row.Versao)fail(409,'A conversa foi atualizada. Abra-a novamente antes de enviar.');
      if(row.Estado!=='active')fail(409,'Retome os itens pendentes antes de continuar.');
      if(!memory)memory=await ensureWorker(user,row);
      const conversation=await advance(user,id,{operation:'message',message:input.message},input.message);
      memory.last={turn:input.turn,hash};json(res,200,{conversation});return true;
    }
    if(!memory)fail(409,'Esta conversa foi encerrada ou expirou. Inicie uma nova conversa.');
    if(row.Estado!=='incomplete')fail(409,'Não há itens pulados para retomar.');
    const conversation=await advance(user,id,{operation:'resume'});json(res,200,{conversation});return true;
  }
  return {
    route,
    cancelUser,
    suspendUser,
    close(){
      clearInterval(timer);
      for(const id of [...sessions.keys()]){
        const row=db.prepare('SELECT Estado,RascunhoCifrado,AtualizadaEm FROM ConversaAgente1 WHERE IdConversa=?').get(id);
        if(row?.Estado==='active'&&!isDraftExpired(row)&&decodeDraft(row))suspend(id);
        else clear(id);
      }
    },
  };
}
