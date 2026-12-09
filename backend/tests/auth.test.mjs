import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApi } from '../api.mjs';
import { openDatabase } from '../database.mjs';
import { hashPassword, encrypt, loginIndex, decrypt } from '../security.mjs';

const db = openDatabase(':memory:');
const password = 'UmaSenhaDeTeste-2026!';
let base, server, deliveries = [], rejectMail = false;
const sessions = {};
before(async () => {
  process.env.CORPORATE_DOMAINS = 'empresa.test';
  const hash = await hashPassword(password);
  for (const [email,adm,rh] of [['adm@empresa.test',1,0],['rh@empresa.test',0,1],['pessoa@empresa.test',0,0]]) db.prepare('INSERT INTO Usuario(Login,LoginHash,Senha,IsADM,IsRH,TrocarSenha) VALUES (?,?,?,?,?,0)').run(encrypt(email),loginIndex(email),hash,adm,rh);
  const api = createApi({db, deliver:async(...args)=>{if(rejectMail)throw Error('SMTP recusado');deliveries.push(args);}});
  server=http.createServer((req,res)=>api.route(req,res));await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}`;
  for (const role of ['adm','rh','pessoa']) { const res=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:`${role}@empresa.test`,password})});const data=await res.json();sessions[role]={cookie:res.headers.get('set-cookie').split(';')[0],csrf:data.csrf}; }
});
after(async()=>{await new Promise(r=>server.close(r));db.close();});
async function call(role,path,method='GET',data,headers={}) { const s=sessions[role];const response=await fetch(base+'/api'+path,{method,headers:{'content-type':'application/json',cookie:s.cookie,'x-csrf-token':s.csrf,...headers},body:data?JSON.stringify(data):undefined});return {status:response.status,data:await response.json()}; }
test('ADM, RH e usuário têm sessões reais; senha errada é rejeitada',async()=>{for(const role of Object.keys(sessions))assert.equal((await call(role,'/session')).status,200);const r=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'adm@empresa.test',password:'incorreta'})});assert.equal(r.status,401);});
test('RH e usuário não podem administrar; CSRF e origem são conferidos',async()=>{assert.equal((await call('rh','/admin/users')).status,403);assert.equal((await call('pessoa','/admin/teams')).status,403);assert.equal((await call('adm','/admin/teams','POST',{nome:'Produto'},{'x-csrf-token':'errado'})).status,403);assert.equal((await call('adm','/admin/teams','POST',{nome:'Produto'},{origin:'https://externo.test'})).status,403);});
test('Sessões de todos os perfis e listagem ADM devolvem somente IDs públicos, sem credenciais',async()=>{
  for(const role of ['adm','rh','pessoa']) {
    const result=await call(role,'/session');
    assert.match(result.data.user.publicId,/^NKS-[A-F0-9]{32}$/);
    assert.equal(result.data.user.id,result.data.user.publicId);
    assert.ok(!JSON.stringify(result.data).includes('@'));
    for(const key of ['email','Login','Senha','LoginHash','IdUsuario'])assert.ok(!Object.hasOwn(result.data.user,key));
  }
  const result=await call('adm','/admin/users');
  assert.equal(result.status,200);
  assert.equal(new Set(result.data.users.map(u=>u.publicId)).size,result.data.users.length);
  for(const u of result.data.users){
    assert.match(u.id,/^NKS-[A-F0-9]{32}$/);
    assert.ok(u.email.includes('@'));
    assert.equal(u.nome,u.email);
    for(const key of ['Senha','Login','LoginHash','IdUsuario','NomeCifrado'])assert.ok(!Object.hasOwn(u,key));
  }
  assert.equal((await call('rh','/admin/users')).status,403);
  assert.equal((await call('pessoa','/admin/users')).status,403);
});
test('Cada perfil consulta apenas o próprio e-mail, sem expor credenciais ou identificar colegas',async()=>{
  for(const role of ['adm','rh','pessoa']) {
    const result=await call(role,'/me/profile');assert.equal(result.status,200);
    assert.equal(result.data.profile.email,`${role}@empresa.test`);
    assert.match(result.data.profile.publicId,/^NKS-[A-F0-9]{32}$/);
    assert.equal(result.data.profile.teamName,null);
    for(const key of ['Senha','Login','LoginHash','password'])assert.ok(!Object.hasOwn(result.data.profile,key));
    const ignoredTarget=await call(role,'/me/profile?userId=1');
    assert.equal(ignoredTarget.data.profile.email,`${role}@empresa.test`);
    assert.equal((await call(role,'/me/profile/1')).status,404);
  }
});
test('CRUD de equipes e cadastro com senha gerada, sem aceitar senha arbitrária',async()=>{const t=await call('adm','/admin/teams','POST',{nome:'Produto'});assert.equal(t.status,201);assert.equal((await call('adm','/admin/teams/'+t.data.id,'PUT',{nome:'Design'})).status,200);assert.equal((await call('adm','/admin/users','POST',{email:'nova@empresa.test',password:'escolhida',isRH:0,isADM:0})).status,400);const generated=await call('adm','/admin/password','POST',{email:'nova@empresa.test'});assert.equal(generated.status,200);const created=await call('adm','/admin/users','POST',{email:'nova@empresa.test',draft:generated.data.draft,teamId:t.data.id,isRH:0,isADM:0});assert.equal(created.status,201);assert.equal(deliveries.length,1);const row=db.prepare('SELECT * FROM Usuario WHERE LoginHash=?').get(loginIndex('nova@empresa.test'));assert.notEqual(row.Login,'nova@empresa.test');assert.equal(decrypt(row.Login),'nova@empresa.test');assert.ok(row.Senha.startsWith('scrypt1:'));assert.ok(!row.Senha.includes(deliveries[0][1]));assert.ok(!Object.hasOwn(generated.data,'password'));assert.match(created.data.publicId,/^NKS-[A-F0-9]{32}$/);assert.equal(row.TrocarSenha,1);assert.equal((await call('adm','/admin/teams/'+t.data.id,'DELETE',{})).status,200);assert.equal(db.prepare('SELECT IdEquipe FROM Usuario WHERE IdUsuario=?').get(row.IdUsuario).IdEquipe,null);});
test('Falha no SMTP não cria usuário ativo nem informa sucesso',async()=>{rejectMail=true;const generated=await call('adm','/admin/password','POST',{email:'falha@empresa.test'});const response=await call('adm','/admin/users','POST',{email:'falha@empresa.test',draft:generated.data.draft,isRH:0,isADM:0});assert.equal(response.status,502);assert.match(response.data.error,/cadastro não foi concluído/);assert.match(response.data.error,/Gere uma nova senha/);assert.equal(db.prepare('SELECT * FROM Usuario WHERE LoginHash=?').get(loginIndex('falha@empresa.test')),undefined);rejectMail=false;});
test('Nova conta troca a senha antes de acessar dados; sessões antigas são revogadas',async()=>{
  const [email,temporary]=deliveries[0];
  const logged=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password:temporary})});const data=await logged.json();
  sessions.nova={cookie:logged.headers.get('set-cookie').split(';')[0],csrf:data.csrf};
  assert.equal(data.user.mustChangePassword,true);
  assert.equal((await call('nova','/me/profile')).data.profile.email,email);
  assert.equal((await call('nova','/admin/teams')).status,403);
  assert.equal((await call('nova','/password','POST',{currentPassword:'incorreta',password:'UmaSenhaNova-2026!'})).status,400);
  assert.equal((await call('nova','/password','POST',{currentPassword:temporary,password:'UmaSenhaNova-2026!'})).status,200);
  assert.equal((await call('nova','/session')).status,401);
  const again=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password:'UmaSenhaNova-2026!'})});
  assert.equal((await again.json()).user.mustChangePassword,false);
});
test('Não é possível desativar o último ADM ou combinar ADM com RH',async()=>{const row=db.prepare('SELECT PublicId FROM Usuario WHERE IsADM=1').get();assert.equal((await call('adm','/admin/users/'+row.PublicId,'DELETE',{})).status,409);assert.equal((await call('adm','/admin/users/'+row.PublicId,'PUT',{active:1,isADM:1,isRH:1})).status,400);});
test('ADM aloca membros usando o ID aleatório e não aceita a chave sequencial na URL',async()=>{
  const target=db.prepare('SELECT IdUsuario,PublicId FROM Usuario WHERE LoginHash=?').get(loginIndex('nova@empresa.test'));
  const team=await call('adm','/admin/teams','POST',{nome:'Equipe por ID'});
  const payload={active:1,isADM:0,isRH:0,teamId:team.data.id};
  assert.equal((await call('adm','/admin/users/'+target.PublicId,'PUT',payload)).status,200);
  assert.equal(db.prepare('SELECT IdEquipe FROM Usuario WHERE IdUsuario=?').get(target.IdUsuario).IdEquipe,team.data.id);
  assert.equal((await call('adm','/admin/users/'+target.IdUsuario,'PUT',payload)).status,404);
});
test('ADM cadastra e edita nome criptografado na listagem exclusiva de ADM',async()=>{
  const generated=await call('adm','/admin/password','POST',{email:'comnome@empresa.test'});
  assert.equal(generated.status,200);
  const created=await call('adm','/admin/users','POST',{nome:'Ana Beatriz',email:'comnome@empresa.test',draft:generated.data.draft,isRH:0,isADM:0});
  assert.equal(created.status,201);
  const row=db.prepare('SELECT NomeCifrado FROM Usuario WHERE PublicId=?').get(created.data.publicId);
  assert.ok(row.NomeCifrado.startsWith('enc1:'));
  assert.equal(decrypt(row.NomeCifrado),'Ana Beatriz');
  let list=await call('adm','/admin/users');
  let entry=list.data.users.find(u=>u.publicId===created.data.publicId);
  assert.equal(entry.nome,'Ana Beatriz');
  assert.equal(entry.email,'comnome@empresa.test');
  assert.equal((await call('adm','/admin/users/'+created.data.publicId,'PUT',{nome:'Ana B. Silva',active:1,isADM:0,isRH:0})).status,200);
  list=await call('adm','/admin/users');
  entry=list.data.users.find(u=>u.publicId===created.data.publicId);
  assert.equal(entry.nome,'Ana B. Silva');
});
test('Logout invalida o token no servidor',async()=>{assert.equal((await call('pessoa','/logout','POST',{})).status,200);assert.equal((await call('pessoa','/session')).status,401);});
