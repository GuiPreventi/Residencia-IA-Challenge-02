import { openDatabase, transaction } from './database.mjs';
import { encrypt, loginIndex, hashPassword, randomPassword, randomPublicId } from './security.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { runtimeDir } from './config.mjs';

const db = openDatabase(); const credentials = [];
for (const [email,adm,rh,nome] of [['adm@niksen.test',1,0,'Mariana Costa'],['rh@niksen.test',0,1,'Rafael Oliveira'],['usuario@niksen.test',0,0,'Camila Ferreira']]) {
  // An existing administrator replaces the bootstrap account; do not recreate it.
  if (adm && db.prepare('SELECT 1 FROM Usuario WHERE IsADM=1 AND Ativo=1').get()) continue;
  if (db.prepare('SELECT 1 FROM Usuario WHERE LoginHash=?').get(loginIndex(email))) continue;
  const password = randomPassword(), hash = await hashPassword(password);
  transaction(db, () => db.prepare('INSERT INTO Usuario(Login,LoginHash,Senha,IsADM,IsRH,PublicId,NomeCifrado,TrocarSenha) VALUES (?,?,?,?,?,?,?,0)').run(encrypt(email),loginIndex(email),hash,adm,rh,randomPublicId(),encrypt(nome)));
  credentials.push(`${email} | ${password}`);
}
db.close();
if (credentials.length) {
  const file = path.join(runtimeDir,'test-logins.txt');
  fs.appendFileSync(file,credentials.join('\n')+'\n',{mode:0o600});
  console.log('Contas de teste criadas, sem envio de e-mail. Credenciais locais em .runtime/test-logins.txt (ignorado pelo Git).');
} else console.log('Contas de teste já existem; nenhuma senha foi alterada.');
