import { anonimizarTexto } from './anonymize.mjs';

const publicIdPattern = /^NKS-[A-F0-9]{32}$/;

// Protect legacy reports and model-generated text as well as structured fields.
export function redactEmails(value) {
  if (typeof value === 'string') return value.replace(/[^\s<>"'()]+@[^\s<>"'()]+\.[^\s<>"'()]+/g, '[e-mail protegido]');
  if (Array.isArray(value)) return value.map(redactEmails);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key,item]) => [redactEmails(key),redactEmails(item)]));
  return value;
}

export function personalSnapshot(snapshot, publicId) {
  const d = snapshot.dados;
  return redactEmails({
    dados: { id_avaliacao:d.id_avaliacao, identificador:publicId, equipe:d.equipe, periodo:d.periodo,
      score_geral:d.score_geral, itens_faltantes:d.itens_faltantes, pilares:d.pilares, historico:d.historico,
      respostas:(d.respostas || []).map(r => ({pilar:r.pilar,pergunta:r.pergunta,nota:r.nota,
        pergunta_agente:r.pergunta_agente ?? null,resposta:r.resposta ?? null,justificativa:r.justificativa ?? null})) },
    analise:snapshot.analise ? { analise_scores_e_historico:snapshot.analise.analise_scores_e_historico,
      pontos_de_atencao:snapshot.analise.pontos_de_atencao,
      ...(Array.isArray(snapshot.analise.recomendacoes) ? { recomendacoes: snapshot.analise.recomendacoes } : {}),
      ...(typeof snapshot.analise.diretrizes_nr01 === 'string' ? { diretrizes_nr01: snapshot.analise.diretrizes_nr01 } : {}),
      conclusao_individual:snapshot.analise.conclusao_individual } : null,
    fontes:snapshot.fontes || [], grafico_b64:snapshot.grafico_b64 || null, geradoEm:snapshot.geradoEm,
  });
}

const paraRH = texto => anonimizarTexto(redactEmails(texto));

export function teamSnapshot(snapshot) {
  const g = snapshot.grupo;
  return redactEmails({
    grupo:{nome:g.nome,score_geral:g.score_geral,margem_erro:g.margem_erro,pilares:g.pilares,historico:g.historico,
      participantes:g.participantes,ids_participantes:[...new Set((g.ids_participantes || []).filter(value => publicIdPattern.test(value)))].sort(),
      // Explicabilidade do Agente 1: pergunta, resposta, nota e justificativa de cada participante, só pelo ID.
      explicabilidade:(Array.isArray(g.explicabilidade) ? g.explicabilidade : []).filter(p => publicIdPattern.test(p?.id))
        // Para o RH, pronomes (ele, ela...) e cargos ou parentescos ("meu chefe") viram [pessoa].
        // Os nomes e apelidos já foram trocados pelo spaCy em reports.mjs.
        .map(p => ({id:p.id,interacoes:(p.interacoes || []).map(i => ({pilar:i.pilar,item:i.item,pergunta:paraRH(i.pergunta),resposta:paraRH(i.resposta),nota:i.nota,justificativa:paraRH(i.justificativa)}))}))},
    analise:snapshot.analise ? {analise_scores_e_historico:snapshot.analise.analise_scores_e_historico,
      pontos_de_atencao:snapshot.analise.pontos_de_atencao,
      // Relatórios gerados antes destes campos continuam válidos: os campos ficam vazios.
      recomendacoes:Array.isArray(snapshot.analise.recomendacoes) ? snapshot.analise.recomendacoes : [],
      diretrizes_nr01:typeof snapshot.analise.diretrizes_nr01 === 'string' ? snapshot.analise.diretrizes_nr01 : null,
      conclusao_grupo:snapshot.analise.conclusao_grupo} : null,
    fontes:snapshot.fontes || [], grafico_b64:snapshot.grafico_b64 || null,
    inicio:snapshot.inicio,fim:snapshot.fim,geradoEm:snapshot.geradoEm,
    // true quando os nomes da explicabilidade já passaram pelo spaCy na geração do relatório.
    anonimizado:snapshot.anonimizado===true,
  });
}
