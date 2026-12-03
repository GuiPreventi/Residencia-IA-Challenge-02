const dimensions = [
  ['Exaustão', '2,8', 0.56],
  ['Distanciamento mental', '2,2', 0.44],
  ['Aspectos cognitivos', '2,4', 0.48],
  ['Aspectos emocionais', '2,3', 0.46],
];

// Visual model only. These examples are never read from or saved to the database.
export function renderPersonalAnalysis({ ui, session }) {
  return `<div class="personal-analysis">
    <div class="section-heading">
      <div>
        <span class="eyebrow">O cuidado em perspectiva</span>
        <h1>Acompanhamento</h1>
        <p>Um olhar sobre o seu bem-estar no trabalho.</p>
      </div>
      <button class="secondary analysis-export" type="button" disabled aria-describedby="analysis-preview-note">${ui.icon('download')} Exportar resumo</button>
    </div>

    <div class="analysis-preview" role="note" id="analysis-preview-note">
      <span class="pill">Prévia visual</span>
      <p>Os dados abaixo são ilustrativos e não representam uma avaliação sua. A seleção de período e a exportação estarão disponíveis em uma próxima etapa.</p>
    </div>

    <div class="dashboard-toolbar analysis-toolbar">
      <label for="analysis-period">Período
        <select id="analysis-period" disabled aria-describedby="analysis-preview-note"><option>Novembro de 2026 · Exemplo</option></select>
      </label>
      <span class="analysis-identity">Seu ID <code class="public-id">${ui.escape(session.publicId)}</code></span>
    </div>

    <div class="metric-grid">
      <section class="metric" aria-labelledby="analysis-score-title">
        <span id="analysis-score-title">Score geral do BAT</span>
        <strong>2,41<small> / 5</small></strong>
        <div class="progress" aria-hidden="true"><span style="transform:scaleX(.482)"></span></div>
        <p>Exemplo de apresentação do indicador geral</p>
      </section>
      <section class="metric" aria-labelledby="analysis-responses-title">
        <span id="analysis-responses-title">Itens respondidos</span>
        <strong>12<small> / 12</small></strong>
        <div class="progress" aria-hidden="true"><span></span></div>
        <p>Exemplo de uma avaliação completa</p>
      </section>
    </div>

    <div class="analytics-grid">
      <section class="panel analysis-evolution" aria-labelledby="analysis-evolution-title">
        <div class="panel-heading">
          <div><h2 id="analysis-evolution-title">Um olhar ao longo do tempo</h2><p>Evolução do indicador nos últimos ciclos</p></div>
          <span class="legend"><i></i> Exemplo</span>
        </div>
        <div class="chart" role="img" aria-label="Evolução ilustrativa: julho 3,1; agosto 2,9; setembro 2,7; outubro 2,5; novembro 2,41. Estes não são resultados pessoais.">
          <div class="chart-y" aria-hidden="true"><span>5,0</span><span>4,0</span><span>3,0</span><span>2,0</span><span>1,0</span></div>
          <svg viewBox="0 0 600 200" preserveAspectRatio="none" aria-hidden="true">
            <defs><linearGradient id="personal-analysis-fill" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#a5b995" stop-opacity=".4"/><stop offset="1" stop-color="#a5b995" stop-opacity="0"/></linearGradient></defs>
            <g stroke="#e8eae2" stroke-dasharray="3 5"><path d="M0 5H600M0 50H600M0 95H600M0 140H600M0 185H600"/></g>
            <path d="M12 90C75 90 99 101 155 100S245 110 300 109S397 120 445 118S540 123 586 122V195H12Z" fill="url(#personal-analysis-fill)"/>
            <path d="M12 90C75 90 99 101 155 100S245 110 300 109S397 120 445 118S540 123 586 122" stroke="#6c8561" stroke-width="3" fill="none" vector-effect="non-scaling-stroke"/>
            <g fill="#faf9f6" stroke="#6c8561" stroke-width="3"><circle cx="12" cy="90" r="4"/><circle cx="155" cy="100" r="4"/><circle cx="300" cy="109" r="4"/><circle cx="445" cy="118" r="4"/><circle cx="586" cy="122" r="5"/></g>
          </svg>
          <div class="chart-x" aria-hidden="true"><span>Jul</span><span>Ago</span><span>Set</span><span>Out</span><span>Nov</span></div>
        </div>
        <div class="chart-caption">Cada ciclo de escuta ajuda a acompanhar o que muda com o tempo.</div>
      </section>

      <section class="panel dimensions" aria-labelledby="analysis-dimensions-title">
        <h2 id="analysis-dimensions-title">Dimensões da escuta</h2>
        <p>Quatro perspectivas do bem-estar no trabalho</p>
        ${dimensions.map(([name, value, fraction]) => `<div class="dimension"><div><span>${name}</span><strong>${value}<small> / 5</small></strong></div><div class="progress" aria-hidden="true"><span style="transform:scaleX(${fraction})"></span></div></div>`).join('')}
      </section>
    </div>

    <div class="privacy-banner">
      ${ui.icon('shield')}
      <div><strong>Um espaço que é seu.</strong><p>Este painel é destinado ao seu relatório individual. O RH consulta apenas os indicadores coletivos da equipe.</p></div>
    </div>
  </div>`;
}
