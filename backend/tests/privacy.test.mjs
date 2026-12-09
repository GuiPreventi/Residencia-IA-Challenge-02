import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile,mkdtemp,unlink,rmdir} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {openDatabase} from '../database.mjs';
import {decrypt,verifyPassword,randomPublicId} from '../security.mjs';
import {personalSnapshot,teamSnapshot} from '../privacy.mjs';

test('Migração atribui ID estável a contas existentes e preserva login criptografado e senha protegida',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'niksen-public-id-'));const filename=path.join(dir,'legacy.db');let db;
  try {
    db=new DatabaseSync(filename);db.exec(await readFile(new URL('../schema.sql',import.meta.url),'utf8'));
    db.prepare('INSERT INTO Usuario(Login,Senha) VALUES (?,?)').run('pessoa@empresa.test','SenhaAntigaParaMigracao');db.close();
    db=openDatabase(filename);const user=db.prepare('SELECT * FROM Usuario WHERE IdUsuario=1').get();
    assert.match(user.PublicId,/^NKS-[A-F0-9]{32}$/);assert.equal(decrypt(user.Login),'pessoa@empresa.test');assert.notEqual(user.Login,'pessoa@empresa.test');assert.ok(await verifyPassword('SenhaAntigaParaMigracao',user.Senha));
    assert.throws(()=>db.prepare('UPDATE Usuario SET PublicId=? WHERE IdUsuario=1').run(randomPublicId()));
    db.prepare('INSERT INTO Usuario(Login,Senha) VALUES (?,?)').run('legacy collector fixture','fixture');
    const next=db.prepare('SELECT PublicId FROM Usuario WHERE IdUsuario=2').get();assert.match(next.PublicId,/^NKS-[A-F0-9]{32}$/);assert.notEqual(next.PublicId,user.PublicId);
    db.close();db=openDatabase(filename);assert.equal(db.prepare('SELECT PublicId FROM Usuario WHERE IdUsuario=1').get().PublicId,user.PublicId);
  }finally{db?.close();for(const suffix of ['','-wal','-shm'])await unlink(filename+suffix).catch(e=>{if(e.code!=='ENOENT')throw e;});await rmdir(dir);}
});

test('Relatório pessoal legado substitui identificação anterior e omite credenciais e dados extras',()=>{
  const publicId=randomPublicId();const value=personalSnapshot({email:'pessoa@empresa.test',dados:{identificador:'pessoa@empresa.test',IdUsuario:1,Login:'pessoa@empresa.test',Senha:'segredo',pilares:{},historico:[],respostas:[{pilar:'Exaustão',pergunta:'Contato pessoa@empresa.test',nota:2,resposta:'fala privada'}]},analise:{analise_scores_e_historico:'Contato pessoa@empresa.test',pontos_de_atencao:[],conclusao_individual:'Resultado exploratório'},fontes:[],grafico_b64:null},publicId);
  assert.equal(value.dados.identificador,publicId);const json=JSON.stringify(value);
  assert.ok(!json.includes('@'));assert.ok(!json.includes('segredo'));assert.ok(!json.includes('IdUsuario'));assert.ok(!json.includes('Login'));
});

test('Snapshot coletivo só expõe IDs válidos, sem membros, notas individuais ou credenciais legadas',()=>{
  const publicId=randomPublicId();const value=teamSnapshot({grupo:{nome:'Equipe',ids_participantes:[publicId,publicId,'nome@empresa.test'],participantes:5,pilares:{},historico:[]},membros:[{email:'nome@empresa.test',score_geral:4}],analise:{analise_scores_e_historico:'nome@empresa.test',pontos_de_atencao:[],conclusao_grupo:'Indício exploratório'},fontes:[],grafico_b64:null});
  assert.deepEqual(value.grupo.ids_participantes,[publicId]);assert.ok(!('membros' in value));assert.ok(!JSON.stringify(value).includes('@'));
  assert.deepEqual(teamSnapshot({grupo:{nome:'Legado'},analise:null}).grupo.ids_participantes,[]);
});

test('Snapshot coletivo mantém recomendações e diretrizes da NR-01 e aceita relatórios anteriores sem esses campos',()=>{
  const value=teamSnapshot({grupo:{nome:'Equipe',pilares:{},historico:[]},analise:{analise_scores_e_historico:'Análise',pontos_de_atencao:[],recomendacoes:['Ação do playbook para rh@empresa.test'],diretrizes_nr01:'A NR-01 exige avaliação dos riscos psicossociais.',conclusao_grupo:'Conclusão'},fontes:[],grafico_b64:null});
  assert.deepEqual(value.analise.recomendacoes,['Ação do playbook para [e-mail protegido]']);
  assert.equal(value.analise.diretrizes_nr01,'A NR-01 exige avaliação dos riscos psicossociais.');
  const legacy=teamSnapshot({grupo:{nome:'Legado'},analise:{analise_scores_e_historico:'Análise',pontos_de_atencao:[],conclusao_grupo:'Conclusão'}});
  assert.deepEqual(legacy.analise.recomendacoes,[]);assert.equal(legacy.analise.diretrizes_nr01,null);
});

test('Explicabilidade do snapshot coletivo usa só IDs válidos e protege e-mails no texto',()=>{
  const publicId=randomPublicId();
  const value=teamSnapshot({grupo:{nome:'Equipe',pilares:{},historico:[],explicabilidade:[{id:publicId,interacoes:[{pilar:'Exaustão',item:'Item',pergunta:'Pergunta',resposta:'Fale com chefe@empresa.test',nota:4,justificativa:'Justificativa',extra:'não sai'}]},{id:'pessoa@empresa.test',interacoes:[]}]},analise:null});
  assert.equal(value.grupo.explicabilidade.length,1);assert.equal(value.grupo.explicabilidade[0].id,publicId);
  assert.equal(value.grupo.explicabilidade[0].interacoes[0].resposta,'Fale com [e-mail protegido]');
  assert.ok(!('extra' in value.grupo.explicabilidade[0].interacoes[0]));
  assert.deepEqual(teamSnapshot({grupo:{nome:'Legado'},analise:null}).grupo.explicabilidade,[]);
});

test('Explicabilidade para o RH troca pronomes e cargos por [pessoa] sem alterar o texto comum',()=>{
  const publicId=randomPublicId();
  const value=teamSnapshot({grupo:{nome:'Equipe',pilares:{},historico:[],explicabilidade:[{id:publicId,interacoes:[{pilar:'Exaustão',item:'Item',pergunta:'Você falou que seu chefe cobra muito. E agora?',resposta:'Meu chefe [pessoa] me cobra e ela também; falei com a [pessoa]',nota:4,justificativa:'"Algumas vezes fico exausto no trabalho"'}]}]},analise:null});
  const i=value.grupo.explicabilidade[0].interacoes[0];
  assert.equal(i.pergunta,'Você falou que [pessoa] cobra muito. E agora?');
  assert.equal(i.resposta,'[pessoa] me cobra e [pessoa] também; falei com [pessoa]');
  assert.equal(i.justificativa,'"Algumas vezes fico exausto no trabalho"');
  assert.ok(!/chefe|\bela\b/i.test(JSON.stringify(value)));
});

test('Relatório pessoal mantém o texto original da própria pessoa',()=>{
  const value=personalSnapshot({dados:{pilares:{},historico:[],respostas:[{pilar:'Exaustão',pergunta:'Item',nota:3,resposta:'Meu chefe Carlos me cobra'}]},analise:null},randomPublicId());
  assert.equal(value.dados.respostas[0].resposta,'Meu chefe Carlos me cobra');
});
