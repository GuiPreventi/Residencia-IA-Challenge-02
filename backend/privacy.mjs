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
      pontos_de_atencao:snapshot.analise.pontos_de_atencao,conclusao_individual:snapshot.analise.conclusao_individual } : null,
    fontes:snapshot.fontes || [], grafico_b64:snapshot.grafico_b64 || null, geradoEm:snapshot.geradoEm,
  });
}

export function teamSnapshot(snapshot) {
  const g = snapshot.grupo;
  return redactEmails({
    grupo:{nome:g.nome,score_geral:g.score_geral,margem_erro:g.margem_erro,pilares:g.pilares,historico:g.historico,
      participantes:g.participantes,ids_participantes:[...new Set((g.ids_participantes || []).filter(value => publicIdPattern.test(value)))].sort(),
      // Explicabilidade do Agente 1: pergunta, resposta, nota e justificativa de cada participante, só pelo ID.
      explicabilidade:(Array.isArray(g.explicabilidade) ? g.explicabilidade : []).filter(p => publicIdPattern.test(p?.id))
        .map(p => ({id:p.id,interacoes:(p.interacoes || []).map(i => ({pilar:i.pilar,item:i.item,pergunta:i.pergunta,resposta:i.resposta,nota:i.nota,justificativa:i.justificativa}))}))},
    analise:snapshot.analise ? {analise_scores_e_historico:snapshot.analise.analise_scores_e_historico,
      pontos_de_atencao:snapshot.analise.pontos_de_atencao,
      // Relatórios gerados antes destes campos continuam válidos: os campos ficam vazios.
      recomendacoes:Array.isArray(snapshot.analise.recomendacoes) ? snapshot.analise.recomendacoes : [],
      diretrizes_nr01:typeof snapshot.analise.diretrizes_nr01 === 'string' ? snapshot.analise.diretrizes_nr01 : null,
      conclusao_grupo:snapshot.analise.conclusao_grupo} : null,
    fontes:snapshot.fontes || [], grafico_b64:snapshot.grafico_b64 || null,
    inicio:snapshot.inicio,fim:snapshot.fim,geradoEm:snapshot.geradoEm,
  });
}
