// Cria uma equipe e contas de participante já vinculadas a ela, sem precisar de e-mail (SMTP).
// Uso: node backend/criar-equipe.mjs "Nome da equipe" [quantidade] [--senha "senha igual para todos"]
// Sem --senha, cada conta recebe uma senha aleatória. A quantidade padrão é 5.
// Cada conta recebe uma senha temporária; no primeiro acesso o sistema pede para trocar.
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase, transaction } from './database.mjs';
import { encrypt, loginIndex, hashPassword, randomPassword, randomPublicId } from './security.mjs';
import { runtimeDir } from './config.mjs';

const args = process.argv.slice(2);
const iSenha = args.indexOf('--senha');
const senhaFixa = iSenha >= 0 ? args[iSenha + 1] : null;
const livres = args.filter((_, i) => iSenha < 0 || (i !== iSenha && i !== iSenha + 1));
const nome = livres[0];
const quantidade = Number(livres[1] || 5);
if (iSenha >= 0 && (!senhaFixa || senhaFixa.length < 8)) {
  console.log('A senha precisa ter pelo menos 8 caracteres. Exemplo: --senha "Niksen2026!"');
  process.exit(1);
}
if (!nome || !Number.isInteger(quantidade) || quantidade < 1 || quantidade > 50) {
  console.log('Uso: node backend/criar-equipe.mjs "Nome da equipe" [quantidade de participantes, padrão 5]');
  process.exit(1);
}

const db = openDatabase();
if (db.prepare('SELECT 1 FROM Equipe WHERE lower(trim(NomeEquipe))=lower(trim(?))').get(nome)) {
  console.log(`Já existe uma equipe chamada "${nome}". Escolha outro nome.`);
  db.close();
  process.exit(1);
}

const senhas = Array.from({ length: quantidade }, () => senhaFixa || randomPassword());
const hashes = [];
for (const senha of senhas) hashes.push(await hashPassword(senha));

const contas = transaction(db, () => {
  const equipe = Number(db.prepare('INSERT INTO Equipe(NomeEquipe) VALUES (?)').run(nome).lastInsertRowid);
  return senhas.map((senha, i) => {
    const email = `participante${i + 1}.equipe${equipe}@niksen.test`;
    db.prepare('INSERT INTO Usuario(Login,LoginHash,Senha,IsADM,IsRH,IdEquipe,PublicId,NomeCifrado,Ativo,TrocarSenha) VALUES (?,?,?,0,0,?,?,?,1,1)')
      .run(encrypt(email), loginIndex(email), hashes[i], equipe, randomPublicId(), encrypt(`Participante ${i + 1}`));
    return `${email} | ${senha}`;
  });
});
db.close();

fs.appendFileSync(path.join(runtimeDir, 'test-logins.txt'), `# Equipe "${nome}" (senha temporária, troca no primeiro acesso)\n${contas.join('\n')}\n`, { mode: 0o600 });
console.log(`Equipe "${nome}" criada com ${quantidade} participantes. Logins (e-mail | senha temporária):\n`);
console.log(contas.join('\n'));
console.log('\nNo primeiro acesso, cada pessoa troca a senha. Os logins também foram salvos em .runtime/test-logins.txt.');
