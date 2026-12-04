import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// Only for the browser regression test. Keep all model traffic on loopback and
// refuse a real database. The original Python BAT collector still runs.
if(!process.env.NIKSEN_DB_PATH||!process.env.UI_MODEL_PORT)throw Error('Use npm run test:chat-ui to run the isolated fixture.');
const target=path.resolve(process.env.NIKSEN_DB_PATH),relative=path.relative(os.tmpdir(),target);
if(!relative||relative.startsWith('..')||path.isAbsolute(relative)||!path.basename(path.dirname(target)).startsWith('niksen-chat-qa-')||path.basename(target)!=='test.db')throw Error('The browser fixture requires its own temporary database.');
const modelPort=Number(process.env.UI_MODEL_PORT);
Object.assign(process.env,{OPENAI_BASE_URL:`http://127.0.0.1:${modelPort}/v1`,LOCAL_MODEL:'fixture',LLM_BACKEND:'openai'});
const {openDatabase}=await import('../../database.mjs');
const {encrypt,loginIndex,hashPassword}=await import('../../security.mjs');
const db=openDatabase();
db.prepare('INSERT INTO Usuario(Login,LoginHash,Senha,TrocarSenha) VALUES (?,?,?,0)').run(encrypt('adm@fixture.test'),loginIndex('adm@fixture.test'),await hashPassword('fixture-password-2026!'));db.close();
const items=JSON.parse(fs.readFileSync('backend/agent1-items.json','utf8'));
let first=true;
const server=http.createServer(async(req,res)=>{
  res.setHeader('content-type','application/json');
  if(req.url.endsWith('/models')){res.end(JSON.stringify({data:[{id:'fixture'}]}));return;}
  if(first){first=false;await new Promise(resolve=>setTimeout(resolve,1500));}
  let raw='';for await(const chunk of req)raw+=chunk;const input=JSON.parse(raw);let message;
  if(input.response_format){
    const schema=input.response_format.json_schema.schema;
    const value=schema.properties.nota?{raciocinio:'Fixture frequency',nota:3,pergunta_era_sobre_o_item:true}:Object.fromEntries(Object.keys(schema.properties).map(key=>[key,{frequencia:'nao_mencionado',evidencia:''}]));
    message={role:'assistant',content:JSON.stringify(value)};
  }else{
    const realUsers=input.messages.filter(m=>m.role==='user'&&typeof m.content==='string'&&!m.content.startsWith('['));
    const registered=new Set(input.messages.flatMap(m=>(m.tool_calls||[]).filter(t=>t.function.name==='registrar_campo').map(t=>JSON.parse(t.function.arguments).campo)));
    const next=Object.keys(items).find(key=>!registered.has(key));
    if(input.messages.at(-1).role==='user'&&realUsers.length>=2&&next){
      message={role:'assistant',content:'',tool_calls:[{id:'fixture_'+Date.now(),type:'function',function:{name:'registrar_campo',arguments:JSON.stringify({campo:next,valor:3,justificativa:'"'+realUsers.at(-1).content+'"'})}}]};
    }else message={role:'assistant',content:'Como tem sido sua rotina de trabalho nesta semana?'};
  }
  res.end(JSON.stringify({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]}));
});
server.listen(modelPort,'127.0.0.1');
await import('../../../frontend/server.mjs');
