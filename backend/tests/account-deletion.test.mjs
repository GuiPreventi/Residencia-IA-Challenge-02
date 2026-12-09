import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase, anonymizeAndDeleteUser } from '../database.mjs';
import { createApi } from '../api.mjs';
import { createReports } from '../reports.mjs';
import { encrypt, hashPassword, loginIndex, randomPublicId } from '../security.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'niksen-lgpd-'));
const dbFile = path.join(dir, 'lgpd.sqlite');
const legacyDbFile = path.join(dir, 'legacy.sqlite');

// 1. Cria um banco legado com Avaliacao.IdUsuario NOT NULL + ON DELETE CASCADE para testar a migração.
{
  const legacy = new DatabaseSync(legacyDbFile);
  legacy.exec(fs.readFileSync(new URL('../schema.sql', import.meta.url), 'utf8')
    .replace('IdUsuario INTEGER,', 'IdUsuario INTEGER NOT NULL,')
    .replace('ON DELETE SET NULL', 'ON DELETE CASCADE'));
  legacy.prepare('INSERT INTO Equipe(NomeEquipe) VALUES (?)').run('Legado');
  legacy.prepare('INSERT INTO Usuario(Login,Senha,IsRH,IdEquipe) VALUES (?,?,?,?)').run('legado@empresa.test', '123456', 0, 1);
  legacy.prepare('INSERT INTO Avaliacao(IdUsuario,Data,ScoreGeral) VALUES (?,?,?)').run(1, '2026-11-02', 3.5);
  legacy.close();
}

const migrated = openDatabase(legacyDbFile);
const migratedCol = migrated.prepare('PRAGMA table_info(Avaliacao)').all().find(c => c.name === 'IdUsuario');
migrated.close();

const db = openDatabase(dbFile);
const teamId = Number(db.prepare('INSERT INTO Equipe(NomeEquipe) VALUES (?)').run('Engenharia').lastInsertRowid);
const password = await hashPassword('SenhaForte-2026!');

function insertUser(email, { isRH = 0, isADM = 0, team = teamId } = {}) {
  const pub = randomPublicId();
  const id = Number(
    db.prepare('INSERT INTO Usuario(Login,LoginHash,Senha,IsRH,IsADM,IdEquipe,PublicId,Ativo,TrocarSenha) VALUES (?,?,?,?,?,?,?,1,0)')
      .run(encrypt(email), loginIndex(email), password, isRH, isADM, team, pub).lastInsertRowid
  );
  return { id, publicId: pub, email };
}

const adm = insertUser('adm@empresa.test', { isADM: 1, team: null });
const rh = insertUser('rh@empresa.test', { isRH: 1, team: null });
const members = Array.from({ length: 5 }, (_, i) => insertUser(`membro${i + 1}@empresa.test`));

for (const m of members) {
  const avId = Number(
    db.prepare('INSERT INTO Avaliacao(IdUsuario,IdEquipeColeta,Data,ScoreGeral,MargemErroGeral,ScorePilaresJSON,MargemErroPilaresJSON,ItensFaltantes) VALUES (?,?,?,?,?,?,?,0)')
      .run(m.id, teamId, '2026-12-01', 3.4, 0.2, JSON.stringify({ Exaustão: 3.4 }), JSON.stringify({ Exaustão: 0.2 })).lastInsertRowid
  );
  db.prepare('INSERT INTO Respostas(IdAvaliacao,Pilar,Pergunta,PerguntaAgente,Resposta,Nota,JustificativaAgente) VALUES (?,?,?,?,?,?,?)')
    .run(avId, 'Exaustão', 'Item 1', encrypt('Como tem se sentido?'), encrypt('Muito cansado no trabalho.'), 4, encrypt('Relato pessoal sensível.'));
  db.prepare('INSERT INTO RelatorioSnapshot(IdAvaliacao,Payload) VALUES (?,?)')
    .run(avId, encrypt(JSON.stringify({ dados: { id_avaliacao: avId, identificador: m.publicId, equipe: 'Engenharia', periodo: '2026-12-01', score_geral: 3.4, itens_faltantes: 0, pilares: {}, historico: [], respostas: [] }, analise: null, fontes: [], grafico_b64: null })));
}

// Conversa e token de recuperação para o membro 1.
const targetAv = db.prepare('SELECT IdAvaliacao FROM Avaliacao WHERE IdUsuario=?').get(members[0].id).IdAvaliacao;
db.prepare('INSERT INTO ConversaAgente1(IdConversa,IdUsuario,IdEquipe,Estado,Versao,IdAvaliacao,ConsentimentoEm,AtualizadaEm) VALUES (?,?,?,?,?,?,?,?)')
  .run('conv-1', members[0].id, teamId, 'done', 2, targetAv, Date.now(), Date.now());
db.prepare('INSERT INTO RecuperacaoSenha(TokenHash,IdUsuario,ExpiraEm,Ativo,SenhaVersao) VALUES (?,?,?,?,?)')
  .run('rec-hash-1', members[0].id, Date.now() + 60000, 1, 'v1');

const reports = createReports({
  getChart: async () => Buffer.from('png').toString('base64'),
  bridge: async ({ operation, dados, textos }) => {
    if (operation === 'anonymize') return { textos };
    if (operation === 'analyze') {
      return {
        analise: {
          analise_scores_e_historico: 'Estável',
          pontos_de_atencao: [],
          recomendacoes: ['Acompanhar carga'],
          diretrizes_nr01: 'NR-01',
          conclusao_grupo: 'Moderado',
        },
        fontes: [],
      };
    }
    return { html: '<html/>', pdf: Buffer.from('pdf').toString('base64') };
  },
});

const api = createApi({ db, reports });
const server = http.createServer(async (req, res) => { if (!await api.route(req, res)) { res.statusCode = 404; res.end(); } });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

after(async () => {
  await new Promise(r => server.close(r));
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function login(email) {
  const r = await fetch(base + '/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'SenhaForte-2026!' }),
  });
  const data = await r.json();
  return { cookie: r.headers.get('set-cookie').split(';')[0], csrf: data.csrf, user: data.user };
}

async function call(session, pathName, method = 'GET', bodyData) {
  const r = await fetch(base + '/api' + pathName, {
    method,
    headers: { 'content-type': 'application/json', cookie: session.cookie, 'x-csrf-token': session.csrf },
    body: bodyData !== undefined ? JSON.stringify(bodyData) : undefined,
  });
  return { status: r.status, data: await r.json(), setCookie: r.headers.get('set-cookie') };
}

test('Migração torna Avaliacao.IdUsuario anulável em bancos legados', () => {
  assert.equal(migratedCol.notnull, 0);
});

test('Gera relatório de equipe antes da exclusão e mantém após autoexclusão (LGPD)', async () => {
  const rhSession = await login(rh.email);
  const createdReport = await call(rhSession, `/rh/teams/${teamId}/reports`, 'POST', { date: '2026-12-01' });
  assert.equal(createdReport.status, 201);

  const m1Session = await login(members[0].email);
  // Sem confirmação explícita deve falhar.
  assert.equal((await call(m1Session, '/me/account', 'DELETE', { confirm: false })).status, 400);

  // Autoexclusão definitiva com confirmação.
  const del = await call(m1Session, '/me/account', 'DELETE', { confirm: true });
  assert.equal(del.status, 200);
  assert.match(del.setCookie || '', /Max-Age=0/);
  assert.equal((await call(m1Session, '/session')).status, 401);

  // 1. Usuario, Respostas e snapshot individual do titular somem (0 registros).
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM Usuario WHERE IdUsuario=?').get(members[0].id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM Respostas WHERE IdAvaliacao=?').get(targetAv).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM RelatorioSnapshot WHERE IdAvaliacao=?').get(targetAv).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM SessaoWeb WHERE IdUsuario=?').get(members[0].id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ConversaAgente1 WHERE IdUsuario=?').get(members[0].id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM RecuperacaoSenha WHERE IdUsuario=?').get(members[0].id).n, 0);

  // 2. Avaliação numérica permanece vinculada à equipe sem referência ao usuário.
  const av = db.prepare('SELECT * FROM Avaliacao WHERE IdAvaliacao=?').get(targetAv);
  assert.ok(av);
  assert.equal(av.IdUsuario, null);
  assert.equal(av.IdEquipeColeta, teamId);
  assert.equal(av.ScoreGeral, 3.4);

  // 3. Relatório de equipe existente continua acessível e com média histórica preservada.
  const existing = await call(rhSession, `/rh/reports/${createdReport.data.id}`);
  assert.equal(existing.status, 200);
  assert.equal(existing.data.report.grupo.participantes, 5);
  assert.equal(existing.data.report.grupo.score_geral, 3.4);
});

test('ADM exclui conta definitivamente com ?permanent=true e não remove último ADM', async () => {
  const admSession = await login(adm.email);

  // Bloqueia remoção do último ADM (e autoexclusão sem confirmação).
  assert.equal((await call(admSession, `/admin/users/${adm.publicId}?permanent=true`, 'DELETE', {})).status, 400);
  assert.equal((await call(admSession, `/admin/users/${adm.publicId}?permanent=true`, 'DELETE', { confirm: true })).status, 409);

  // Exclui definitivamente o membro 2.
  const m2Av = db.prepare('SELECT IdAvaliacao FROM Avaliacao WHERE IdUsuario=?').get(members[1].id).IdAvaliacao;
  const res = await call(admSession, `/admin/users/${members[1].publicId}?permanent=true`, 'DELETE', { confirm: true });
  assert.equal(res.status, 200);

  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM Usuario WHERE IdUsuario=?').get(members[1].id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM Respostas WHERE IdAvaliacao=?').get(m2Av).n, 0);
  assert.equal(db.prepare('SELECT IdUsuario FROM Avaliacao WHERE IdAvaliacao=?').get(m2Av).IdUsuario, null);

  // Novo relatório semanal em outra semana com avaliações anonimizadas continua funcionando.
  db.prepare('UPDATE Avaliacao SET Data=? WHERE IdEquipeColeta=?').run('2026-12-08', teamId);
  const rhSession = await login(rh.email);
  const nextReport = await call(rhSession, `/rh/teams/${teamId}/reports`, 'POST', { date: '2026-12-08' });
  assert.equal(nextReport.status, 201);
  const fetched = await call(rhSession, `/rh/reports/${nextReport.data.id}`);
  assert.equal(fetched.status, 200);
  assert.equal(fetched.data.report.grupo.participantes, 5);
  assert.equal(fetched.data.report.grupo.score_geral, 3.4);
  assert.equal(fetched.data.report.grupo.ids_participantes.length, 3);
  assert.throws(() => anonymizeAndDeleteUser(db, adm.id), { status: 409 });
});
