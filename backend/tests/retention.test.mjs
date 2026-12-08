import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, purgeExpiredData } from '../database.mjs';
import { encrypt, hashPassword, loginIndex, randomPublicId } from '../security.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'niksen-retention-'));
const db = openDatabase(path.join(dir, 'retention.sqlite'));

after(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function daysAgoDate(days) {
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
}

test('purgeExpiredData remove dados com 31 dias e preserva dados com 29 dias, usuários, equipes e snapshots coletivos', async () => {
  const now = Date.now();
  const teamId = Number(db.prepare('INSERT INTO Equipe(NomeEquipe) VALUES (?)').run('Produto').lastInsertRowid);
  const password = await hashPassword('SenhaForte-2026!');
  const userId = Number(
    db.prepare('INSERT INTO Usuario(Login,LoginHash,Senha,IsRH,IsADM,IdEquipe,PublicId,Ativo,TrocarSenha) VALUES (?,?,?,?,?,?,?,1,0)')
      .run(encrypt('retencao@empresa.test'), loginIndex('retencao@empresa.test'), password, 0, 0, teamId, randomPublicId()).lastInsertRowid
  );

  // Relatório coletivo antigo (31 dias) deve ser preservado.
  const teamReportId = Number(
    db.prepare('INSERT INTO RelatorioEquipe(IdEquipe,DataRelatorio,ScoreGeral) VALUES (?,?,?)')
      .run(teamId, daysAgoDate(31), 3.1).lastInsertRowid
  );
  db.prepare('INSERT INTO RelatorioSnapshot(IdRelatorio,InicioSemana,FimSemana,Payload) VALUES (?,?,?,?)')
    .run(teamReportId, daysAgoDate(31), daysAgoDate(24), encrypt(JSON.stringify({ grupo: { nome: 'Produto' } })));

  // Dados com 29 dias (dentro da retenção de 30 dias).
  const av29 = Number(
    db.prepare('INSERT INTO Avaliacao(IdUsuario,IdEquipeColeta,Data,ScoreGeral) VALUES (?,?,?,?)')
      .run(userId, teamId, daysAgoDate(29), 3.2).lastInsertRowid
  );
  db.prepare('INSERT INTO Respostas(IdAvaliacao,Pilar,Pergunta,Resposta,Nota,JustificativaAgente) VALUES (?,?,?,?,?,?)')
    .run(av29, 'Exaustão', 'P1', encrypt('R29'), 3, encrypt('J29'));
  db.prepare('INSERT INTO RelatorioSnapshot(IdAvaliacao,Payload) VALUES (?,?)')
    .run(av29, encrypt(JSON.stringify({ dados: { id_avaliacao: av29 } })));
  db.prepare('INSERT INTO ConversaAgente1(IdConversa,IdUsuario,IdEquipe,Estado,Versao,IdAvaliacao,ConsentimentoEm,AtualizadaEm) VALUES (?,?,?,?,?,?,?,?)')
    .run('conv-29', userId, teamId, 'done', 1, av29, now - 29 * 86400000, now - 29 * 86400000);
  db.prepare('INSERT INTO SessaoWeb(TokenHash,IdUsuario,CSRF,ExpiraEm) VALUES (?,?,?,?)')
    .run('sess-ativa', userId, 'csrf-1', now + 3600000);

  // Dados com 31 dias (expirados).
  const av31 = Number(
    db.prepare('INSERT INTO Avaliacao(IdUsuario,IdEquipeColeta,Data,ScoreGeral) VALUES (?,?,?,?)')
      .run(userId, teamId, daysAgoDate(31), 2.8).lastInsertRowid
  );
  db.prepare('INSERT INTO Respostas(IdAvaliacao,Pilar,Pergunta,Resposta,Nota,JustificativaAgente) VALUES (?,?,?,?,?,?)')
    .run(av31, 'Exaustão', 'P1', encrypt('R31'), 2, encrypt('J31'));
  db.prepare('INSERT INTO RelatorioSnapshot(IdAvaliacao,Payload) VALUES (?,?)')
    .run(av31, encrypt(JSON.stringify({ dados: { id_avaliacao: av31 } })));
  db.prepare('INSERT INTO ConversaAgente1(IdConversa,IdUsuario,IdEquipe,Estado,Versao,IdAvaliacao,ConsentimentoEm,AtualizadaEm) VALUES (?,?,?,?,?,?,?,?)')
    .run('conv-31', userId, teamId, 'done', 1, av31, now - 31 * 86400000, now - 31 * 86400000);
  db.prepare('INSERT INTO SessaoWeb(TokenHash,IdUsuario,CSRF,ExpiraEm) VALUES (?,?,?,?)')
    .run('sess-expirada', userId, 'csrf-2', now - 1000);
  db.prepare('INSERT INTO RecuperacaoSenha(TokenHash,IdUsuario,ExpiraEm,Ativo,SenhaVersao) VALUES (?,?,?,?,?)')
    .run('rec-expirada', userId, now - 1000, 1, 'v1');

  const summary = purgeExpiredData(db, 30);
  assert.deepEqual(summary, { avaliacoes: 1, respostas: 1, snapshots: 1, conversas: 1, sessoes: 1 });

  // Dados de 29 dias intactos.
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM Avaliacao WHERE IdAvaliacao=?').get(av29).n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM Respostas WHERE IdAvaliacao=?').get(av29).n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM RelatorioSnapshot WHERE IdAvaliacao=?').get(av29).n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ConversaAgente1 WHERE IdConversa=?').get('conv-29').n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM SessaoWeb WHERE TokenHash=?').get('sess-ativa').n, 1);

  // Dados de 31 dias removidos.
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM Avaliacao WHERE IdAvaliacao=?').get(av31).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM Respostas WHERE IdAvaliacao=?').get(av31).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM RelatorioSnapshot WHERE IdAvaliacao=?').get(av31).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ConversaAgente1 WHERE IdConversa=?').get('conv-31').n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM SessaoWeb WHERE TokenHash=?').get('sess-expirada').n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM RecuperacaoSenha WHERE TokenHash=?').get('rec-expirada').n, 0);

  // Usuário, equipe e snapshot coletivo preservados.
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM Usuario WHERE IdUsuario=?').get(userId).n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM Equipe WHERE IdEquipe=?').get(teamId).n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM RelatorioSnapshot WHERE IdRelatorio=?').get(teamReportId).n, 1);
});
