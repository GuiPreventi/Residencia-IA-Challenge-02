let selection=null;
let stopUpdates=()=>{};
let latest=null;
let previousMeters;
export function unmountPersonalAnalysis(){stopUpdates();stopUpdates=()=>{};}
export function resetPersonalAnalysis(){unmountPersonalAnalysis();selection=null;latest=null;previousMeters=undefined;}
const number=value=>Number.isFinite(value)?new Intl.NumberFormat('pt-BR',{maximumFractionDigits:2}).format(value):'—';
export async function changePersonalPeriod(event,context){if(event.target.id==='analysis-period'){selection=event.target.value;await context.render();}}

function meter(key, fraction) {
  const fill = Math.min(1, Math.max(0, fraction));
  return `<div class="progress" aria-hidden="true"><span data-meter="${key}" style="transform:scaleX(${fill})"></span></div>`;
}

function captureMeters(panel) {
  const bars = panel ? [...panel.querySelectorAll('[data-meter]')] : [];
  return new Map(bars.map(bar => [
    bar.dataset.meter,
    { target: bar.style.transform, visible: getComputedStyle(bar).transform }
  ]));
}

function revealMeters(panel, previous) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const style = getComputedStyle(panel);
  const duration = parseFloat(style.getPropertyValue('--motion-panel'));
  const easing = style.getPropertyValue('--ease-out').trim();
  for (const bar of panel.querySelectorAll('[data-meter]')) {
    const target = bar.style.transform;
    const old = previous?.get(bar.dataset.meter);
    const from = old?.visible || 'scaleX(0)';
    if (old?.target === target || (!old && target === from)) continue;
    bar.animate([{transform: from}, {transform: target}], {duration, easing});
  }
}

export async function renderPersonalAnalysis(context) {
  const {request}=context;
  const chosen = selection;
  const {acompanhamento:result}=await request('/me/acompanhamento'+(chosen?'?evaluation='+encodeURIComponent(chosen):''));
  if (context.isView('mine') && selection === chosen) {
    previousMeters = captureMeters(document.querySelector('.personal-analysis'));
    latest = result;
  }
  return personalMarkup(context,result);
}
function personalMarkup(context,result){
  const {ui,session}=context,e=ui.escape;
  const a=result.avaliacao;
  const progress=a?a.itens_respondidos/12:0;
  const needsConversation = !a || !a.completa;
  const analysis = result.analise;
  const fontes = Array.isArray(result.fontes) ? result.fontes : [];
  const respostas = Array.isArray(result.respostas) ? result.respostas : [];
  const actionsMarkup = a?.pronta ? `<div class="report-title-actions"><button type="button" class="primary" data-portal="generate-own" data-id="${a.id}">${analysis ? 'Atualizar análise' : 'Gerar análise'}</button><button type="button" class="secondary" data-portal="download-pdf" data-id="${a.id}">${ui.icon('download')} Baixar PDF</button><button type="button" class="text-button" data-portal="download-html" data-id="${a.id}">Versão HTML</button></div>` : '';
  const analysisPanel = a?.pronta ? `<section class="panel"><h2>Análise do Agente 2</h2>${analysis ? `<p class="report-copy">${e(analysis.analise_scores_e_historico || 'Não disponível')}</p>${analysis.pontos_de_atencao?.length ? `<h3>Pontos de atenção</h3><ul>${analysis.pontos_de_atencao.map(p => `<li>${e(p)}</li>`).join('')}</ul>` : ''}${analysis.recomendacoes?.length ? `<h3>Recomendações (Playbook de Intervenções)</h3><ul>${analysis.recomendacoes.map(r => `<li>${e(r)}</li>`).join('')}</ul>` : ''}${analysis.diretrizes_nr01 ? `<h3>Diretrizes da NR-01</h3><p class="report-copy">${e(analysis.diretrizes_nr01)}</p>` : ''}<h3>Conclusão</h3><p class="report-copy">${e(analysis.conclusao_individual || 'Não disponível')}</p>${fontes.length ? `<h3>Referências consultadas</h3><ul>${fontes.map(f => `<li>${e(f)}</li>`).join('')}</ul>` : ''}` : '<p>A análise do Agente 2 ainda não foi gerada. Clique em “Gerar análise” para gerar sua devolutiva e incluí-la no PDF.</p>'}</section>` : '';
  const justificationsPanel = a?.pronta && respostas.length ? `<section class="panel"><h2>Justificativas do Agente 1 (BAT-12)</h2><p>Registros e justificativas atribuídas a cada um dos 12 itens.</p><div class="table-scroll" tabindex="0"><table><thead><tr><th>Pilar</th><th>Item BAT</th><th>Sua resposta</th><th>Nota</th><th>Justificativa do Agente 1</th></tr></thead><tbody>${respostas.map(r => `<tr><td>${e(r.pilar)}</td><td>${e(r.item || r.pergunta)}</td><td>${e(r.resposta || 'Não registrada')}</td><td>${number(r.nota)}</td><td>${e(r.justificativa || 'Não registrada')}</td></tr>`).join('')}</tbody></table></div></section>` : '';
  const nextStep = needsConversation ? `<section class="next-step" aria-labelledby="next-step-title">
    <div class="next-step-copy">
      <h2 id="next-step-title">${a ? 'Conclua sua avaliação' : 'Comece pela conversa'}</h2>
      <p>${a ? `Você respondeu ${a.itens_respondidos} de 12 itens. Complete as respostas para ver a análise.` : 'Converse sobre sua rotina de trabalho. Suas respostas aos 12 itens dão origem à sua avaliação.'}</p>
      <button type="button" class="primary" data-portal="nav" data-view="chat">${ui.icon('chat')} Ir para a conversa</button>
    </div>
    <div class="mark-study" aria-hidden="true"><span class="niksen-symbol"><img src="assets/symbol.png" alt="" width="683" height="930"></span></div>
  </section>` : !a.pronta ? '<p class="portal-warning" role="status">As respostas estão completas. Aguarde o registro dos scores da avaliação.</p>' : '';
  return `<div class="personal-analysis">
    <div class="section-heading"><div><h1>Acompanhamento</h1><p>Suas avaliações de bem-estar no trabalho.</p></div><div class="report-title-actions">${actionsMarkup}<span class="analysis-sync" role="status" hidden></span></div></div>
    ${nextStep}
    <div class="dashboard-toolbar analysis-toolbar"><h2>Sua avaliação</h2>${a ? `<label for="analysis-period">Data da avaliação<select id="analysis-period">${result.avaliacoes.map(row=>`<option value="${row.id}" ${row.id===a.id?'selected':''}>${e(row.data)} · Avaliação ${row.id}${!row.completa?' · Incompleta':''}</option>`).join('')}</select></label>` : '<span>Ainda sem avaliações</span>'}</div>
    <div class="metric-grid"><section class="metric"><span>Score geral do BAT</span><strong>${number(a?.score_geral)}<small> / 5</small></strong>${meter('score', (a?.score_geral||0)/5)}<p>${a?.pronta?'Score registrado pelo Agente 1':'Disponível após a avaliação completa'}</p></section><section class="metric"><span>Itens respondidos</span><strong>${a?.itens_respondidos||0}<small> / 12</small></strong>${meter('responses', progress)}<p>${a?.completa?'Todos os itens foram respondidos':'Conclua todas as respostas da conversa'}</p></section></div>
    <div class="analytics-grid"><section class="panel analysis-evolution"><div class="panel-heading"><div><h2>Um olhar ao longo do tempo</h2><p>Evolução das suas avaliações completas até o período selecionado</p></div><span class="legend"><i></i> Seus resultados</span></div>${result.grafico_b64?`<img class="report-chart" src="data:image/png;base64,${result.grafico_b64}" alt="Evolução temporal dos seus scores gerais do BAT">`:`<p role="status">${e(result.erro_grafico||(result.historico.length<2?'São necessárias pelo menos duas avaliações completas com score para mostrar a evolução.':'O gráfico não foi disponibilizado pela API.'))}</p>`}<div class="chart-caption">${result.historico.length} avaliação(ões) completa(s) no histórico. Conversas incompletas não entram na evolução.</div></section>
    <section class="panel dimensions"><h2>Dimensões da escuta</h2><p>Scores registrados na avaliação selecionada</p>${a?Object.entries(a.pilares).map(([name,p])=>`<div class="dimension"><div><span>${e(name)}</span><strong>${number(p.score)}<small> / 5</small></strong></div>${meter(`dimension:${e(name)}`, (p.score||0)/5)}</div>`).join(''):'<p>As quatro dimensões aparecerão após sua avaliação.</p>'}</section></div>
    ${analysisPanel}
    ${justificationsPanel}
    <div class="privacy-banner">${ui.icon('shield')}<div><strong>Privacidade dos resultados</strong><p>Este painel mostra somente seus dados. O RH consulta os indicadores coletivos da equipe.</p><p>Seu ID <code class="public-id">${e(session.publicId)}</code></p></div></div>
  </div>`;
}

export function mountPersonalAnalysis(context){
  unmountPersonalAnalysis();
  let panel=document.querySelector('.personal-analysis'),stopped=false,timer,busy=false;
  if(!panel||!latest)return;
  revealMeters(panel, previousMeters);
  previousMeters=undefined;
  let version=latest.version,chartError=!!latest.erro_grafico,retryAt=Date.now()+30000;
  const status=text=>{const label=panel.querySelector('.analysis-sync');if(label){label.hidden=!text;if(label.textContent!==text)label.textContent=text;}};
  async function update(){
    if(stopped||busy||!panel.isConnected||document.hidden)return;
    busy=true;
    try{
      const current=await context.request('/me/acompanhamento/version');
      if(stopped||!panel.isConnected)return;
      if(current.version!==version||(chartError&&Date.now()>=retryAt)){
        const chosen=selection;
        const {acompanhamento:next}=await context.request('/me/acompanhamento'+(chosen?'?evaluation='+encodeURIComponent(chosen):''));
        if(stopped||!panel.isConnected||selection!==chosen)return;
        // Keep focus on the filter or action being used.
        if(panel.contains(document.activeElement))return;
        const meters=captureMeters(panel);
        const template=document.createElement('template');template.innerHTML=personalMarkup(context,next);
        panel.replaceWith(template.content.firstElementChild);panel=document.querySelector('.personal-analysis');
        revealMeters(panel, meters);
        latest=next;version=next.version;chartError=!!next.erro_grafico;retryAt=Date.now()+30000;
      }
      status('');
    }catch(error){
      if(stopped||!panel.isConnected)return;
      status(error.status===401?'Sessão expirada. Entre novamente.':'Sem conexão. Tentando atualizar novamente…');
      if(error.status===401||error.status===403)stopUpdates();
    }finally{busy=false;}
  }
  const schedule=async()=>{await update();if(!stopped&&panel.isConnected)timer=setTimeout(schedule,3000);};
  const resume=()=>{if(!document.hidden)void update();};
  document.addEventListener('visibilitychange',resume);window.addEventListener('focus',resume);
  stopUpdates=()=>{stopped=true;clearTimeout(timer);document.removeEventListener('visibilitychange',resume);window.removeEventListener('focus',resume);};
  timer=setTimeout(schedule,3000);
}
