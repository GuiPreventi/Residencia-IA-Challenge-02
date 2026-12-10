import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { dbPath } from './config.mjs';
import { encrypt, loginIndex, migrateLegacyPassword, randomPublicId } from './security.mjs';

export function openDatabase(filename = dbPath) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
  db.exec(fs.readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  function add(table, name, declaration) {
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${declaration}`);
  }
  add('Usuario', 'IsADM', 'INTEGER NOT NULL DEFAULT 0');
  add('Usuario', 'LoginHash', 'TEXT');
  add('Usuario', 'Ativo', 'INTEGER NOT NULL DEFAULT 1');
  add('Usuario', 'TrocarSenha', 'INTEGER NOT NULL DEFAULT 1');
  add('Usuario', 'PublicId', 'TEXT');
  add('Usuario', 'NomeCifrado', 'TEXT');
  add('Equipe', 'Ativa', 'INTEGER NOT NULL DEFAULT 1');
  add('Avaliacao', 'ItensFaltantes', 'INTEGER NOT NULL DEFAULT 0');
  add('Avaliacao', 'IdEquipeColeta', 'INTEGER REFERENCES Equipe(IdEquipe) ON DELETE SET NULL');
  // Explicabilidade do Agente 1: pergunta real feita na conversa (criptografada).
  add('Respostas', 'PerguntaAgente', 'TEXT');
  db.exec(`
    CREATE TABLE IF NOT EXISTS WebMigracao (Nome TEXT PRIMARY KEY, AplicadaEm TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS SessaoWeb (
      TokenHash TEXT PRIMARY KEY, IdUsuario INTEGER NOT NULL REFERENCES Usuario(IdUsuario) ON DELETE CASCADE,
      CSRF TEXT NOT NULL, ExpiraEm INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ConversaAgente1 (
      IdConversa TEXT PRIMARY KEY, IdUsuario INTEGER NOT NULL REFERENCES Usuario(IdUsuario) ON DELETE CASCADE,
      IdEquipe INTEGER REFERENCES Equipe(IdEquipe) ON DELETE SET NULL,
      Estado TEXT NOT NULL, Versao INTEGER NOT NULL DEFAULT 0,
      IdAvaliacao INTEGER UNIQUE REFERENCES Avaliacao(IdAvaliacao) ON DELETE SET NULL,
      ConsentimentoEm INTEGER NOT NULL, AtualizadaEm INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ConversaUsuario ON ConversaAgente1(IdUsuario,ConsentimentoEm);
    CREATE TABLE IF NOT EXISTS RecuperacaoSenha (
      TokenHash TEXT PRIMARY KEY, IdUsuario INTEGER NOT NULL REFERENCES Usuario(IdUsuario) ON DELETE CASCADE,
      ExpiraEm INTEGER NOT NULL, Ativo INTEGER NOT NULL DEFAULT 0, SenhaVersao TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS RecuperacaoUsuario ON RecuperacaoSenha(IdUsuario);
    CREATE TABLE IF NOT EXISTS LimiteRecuperacao (
      Chave TEXT PRIMARY KEY, Tentativas INTEGER NOT NULL, ExpiraEm INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS RelatorioSnapshot (
      IdSnapshot INTEGER PRIMARY KEY, IdRelatorio INTEGER UNIQUE REFERENCES RelatorioEquipe(IdRelatorio) ON DELETE CASCADE,
      IdAvaliacao INTEGER UNIQUE REFERENCES Avaliacao(IdAvaliacao) ON DELETE CASCADE,
      InicioSemana TEXT, FimSemana TEXT, Payload TEXT NOT NULL,
      CHECK ((IdRelatorio IS NOT NULL) != (IdAvaliacao IS NOT NULL))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS UsuarioLoginHash ON Usuario(LoginHash);
    CREATE UNIQUE INDEX IF NOT EXISTS UsuarioPublicId ON Usuario(PublicId);
    CREATE TRIGGER IF NOT EXISTS UsuarioPublicIdInsert AFTER INSERT ON Usuario
      WHEN NEW.PublicId IS NULL BEGIN
      UPDATE Usuario SET PublicId='NKS-' || upper(hex(randomblob(16))) WHERE IdUsuario=NEW.IdUsuario;
    END;
    CREATE TRIGGER IF NOT EXISTS UsuarioPublicIdImmutable BEFORE UPDATE OF PublicId ON Usuario
      WHEN OLD.PublicId IS NOT NULL AND NEW.PublicId IS NOT OLD.PublicId BEGIN
      SELECT RAISE(ABORT, 'O identificador publico e permanente.');
    END;
    CREATE INDEX IF NOT EXISTS AvaliacaoEquipeData ON Avaliacao(IdEquipeColeta,Data);
    CREATE INDEX IF NOT EXISTS AvaliacaoUsuarioData ON Avaliacao(IdUsuario,Data);
    CREATE INDEX IF NOT EXISTS RelatorioEquipeData ON RelatorioEquipe(IdEquipe,DataRelatorio);
    CREATE TRIGGER IF NOT EXISTS AvaliacaoEquipeColeta AFTER INSERT ON Avaliacao
      WHEN NEW.IdEquipeColeta IS NULL BEGIN
      UPDATE Avaliacao SET IdEquipeColeta=(SELECT IdEquipe FROM Usuario WHERE IdUsuario=NEW.IdUsuario) WHERE IdAvaliacao=NEW.IdAvaliacao;
    END;
  `);
  add('ConversaAgente1', 'RascunhoCifrado', 'TEXT');
  transaction(db, () => {
    for (const user of db.prepare('SELECT IdUsuario FROM Usuario WHERE PublicId IS NULL').all()) {
      db.prepare('UPDATE Usuario SET PublicId=? WHERE IdUsuario=?').run(randomPublicId(),user.IdUsuario);
    }
  });
  if (!db.prepare('SELECT 1 FROM WebMigracao WHERE Nome=?').get('equipe-coleta-v1')) {
    db.exec(`UPDATE Avaliacao SET IdEquipeColeta=(SELECT IdEquipe FROM Usuario WHERE Usuario.IdUsuario=Avaliacao.IdUsuario) WHERE IdEquipeColeta IS NULL`);
    db.prepare('INSERT INTO WebMigracao(Nome) VALUES (?)').run('equipe-coleta-v1');
  }
  if (!db.prepare('SELECT 1 FROM WebMigracao WHERE Nome=?').get('avaliacao-idusuario-nullable-v1')) {
    const ddl = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='Avaliacao'").get()?.sql || '';
    const idCol = db.prepare('PRAGMA table_info(Avaliacao)').all().find(c => c.name === 'IdUsuario');
    if (idCol?.notnull || /ON\s+DELETE\s+CASCADE/i.test(ddl)) {
      db.exec('PRAGMA foreign_keys=OFF;');
      try {
        transaction(db, () => {
          db.exec(`
            CREATE TABLE Avaliacao_migracao (
              IdAvaliacao INTEGER PRIMARY KEY AUTOINCREMENT,
              IdUsuario INTEGER REFERENCES Usuario(IdUsuario) ON DELETE SET NULL,
              Data TEXT NOT NULL,
              ScoreGeral REAL,
              MargemErroGeral REAL,
              ScorePilaresJSON TEXT,
              MargemErroPilaresJSON TEXT,
              ItensFaltantes INTEGER NOT NULL DEFAULT 0,
              IdEquipeColeta INTEGER REFERENCES Equipe(IdEquipe) ON DELETE SET NULL
            );
            INSERT INTO Avaliacao_migracao (IdAvaliacao, IdUsuario, Data, ScoreGeral, MargemErroGeral, ScorePilaresJSON, MargemErroPilaresJSON, ItensFaltantes, IdEquipeColeta)
            SELECT IdAvaliacao, IdUsuario, Data, ScoreGeral, MargemErroGeral, ScorePilaresJSON, MargemErroPilaresJSON, ItensFaltantes, IdEquipeColeta FROM Avaliacao;
            DROP TABLE Avaliacao;
            ALTER TABLE Avaliacao_migracao RENAME TO Avaliacao;
            CREATE INDEX IF NOT EXISTS AvaliacaoEquipeData ON Avaliacao(IdEquipeColeta,Data);
            CREATE INDEX IF NOT EXISTS AvaliacaoUsuarioData ON Avaliacao(IdUsuario,Data);
            CREATE TRIGGER IF NOT EXISTS AvaliacaoEquipeColeta AFTER INSERT ON Avaliacao
              WHEN NEW.IdEquipeColeta IS NULL BEGIN
              UPDATE Avaliacao SET IdEquipeColeta=(SELECT IdEquipe FROM Usuario WHERE IdUsuario=NEW.IdUsuario) WHERE IdAvaliacao=NEW.IdAvaliacao;
            END;
          `);
          db.prepare('INSERT INTO WebMigracao(Nome) VALUES (?)').run('avaliacao-idusuario-nullable-v1');
        });
      } finally {
        db.exec('PRAGMA foreign_keys=ON;');
      }
    } else {
      db.prepare('INSERT INTO WebMigracao(Nome) VALUES (?)').run('avaliacao-idusuario-nullable-v1');
    }
  }
  // The supplied prototype stored credentials in plaintext. Convert them once,
  // preserving login compatibility and requiring a password change afterward.
  for (const u of db.prepare('SELECT IdUsuario,Login FROM Usuario WHERE LoginHash IS NULL').all()) {
    if (u.Login.startsWith('enc1:')) throw new Error('Login criptografado sem índice; verifique a migração.');
    db.prepare('UPDATE Usuario SET Login=?,LoginHash=? WHERE IdUsuario=?').run(encrypt(u.Login), loginIndex(u.Login), u.IdUsuario);
  }
  for (const u of db.prepare("SELECT IdUsuario,Senha FROM Usuario WHERE Senha NOT LIKE 'scrypt1:%'").all()) {
    db.prepare('UPDATE Usuario SET Senha=?,TrocarSenha=1 WHERE IdUsuario=?').run(migrateLegacyPassword(u.Senha),u.IdUsuario);
  }
  return db;
}
export function transaction(db, action) {
  db.exec('BEGIN IMMEDIATE');
  try { const value = action(); db.exec('COMMIT'); return value; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}

/**
 * Exclui definitivamente um usuário preservando o histórico numérico anonimizado
 * de suas avaliações (LGPD).
 */
export function anonymizeAndDeleteUser(db, userId) {
  return transaction(db, () => {
    const target = db.prepare('SELECT IdUsuario, IsADM, Ativo FROM Usuario WHERE IdUsuario=?').get(userId);
    if (!target) {
      const error = new Error('Usuário não encontrado.');
      error.status = 404;
      throw error;
    }
    if (target.IsADM && target.Ativo && db.prepare('SELECT COUNT(*) AS n FROM Usuario WHERE IsADM=1 AND Ativo=1').get().n <= 1) {
      const error = new Error('Mantenha pelo menos um administrador ativo.');
      error.status = 409;
      throw error;
    }

    // 1. Remover textos livres e justificativas individuais vinculados às avaliações do usuário.
    db.prepare('DELETE FROM Respostas WHERE IdAvaliacao IN (SELECT IdAvaliacao FROM Avaliacao WHERE IdUsuario=?)').run(userId);

    // 2. Remover snapshots individuais vinculados às avaliações do usuário.
    db.prepare('DELETE FROM RelatorioSnapshot WHERE IdAvaliacao IN (SELECT IdAvaliacao FROM Avaliacao WHERE IdUsuario=?)').run(userId);

    // 3. Desvincular avaliações numéricas preservando equipe, período e escores.
    db.prepare('UPDATE Avaliacao SET IdUsuario=NULL WHERE IdUsuario=?').run(userId);

    // 4. Excluir sessões, conversas, tokens de recuperação e identidade do titular.
    db.prepare('DELETE FROM SessaoWeb WHERE IdUsuario=?').run(userId);
    db.prepare('DELETE FROM ConversaAgente1 WHERE IdUsuario=?').run(userId);
    db.prepare('DELETE FROM RecuperacaoSenha WHERE IdUsuario=?').run(userId);
    db.prepare('DELETE FROM Usuario WHERE IdUsuario=?').run(userId);

    return { deleted: true, userId };
  });
}

/**
 * Remove dados individuais expirados conforme a política de retenção (padrão: 30 dias),
 * preservando usuários, equipes e relatórios coletivos agregados.
 */
export function purgeExpiredData(db, retentionDays = Number(process.env.DATA_RETENTION_DAYS || 30)) {
  const days = Number.isFinite(retentionDays) && retentionDays > 0 ? Math.floor(retentionDays) : 30;
  const now = Date.now();
  const cutoffMs = now - days * 86400000;
  const draftCutoffMs = now - 7 * 86400000;
  const cutoffDate = new Date(cutoffMs).toISOString().slice(0, 10);

  const summary = transaction(db, () => {
    db.prepare("UPDATE ConversaAgente1 SET Estado='expired', RascunhoCifrado=NULL WHERE Estado='active' AND AtualizadaEm<?").run(draftCutoffMs);
    const respostas = Number(
      db.prepare('DELETE FROM Respostas WHERE IdAvaliacao IN (SELECT IdAvaliacao FROM Avaliacao WHERE substr(Data,1,10)<?)').run(cutoffDate).changes
    );
    const snapshots = Number(
      db.prepare('DELETE FROM RelatorioSnapshot WHERE IdAvaliacao IN (SELECT IdAvaliacao FROM Avaliacao WHERE substr(Data,1,10)<?)').run(cutoffDate).changes
    );
    const avaliacoes = Number(
      db.prepare('DELETE FROM Avaliacao WHERE substr(Data,1,10)<?').run(cutoffDate).changes
    );
    const conversas = Number(
      db.prepare('DELETE FROM ConversaAgente1 WHERE AtualizadaEm<?').run(cutoffMs).changes
    );
    const sessoes = Number(
      db.prepare('DELETE FROM SessaoWeb WHERE ExpiraEm<?').run(now).changes
    );
    db.prepare('DELETE FROM RecuperacaoSenha WHERE ExpiraEm<?').run(now);
    return { avaliacoes, respostas, snapshots, conversas, sessoes };
  });

  const total = summary.avaliacoes + summary.respostas + summary.snapshots + summary.conversas + summary.sessoes;
  if (total > 0) {
    console.log(`Expurgo automático (${days}d): ${JSON.stringify(summary)}`);
  }
  return summary;
}
