import { randomToken, digestToken, loginIndex, normalizeEmail, decrypt, hashPassword } from './security.mjs';
import { transaction } from './database.mjs';
import { sendRecovery, mailFailure } from './mail.mjs';

export function createRecovery({ db, send = sendRecovery, body, json, fail }) {
  const jobs = new Set();
  const invalid = () => fail(400, 'Este link é inválido ou expirou. Solicite uma nova recuperação de senha.');
  function limit(key, maximum) {
    const now = Date.now(), hashed = loginIndex(key);
    db.prepare('DELETE FROM LimiteRecuperacao WHERE ExpiraEm<=?').run(now);
    const row = db.prepare('SELECT Tentativas FROM LimiteRecuperacao WHERE Chave=?').get(hashed);
    if (row?.Tentativas >= maximum) fail(429, 'Muitas tentativas. Aguarde 15 minutos antes de tentar novamente.');
    db.prepare('INSERT INTO LimiteRecuperacao VALUES (?,1,?) ON CONFLICT(Chave) DO UPDATE SET Tentativas=Tentativas+1').run(hashed,now+900000);
  }
  function valid(token) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{40,100}$/.test(token)) return null;
    const row = db.prepare('SELECT r.*,u.Senha FROM RecuperacaoSenha r JOIN Usuario u ON u.IdUsuario=r.IdUsuario WHERE r.TokenHash=? AND r.Ativo=1 AND r.ExpiraEm>? AND u.Ativo=1').get(digestToken(token),Date.now());
    return row && row.SenhaVersao === digestToken(row.Senha) ? row : null;
  }
  async function route(req,res,p) {
    if (!['/api/password/recover','/api/password/reset'].includes(p) || req.method !== 'POST') return false;
    const data = await body(req), ip = req.socket.remoteAddress || 'local';
    limit(`${p}:ip:${ip}`,p.endsWith('/recover')?5:10);
    if (p.endsWith('/recover')) {
      const email = normalizeEmail(data.email);
      if (email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400,'Informe um e-mail válido.');
      limit(`recovery:email:${email}`,3);
      const base = new URL(process.env.APP_URL || 'http://127.0.0.1:5173');
      if (!['http:','https:'].includes(base.protocol) || base.username || base.password) fail(503,'O endereço do sistema precisa ser configurado para recuperar senhas.');
      const user = db.prepare('SELECT IdUsuario,Login,Senha FROM Usuario WHERE LoginHash=? AND Ativo=1').get(loginIndex(email));
      db.prepare('DELETE FROM RecuperacaoSenha WHERE ExpiraEm<=?').run(Date.now());
      if (user) {
        const token = randomToken(), hash = digestToken(token);
        db.prepare('INSERT INTO RecuperacaoSenha VALUES (?,?,?,0,?)').run(hash,user.IdUsuario,Date.now()+1800000,digestToken(user.Senha));
        const link = new URL('/',base); link.hash = `redefinir-senha=${token}`;
        // Respond identically before SMTP, including when the address is unknown.
        const job = new Promise(resolve => setImmediate(resolve)).then(async () => {
          try { await send(decrypt(user.Login),link.href); db.prepare('UPDATE RecuperacaoSenha SET Ativo=1 WHERE TokenHash=?').run(hash); }
          catch(error) { db.prepare('DELETE FROM RecuperacaoSenha WHERE TokenHash=?').run(hash); console.error('Recuperação SMTP:',mailFailure(error).code); }
        }).catch(() => { console.error('Recuperação: não foi possível concluir o envio.'); });
        jobs.add(job); void job.finally(() => jobs.delete(job));
      }
      json(res,202,{message:'Se este e-mail estiver associado a uma conta ativa, você receberá um link de confirmação. Confira também o spam. O link vale por 30 minutos.'});
    } else {
      if (!valid(data.token)) invalid();
      if (typeof data.password !== 'string' || data.password.length<12 || data.password.length>256) fail(400,'Use uma senha com 12 a 256 caracteres.');
      if (data.password !== data.confirmation) fail(400,'A confirmação da senha está diferente.');
      const hashed = await hashPassword(data.password);
      transaction(db,() => {
        const row = valid(data.token); if (!row) invalid();
        db.prepare('UPDATE Usuario SET Senha=?,TrocarSenha=0 WHERE IdUsuario=?').run(hashed,row.IdUsuario);
        db.prepare('DELETE FROM SessaoWeb WHERE IdUsuario=?').run(row.IdUsuario);
        db.prepare('DELETE FROM RecuperacaoSenha WHERE IdUsuario=?').run(row.IdUsuario);
      });
      json(res,200,{message:'Senha alterada com sucesso. Entre com a nova senha.'});
    }
    return true;
  }
  return { route, drain:() => Promise.all([...jobs]) };
}
