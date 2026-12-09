// Lista fixa para a explicabilidade exibida ao RH: troca por "[pessoa]" pronomes de terceira pessoa
// (ele, ela, dele...) e cargos ou parentescos ("meu chefe", "minha gestora", "o pai dela").
// Nomes e apelidos não ficam aqui: quem os encontra é o spaCy (backend/anonimizar.py), chamado
// por reports.mjs antes desta lista. A pessoa continua vendo o próprio texto original.

export const MARCADOR = '[pessoa]';

const antes = '(?<![\\p{L}])';
const depois = '(?![\\p{L}])';

// Só artigos e possessivos: preposições (de, com, para) ficam no texto para a frase continuar legível.
const determinante = '(?:(?:meu|minha|meus|minhas|nosso|nossa|nossos|nossas|seu|sua|seus|suas|o|a|os|as|um|uma)\\s+)?';

const papeis = [
  'chefe', 'chefes', 'chefa', 'gerente', 'gerentes', 'gestor', 'gestora', 'gestores', 'gestoras',
  'supervisor', 'supervisora', 'supervisores', 'supervisoras', 'coordenador', 'coordenadora', 'coordenadores', 'coordenadoras',
  'diretor', 'diretora', 'diretores', 'diretoras', 'líder', 'lider', 'líderes', 'lideres', 'patrão', 'patrao', 'patroa',
  'sócio', 'socio', 'sócia', 'socia', 'dono', 'dona', 'colega', 'colegas', 'estagiário', 'estagiaria', 'estagiária', 'estagiario',
  'marido', 'esposa', 'esposo', 'namorado', 'namorada', 'noivo', 'noiva', 'filho', 'filha', 'filhos', 'filhas',
  'mãe', 'mae', 'pai', 'pais', 'irmão', 'irmao', 'irmã', 'irma', 'irmãos', 'irmaos', 'sogro', 'sogra', 'tio', 'tia',
  'avô', 'avó', 'avo', 'primo', 'prima', 'amigo', 'amiga', 'amigos', 'amigas',
];

const pronomes = ['ele', 'ela', 'eles', 'elas', 'dele', 'dela', 'deles', 'delas', 'nele', 'nela', 'neles', 'nelas'];

const reCargo = new RegExp(`${antes}${determinante}(?:${papeis.join('|')})${depois}`, 'giu');
const rePronome = new RegExp(`${antes}(?:${pronomes.join('|')})${depois}`, 'giu');

export function anonimizarTexto(texto) {
  if (typeof texto !== 'string' || !texto) return texto;
  let saida = texto.replace(reCargo, MARCADOR).replace(rePronome, MARCADOR);
  // Tira o artigo que sobrou antes do marcador ("o [pessoa]" vira "[pessoa]").
  saida = saida.replace(/(?<![\p{L}])(?:o|a|os|as)\s+\[pessoa\]/giu, MARCADOR);
  // Junta marcadores seguidos ("meu chefe [pessoa]" vira um só "[pessoa]").
  return saida.replace(/\[pessoa\](?:\s+\[pessoa\])+/g, MARCADOR);
}
