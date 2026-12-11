import { decrypt, encrypt, hashPassword, verifyPassword, loginIndex, normalizeEmail, randomToken, randomPassword, digestToken, randomPublicId } from './security.mjs';
import { openDatabase, transaction, anonymizeAndDeleteUser } from './database.mjs';
import { mailConfigured, sendCredentials, mailFailure } from './mail.mjs';
import { redactEmails } from './privacy.mjs';
import { createRecovery } from './recovery.mjs';
import { createChat } from './chat.mjs';

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const fail = (status, message) => { throw new ApiError(status, message); };
export function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(redactEmails(body)));
}
async function body(req) {
  if (!String(req.headers['content-type']).startsWith('application/json')) fail(415, 'Envie dados no formato JSON.');
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (Buffer.byteLength(raw) > 32768) fail(413, 'Requisição muito grande.'); }
  try { const parsed = JSON.parse(raw); if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw Error(); return parsed; }
  catch { fail(400, 'JSON inválido.'); }
}
export const id = value => { const n = Number(value); if (!Number.isSafeInteger(n) || n < 1) fail(400, 'Identificador inválido.'); return n; };
const text = (value, max = 120) => { if (typeof value !== 'string' || !value.trim() || value.length > max) fail(400, 'Preencha os campos corretamente.'); return value.trim(); };
const optionalName = value => {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') fail(400, 'Nome inválido.');
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > 120) fail(400, 'Nome muito longo.');
  return trimmed;
};
const decryptOptional = value => {
  if (typeof value !== 'string' || !value) return null;
  try { return value.startsWith('enc1:') ? decrypt(value) : value; } catch { return null; }
};
const flag = value => { if (![0, 1, false, true].includes(value)) fail(400, 'Permissão inválida.'); return Number(value); };
export const publicUser = u => ({ id: u.PublicId, publicId: u.PublicId, isRH: u.IsRH === 1, isADM: u.IsADM === 1, teamId: u.IdEquipe, mustChangePassword: u.TrocarSenha === 1 });

export function createApi({ db = openDatabase(), deliver = sendCredentials, deliverRecovery, reports, agentWorkerFactory } = {}) {
  const onEvaluationCompleted=typeof reports?.generatePersonalReport==='function'?(user,evaluationId)=>reports.generatePersonalReport(db,user,evaluationId):null;
  const chat=createChat({db,fail,json,workerFactory:agentWorkerFactory,onEvaluationCompleted});
  const recovery = createRecovery({db,send:deliverRecovery,body,json,fail});
  const drafts = new Map();
  const attempts = new Map();
  const dummyHash = hashPassword(randomToken());
  const cookieName = 'niksen_session';
  const cookie = (token, clear = false) => `${cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${clear ? 0 : 28800}${process.env.COOKIE_SECURE === '1' ? '; Secure' : ''}`;
  function current(req) {
    const token = String(req.headers.cookie || '').split(';').map(c => c.trim()).find(c => c.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
    if (!token) fail(401, 'Faça login para continuar.');
    const s = db.prepare('SELECT s.*,u.* FROM SessaoWeb s JOIN Usuario u ON u.IdUsuario=s.IdUsuario WHERE TokenHash=? AND ExpiraEm>? AND u.Ativo=1').get(digestToken(token), Date.now());
    if (!s) fail(401, 'Sua sessão expirou. Entre novamente.');
    return s;
  }
  const teamExists = value => { if (value === null || value === '') return null; const key = id(value); if (!db.prepare('SELECT 1 FROM Equipe WHERE IdEquipe=? AND Ativa=1').get(key)) fail(400, 'Equipe não encontrada.'); return key; };
  const roles = data => { const adm = flag(data.isADM), rh = flag(data.isRH); if (adm && rh) fail(400, 'ADM e RH devem ser perfis separados.'); return [adm, rh]; };
  const teams = () => db.prepare('SELECT e.IdEquipe AS id,e.NomeEquipe AS nome,COUNT(u.IdUsuario) AS membros FROM Equipe e LEFT JOIN Usuario u ON u.IdEquipe=e.IdEquipe AND u.Ativo=1 WHERE e.Ativa=1 GROUP BY e.IdEquipe ORDER BY e.NomeEquipe').all();
  function keepAdmin(target, active, adm) {
    if (target.IsADM && target.Ativo && (!active || !adm) && db.prepare('SELECT COUNT(*) AS n FROM Usuario WHERE IsADM=1 AND Ativo=1').get().n <= 1) fail(409, 'Mantenha pelo menos um administrador ativo.');
  }
  async function route(req, res) {
    const url = new URL(req.url, 'http://localhost'); const p = url.pathname; const method = req.method;
    if (!p.startsWith('/api/')) return false;
    try {
      if (!['GET', 'POST', 'PUT', 'DELETE'].includes(method)) fail(405, 'Método não permitido.');
      if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}` && req.headers.origin !== `https://${req.headers.host}`) fail(403, 'Origem não autorizada.');
      if (await recovery.route(req,res,p)) return true;
      if (p === '/api/login' && method === 'POST') {
        const data = await body(req); const email = normalizeEmail(data.email); const password = typeof data.password === 'string' ? data.password : '';
        if (email.length > 254 || password.length > 256 || !email || !password) fail(400, 'Informe e-mail e senha.');
        const key = req.socket.remoteAddress || 'local'; const now = Date.now();
        for (const [k,v] of attempts) if (v.until < now) attempts.delete(k);
        const limit = attempts.get(key) || { n: 0, until: now + 900000 };
        if (limit.n >= 15) fail(429, 'Muitas tentativas. Tente novamente em 15 minutos.');
        limit.n++; attempts.set(key, limit);
        const u = db.prepare('SELECT * FROM Usuario WHERE LoginHash=? AND Ativo=1').get(loginIndex(email));
        const valid = await verifyPassword(password, u?.Senha?.startsWith('scrypt1:') ? u.Senha : await dummyHash);
        if (!u || !u.Senha.startsWith('scrypt1:') || !valid) fail(401, 'E-mail ou senha incorretos.');
        attempts.delete(key);
        const token = randomToken(), csrf = randomToken();
        db.prepare('DELETE FROM SessaoWeb WHERE ExpiraEm<?').run(Date.now());
        db.prepare('INSERT INTO SessaoWeb VALUES (?,?,?,?)').run(digestToken(token), u.IdUsuario, csrf, Date.now()+28800000);
        res.setHeader('Set-Cookie', cookie(token)); json(res, 200, { user: publicUser(u), csrf }); return true;
      }
      const user = current(req);
      if (!['GET'].includes(method) && req.headers['x-csrf-token'] !== user.CSRF) fail(403, 'Recarregue a página antes de tentar novamente.');
      if (p === '/api/session' && method === 'GET') { json(res, 200, { user: publicUser(user), csrf: user.CSRF }); return true; }
      if (p === '/api/me/profile' && method === 'GET') {
        const team = user.IdEquipe ? db.prepare('SELECT NomeEquipe FROM Equipe WHERE IdEquipe=?').get(user.IdEquipe) : null;
        // This endpoint has no target-user parameter: only the authenticated
        // account may receive its decrypted email, exclusively for its profile.
        const profile = { ...publicUser(user), email: decrypt(user.Login), teamName: redactEmails(team?.NomeEquipe || null) };
        res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff' });
        res.end(JSON.stringify({ profile })); return true;
      }
      if (p === '/api/me/account' && method === 'DELETE') {
        const data = await body(req);
        if (data.confirm !== true) fail(400, 'Confirme a exclusão definitiva da sua conta.');
        chat.cancelUser(user.IdUsuario);
        anonymizeAndDeleteUser(db, user.IdUsuario);
        res.setHeader('Set-Cookie', cookie('', true));
        json(res, 200, { ok: true });
        return true;
      }
      if (p === '/api/logout' && method === 'POST') { chat.suspendUser(user.IdUsuario);db.prepare('DELETE FROM SessaoWeb WHERE TokenHash=?').run(user.TokenHash); res.setHeader('Set-Cookie', cookie('', true)); json(res, 200, { ok: true }); return true; }
      if (p === '/api/password' && method === 'POST') {
        const data = await body(req); const newPassword = text(data.password, 256);
        if (newPassword.length < 12) fail(400, 'Use uma senha com pelo menos 12 caracteres.');
        if (!await verifyPassword(String(data.currentPassword || ''), user.Senha)) fail(400, 'A senha atual está incorreta.');
        const hashed = await hashPassword(newPassword);
        transaction(db, () => { db.prepare('UPDATE Usuario SET Senha=?,TrocarSenha=0 WHERE IdUsuario=?').run(hashed, user.IdUsuario); db.prepare('DELETE FROM SessaoWeb WHERE IdUsuario=?').run(user.IdUsuario); });
        res.setHeader('Set-Cookie', cookie('', true)); json(res, 200, { ok: true }); return true;
      }
      if (user.TrocarSenha) fail(403, 'Troque sua senha temporária antes de continuar.');
      if(await chat.route({req,res,url,user,data:()=>body(req)}))return true;
      if (p.startsWith('/api/admin/')) {
        if (!user.IsADM) fail(403, 'Acesso exclusivo de administradores.');
        if (p === '/api/admin/teams' && method === 'GET') { json(res, 200, { teams: teams(), mailConfigured: mailConfigured() }); return true; }
        if (p === '/api/admin/teams' && method === 'POST') { const data = await body(req); const nome = text(data.nome); if (db.prepare('SELECT 1 FROM Equipe WHERE NomeEquipe=? AND Ativa=1').get(nome)) fail(409, 'Já existe uma equipe com esse nome.'); const result = db.prepare('INSERT INTO Equipe(NomeEquipe) VALUES (?)').run(nome); json(res, 201, { id: Number(result.lastInsertRowid) }); return true; }
        const teamRoute = p.match(/^\/api\/admin\/teams\/(\d+)$/);
        if (teamRoute) {
          const key = teamExists(teamRoute[1]);
          if (method === 'PUT') { const data = await body(req); const nome = text(data.nome); if (db.prepare('SELECT 1 FROM Equipe WHERE NomeEquipe=? AND Ativa=1 AND IdEquipe<>?').get(nome,key)) fail(409,'Já existe uma equipe com esse nome.'); db.prepare('UPDATE Equipe SET NomeEquipe=? WHERE IdEquipe=?').run(nome,key); json(res, 200, { ok: true }); return true; }
          if (method === 'DELETE') { transaction(db, () => { db.prepare('UPDATE Equipe SET Ativa=0 WHERE IdEquipe=?').run(key); db.prepare('UPDATE Usuario SET IdEquipe=NULL WHERE IdEquipe=?').run(key); }); json(res, 200, { ok: true }); return true; }
        }
        if (p === '/api/admin/users' && method === 'GET') {
          const users = db.prepare('SELECT * FROM Usuario ORDER BY IdUsuario DESC').all().map(u => {
            const email = decrypt(u.Login);
            const nome = decryptOptional(u.NomeCifrado) || email;
            return { ...publicUser(u), nome, email, active: !!u.Ativo };
          });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
          res.end(JSON.stringify({ users }));
          return true;
        }
        if (p === '/api/admin/password' && method === 'POST') {
          const data = await body(req); const email = normalizeEmail(data.email);
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) fail(400, 'Informe um e-mail válido.');
          const domains = (process.env.CORPORATE_DOMAINS || '').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);
          if (!domains.length) fail(503, 'Configure CORPORATE_DOMAINS com o domínio corporativo autorizado.');
          if (!domains.includes(email.split('@')[1])) fail(400, 'Use um e-mail do domínio corporativo autorizado.');
          for (const [k,v] of drafts) if (v.until < Date.now() || v.actor === user.IdUsuario) drafts.delete(k);
          const password = randomPassword(), draft = randomToken();
          drafts.set(draft, { actor: user.IdUsuario, email, password, until: Date.now()+300000 });
          json(res, 200, { draft, generated: true }); return true;
        }
        if (p === '/api/admin/users' && method === 'POST') {
          const data = await body(req), draft = drafts.get(data.draft);
          if (!draft || draft.actor !== user.IdUsuario || draft.until < Date.now() || draft.email !== normalizeEmail(data.email)) fail(400, 'Gere uma nova senha para este e-mail.');
          const [adm,rh] = roles(data); const team = teamExists(data.teamId ?? null); const nome = optionalName(data.nome);
          if (db.prepare('SELECT 1 FROM Usuario WHERE LoginHash=?').get(loginIndex(draft.email))) fail(409, 'Este e-mail já está cadastrado.');
          drafts.delete(data.draft);
          const hashed = await hashPassword(draft.password);
          // Reserve the email while SMTP is running; an inactive reservation cannot log in.
          const publicId = randomPublicId();
          const result = db.prepare('INSERT INTO Usuario(Login,LoginHash,Senha,IsADM,IsRH,IdEquipe,PublicId,NomeCifrado,Ativo,TrocarSenha) VALUES (?,?,?,?,?,?,?,?,0,1)').run(encrypt(draft.email),loginIndex(draft.email),hashed,adm,rh,team,publicId,nome ? encrypt(nome) : null);
          try { await deliver(draft.email,draft.password); }
          catch (error) {
            db.prepare('DELETE FROM Usuario WHERE IdUsuario=? AND Ativo=0').run(result.lastInsertRowid);
            const failure = mailFailure(error);
            console.error('SMTP:', failure.code);
            fail(502, `${failure.message} O cadastro não foi concluído. Gere uma nova senha para tentar novamente.`);
          }
          db.prepare('UPDATE Usuario SET Ativo=1 WHERE IdUsuario=?').run(result.lastInsertRowid); drafts.delete(data.draft);
          json(res, 201, { ok: true, publicId, message: 'Usuário cadastrado com sucesso.' }); return true;
        }
        const userRoute = p.match(/^\/api\/admin\/users\/(NKS-[A-F0-9]{32})$/);
        if (userRoute && ['PUT','DELETE'].includes(method)) {
          const target = db.prepare('SELECT * FROM Usuario WHERE PublicId=?').get(userRoute[1]); if (!target) fail(404, 'Usuário não encontrado.');
          if (method === 'DELETE') {
            if (url.searchParams.get('permanent') === 'true') {
              const data = req.headers['content-type'] ? await body(req) : {};
              if (target.IdUsuario === user.IdUsuario && data.confirm !== true) fail(400, 'Confirme a exclusão definitiva da própria conta.');
              chat.cancelUser(target.IdUsuario);
              anonymizeAndDeleteUser(db, target.IdUsuario);
              if (target.IdUsuario === user.IdUsuario) res.setHeader('Set-Cookie', cookie('', true));
            } else {
              keepAdmin(target,0,target.IsADM);
              transaction(db,()=>{db.prepare('UPDATE Usuario SET Ativo=0 WHERE IdUsuario=?').run(target.IdUsuario);db.prepare('DELETE FROM SessaoWeb WHERE IdUsuario=?').run(target.IdUsuario);});
            }
          }
          else { const data = await body(req); const [adm,rh] = roles(data); const active=flag(data.active); keepAdmin(target,active,adm); const team=teamExists(data.teamId??null); const nome=Object.hasOwn(data,'nome')?optionalName(data.nome):null; const nomeCifrado=Object.hasOwn(data,'nome')?(nome?encrypt(nome):null):target.NomeCifrado; transaction(db,()=>{db.prepare('UPDATE Usuario SET IsADM=?,IsRH=?,IdEquipe=?,Ativo=?,NomeCifrado=? WHERE IdUsuario=?').run(adm,rh,team,active,nomeCifrado,target.IdUsuario);db.prepare('DELETE FROM SessaoWeb WHERE IdUsuario=?').run(target.IdUsuario);}); }
          json(res, 200, { ok: true }); return true;
        }
      }
      if (reports && await reports({ req, res, url, user, db, data: () => body(req) })) return true;
      fail(404, 'Recurso não encontrado.');
    } catch (error) {
      if (!error.status) console.error('API:', error.code || error.name);
      json(res, error.status || 500, { error: error.status ? error.message : 'Não foi possível concluir a operação.' }); return true;
    }
  }
  return { route, db, drainRecovery:recovery.drain, closeChat:chat.close };
}
