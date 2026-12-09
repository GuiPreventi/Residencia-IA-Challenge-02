// Cria uma equipe de teste com 5 participantes fictícios e avaliações BAT-12 completas
// na semana atual, para gerar o relatório de equipe pelo login do RH.
// Uso: node backend/seed-equipe-teste.mjs ["Nome da equipe"] [--com-nomes]
// --com-nomes: respostas citam nomes, pronomes e cargos, para testar a anonimização do relatório do RH.
import fs from 'node:fs';
import { openDatabase, transaction } from './database.mjs';
import { encrypt, loginIndex, hashPassword, randomPassword, randomPublicId } from './security.mjs';

const COM_NOMES = process.argv.includes('--com-nomes');
const NOME_EQUIPE = process.argv.slice(2).find(a => !a.startsWith('--')) || 'Equipe Teste NR-01';
const itens = Object.values(JSON.parse(fs.readFileSync(new URL('./agent1-items.json', import.meta.url), 'utf8')));
const pilares = ['Exaustão', 'Distanciamento Mental', 'Prejuízo Cognitivo', 'Prejuízo Emocional'];

// Notas fictícias por participante (3 itens por pilar, na ordem dos pilares acima).
// Perfil da equipe: exaustão alta, demais pilares entre baixo e moderado.
const notas = [
  [4, 4, 3, 2, 2, 3, 3, 2, 3, 2, 2, 1],
  [4, 3, 4, 3, 2, 2, 2, 3, 3, 2, 1, 2],
  [3, 4, 4, 2, 3, 2, 3, 3, 2, 1, 2, 2],
  [5, 4, 4, 3, 3, 2, 3, 3, 3, 2, 2, 3],
  [3, 3, 4, 2, 2, 2, 2, 2, 3, 2, 1, 1],
];

// Respostas fictícias por nota, para a explicabilidade (pergunta, resposta e justificativa).
const frase = ['', 'Nunca acontece comigo', 'Acontece raramente, bem de vez em quando', 'Algumas vezes, depende da semana', 'Com frequência, quase toda semana', 'Sempre, todo dia'];
const frequencia = ['', 'nunca', 'raramente', 'algumas vezes', 'com frequência', 'sempre'];
const comNomes = ['', 'Nunca, o meu chefe Carlos é tranquilo', 'Raramente, só quando a Joana cobra prazo', 'Algumas vezes, quando ela me liga depois do expediente', 'Com frequência, minha gestora pede tudo pra ontem', 'Sempre, o Kleber da contabilidade e o pai dele me irritam'];

const media = valores => valores.reduce((a, b) => a + b, 0) / valores.length;
const sem = valores => {
  const m = media(valores);
  return Math.sqrt(valores.reduce((s, v) => s + (v - m) ** 2, 0) / (valores.length - 1)) / Math.sqrt(valores.length);
};
const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

const db = openDatabase();
if (db.prepare('SELECT 1 FROM Equipe WHERE NomeEquipe=?').get(NOME_EQUIPE)) {
  console.log(`A "${NOME_EQUIPE}" já existe. Nada foi criado.`);
  db.close();
  process.exit(0);
}

const senhas = [];
for (let i = 0; i < notas.length; i++) senhas.push(await hashPassword(randomPassword()));

transaction(db, () => {
  const equipe = Number(db.prepare('INSERT INTO Equipe(NomeEquipe) VALUES (?)').run(NOME_EQUIPE).lastInsertRowid);
  notas.forEach((linha, i) => {
    const email = `participante${i + 1}.equipe${equipe}@niksen.test`;
    const usuario = Number(db.prepare('INSERT INTO Usuario(Login,LoginHash,Senha,IdEquipe,PublicId,TrocarSenha) VALUES (?,?,?,?,?,0)')
      .run(encrypt(email), loginIndex(email), senhas[i], equipe, randomPublicId()).lastInsertRowid);
    const porPilar = Object.fromEntries(pilares.map((p, k) => [p, linha.slice(k * 3, k * 3 + 3)]));
    const scores = Object.fromEntries(pilares.map(p => [p, Number(media(porPilar[p]).toFixed(2))]));
    const margens = Object.fromEntries(pilares.map(p => [p, Number(sem(porPilar[p]).toFixed(2))]));
    const avaliacao = Number(db.prepare('INSERT INTO Avaliacao(IdUsuario,Data,ScoreGeral,MargemErroGeral,ScorePilaresJSON,MargemErroPilaresJSON,ItensFaltantes) VALUES (?,?,?,?,?,?,0)')
      .run(usuario, hoje, Number(media(linha).toFixed(2)), Number(sem(linha).toFixed(2)), JSON.stringify(scores), JSON.stringify(margens)).lastInsertRowid);
    pilares.forEach((p, k) => {
      itens.filter(item => item.pilar === p).slice(0, 3).forEach((item, j) => {
        const nota = linha[k * 3 + j];
        db.prepare('INSERT INTO Respostas(IdAvaliacao,Pilar,Pergunta,Resposta,Nota,JustificativaAgente,PerguntaAgente) VALUES (?,?,?,?,?,?,?)')
          .run(avaliacao, p, item.pergunta, encrypt(COM_NOMES ? comNomes[nota] : `${frase[nota]} (resposta fictícia de teste)`), nota,
            encrypt(`"${COM_NOMES ? comNomes[nota] : frase[nota]}" -> frequência ${frequencia[nota]} (dado de teste)`),
            encrypt(`Sobre isso: "${item.pergunta}". Com que frequência acontece com você?`));
      });
    });
  });
});
db.close();
console.log(`"${NOME_EQUIPE}" criada com 5 participantes e avaliações completas em ${hoje}.`);
console.log('Entre como RH, escolha essa equipe e gere o relatório desta semana.');
