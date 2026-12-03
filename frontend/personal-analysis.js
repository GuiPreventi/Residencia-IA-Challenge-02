let selection=null;
let stopUpdates=()=>{};
let latest=null;
export function unmountPersonalAnalysis(){stopUpdates();stopUpdates=()=>{};}
export function resetPersonalAnalysis(){unmountPersonalAnalysis();selection=null;latest=null;}
const number=value=>Number.isFinite(value)?new Intl.NumberFormat('pt-BR',{maximumFractionDigits:2}).format(value):'—';
export async function changePersonalPeriod(event,context){if(event.target.id==='analysis-period'){selection=event.target.value;await context.render();}}

export async function renderPersonalAnalysis(context) {
  const {request}=context;
  const {acompanhamento:result}=await request('/me/acompanhamento'+(selection?'?evaluation='+encodeURIComponent(selection):''));
  latest=result;
  return personalMarkup(context,result);
}
function personalMarkup(context,result){
  const {ui,session}=context,e=ui.escape;
  const a=result.avaliacao;
  const progress=a?a.itens_respondidos/12:0;
  const warning=!a?'Seu acompanhamento começa após a conversa. Ainda não há avaliações registradas para o seu acesso.':!a.completa?`Você respondeu ${a.itens_respondidos} de 12 itens. Termine a conversa e responda todos os itens para a análise ser concluída.`:!a.pronta?'As respostas estão completas. Aguarde o Agente 1 salvar o score geral e os scores das quatro dimensões.':null;
  return `<div class="personal-analysis">
    <div class="section-heading"><div><span class="eyebrow">O cuidado em perspectiva</span><h1>Acompanhamento</h1><p>Seu bem-estar no trabalho, a partir das suas avaliações.</p></div><span class="analysis-sync" role="status">Atualização automática ativa</span></div>
    ${warning?`<div class="portal-warning" role="status"><p>${e(warning)}</p>${!a||!a.completa?'<button type="button" class="text-button" data-portal="nav" data-view="chat">Ir para a conversa</button>':''}</div>`:''}
    <div class="dashboard-toolbar analysis-toolbar"><label for="analysis-period">Avaliação<select id="analysis-period" ${!a?'disabled':''}>${result.avaliacoes.length?result.avaliacoes.map(row=>`<option value="${row.id}" ${row.id===a?.id?'selected':''}>${e(row.data)} · Avaliação ${row.id}${!row.completa?' · Incompleta':''}</option>`).join(''):'<option>Nenhuma avaliação registrada</option>'}</select></label><span class="analysis-identity">Seu ID <code class="public-id">${e(session.publicId)}</code></span></div>
    <div class="metric-grid"><section class="metric"><span>Score geral do BAT</span><strong>${number(a?.score_geral)}<small> / 5</small></strong><div class="progress" aria-hidden="true"><span style="transform:scaleX(${(a?.score_geral||0)/5})"></span></div><p>${a?.pronta?'Score registrado pelo Agente 1':'Disponível após a avaliação completa'}</p></section><section class="metric"><span>Itens respondidos</span><strong>${a?.itens_respondidos||0}<small> / 12</small></strong><div class="progress" aria-hidden="true"><span style="transform:scaleX(${progress})"></span></div><p>${a?.completa?'Todos os itens foram respondidos':'Conclua todas as respostas da conversa'}</p></section></div>
    <div class="analytics-grid"><section class="panel analysis-evolution"><div class="panel-heading"><div><h2>Um olhar ao longo do tempo</h2><p>Evolução das suas avaliações completas até o período selecionado</p></div><span class="legend"><i></i> Seus resultados</span></div>${result.grafico_b64?`<img class="report-chart" src="data:image/png;base64,${result.grafico_b64}" alt="Evolução temporal dos seus scores gerais do BAT">`:`<p role="status">${e(result.erro_grafico||(result.historico.length<2?'São necessárias pelo menos duas avaliações completas com score para mostrar a evolução.':'O gráfico não foi disponibilizado pela API.'))}</p>`}<div class="chart-caption">${result.historico.length} avaliação(ões) completa(s) no histórico. Conversas incompletas não entram na evolução.</div></section>
    <section class="panel dimensions"><h2>Dimensões da escuta</h2><p>Scores registrados na avaliação selecionada</p>${a?Object.entries(a.pilares).map(([name,p])=>`<div class="dimension"><div><span>${e(name)}</span><strong>${number(p.score)}<small> / 5</small></strong></div><div class="progress" aria-hidden="true"><span style="transform:scaleX(${(p.score||0)/5})"></span></div></div>`).join(''):'<p>As quatro dimensões aparecerão após sua avaliação.</p>'}</section></div>
    <div class="privacy-banner">${ui.icon('shield')}<div><strong>Um espaço que é seu.</strong><p>Este painel mostra somente seus dados. O RH consulta os indicadores coletivos da equipe.</p></div></div>
  </div>`;
}

export function mountPersonalAnalysis(context){
  unmountPersonalAnalysis();
  let panel=document.querySelector('.personal-analysis'),stopped=false,timer,busy=false;
  if(!panel||!latest)return;
  let version=latest.version,chartError=!!latest.erro_grafico,retryAt=Date.now()+30000;
  const status=text=>{const label=panel.querySelector('.analysis-sync');if(label&&label.textContent!==text)label.textContent=text;};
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
        // Leave an open period selector and keyboard focus undisturbed.
        if(document.activeElement?.id==='analysis-period')return;
        const template=document.createElement('template');template.innerHTML=personalMarkup(context,next);
        panel.replaceWith(template.content.firstElementChild);panel=document.querySelector('.personal-analysis');
        latest=next;version=next.version;chartError=!!next.erro_grafico;retryAt=Date.now()+30000;
      }
      status('Atualização automática ativa');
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
