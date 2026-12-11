import { renderPersonalAnalysis, resetPersonalAnalysis, changePersonalPeriod, mountPersonalAnalysis, unmountPersonalAnalysis } from './personal-analysis.js';
export const unmount=unmountPersonalAnalysis;
export function mount(view,context){if(view==='mine')mountPersonalAnalysis(context);}

let team=null, selected=null;
let personal=true;
export function reset() {team=null;selected=null;personal=true;resetPersonalAnalysis();}
export const handleChange=changePersonalPeriod;
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date());
const score=value=>typeof value==='number'?new Intl.NumberFormat('pt-BR',{maximumFractionDigits:2}).format(value):'Não disponível';
const heading=(title,description)=>`<div class="section-heading"><div><h1>${title}</h1><p>${description}</p></div></div>`;

export async function renderView(view,context) {
  const {request,ui}=context; const e=ui.escape;
  personal=view==='mine';
  if(selected) return detail(context);
  if(personal) return renderPersonalAnalysis(context);
  if(!team){const {teams}=await request('/rh/teams');return heading('Relatórios de equipes','Selecione uma equipe para consultar as análises por data.')+(teams.length?`<div class="report-list">${teams.map(t=>`<button class="report-list-item" data-portal="open-team" data-id="${t.id}" data-name="${e(t.nome)}"><span><strong>${e(t.nome)}${!t.ativa?' · Arquivada':''}</strong><small>${t.relatorios} relatórios disponíveis</small></span>${ui.icon('grid')}</button>`).join('')}</div>`:'<div class="empty-panel"><h2>Nenhuma equipe cadastrada.</h2><p>As equipes cadastradas pelo ADM aparecerão aqui.</p></div>');}
  const {reports}=await request(`/rh/teams/${team.id}/reports`);
  return `<button class="text-button report-back" data-portal="back-teams">Todas as equipes</button>${heading(e(team.name),'Análises organizadas pela semana de referência.')}<form id="portal-generate-team" class="report-controls"><label for="week-date">Uma data da semana desejada<input type="date" id="week-date" name="date" required value="${today()}"></label><button class="primary">Gerar análise semanal</button></form>${reports.length?`<div class="report-list">${reports.map(r=>`<button class="report-list-item" data-portal="open-team-report" data-id="${r.id}"><span><strong>${e(r.data)}</strong><small>${r.inicio?'Relatório semanal':'Relatório legado'}</small></span>${ui.icon('eye')}</button>`).join('')}</div>`:'<div class="empty-panel"><h2>Nenhuma análise nesta equipe.</h2><p>Selecione a semana e gere a análise quando houver pelo menos cinco participantes com avaliações datadas.</p></div>'}`;
}
async function detail({request,ui}) {
  const e=ui.escape;
  const base=personal?`/me/evaluations/${selected}`:`/rh/reports/${selected}`;
  const {report}=await request(base);const values=personal?report.dados:report.grupo;const analysis=report.analise;const entries=Object.entries(values.pilares||{});
  return `<div class="report-detail"><button class="text-button report-back" data-portal="back-reports">Voltar ao histórico</button><div class="section-heading"><div><span class="eyebrow">${personal?'Somente seus dados':'Visão coletiva da equipe'}</span><h1>${personal?'Meu relatório':e(values.nome)}</h1><p>${e(personal?values.periodo:report.inicio)}</p>${personal?`<p class="report-public-id">Seu ID: <code class="public-id">${e(values.identificador)}</code></p>`:''}</div><div class="report-title-actions">${personal?'<button class="primary" data-portal="generate-own">Gerar análise</button>':''}<button class="secondary" data-portal="download-pdf">${ui.icon('download')} Baixar PDF</button><button class="text-button" data-portal="download-html">Versão HTML</button></div></div><div class="portal-warning">Indicadores exploratórios, sem diagnóstico clínico. ${personal?'O BAT-12 não é recomendado para uso ou diagnóstico individual.':'As notas de corte do BAT foram estabelecidas com populações diferentes do Brasil.'}</div><div class="metric-grid"><section class="metric"><span>Score geral do BAT</span><strong>${score(values.score_geral)}${personal&&typeof values.margem_erro==='number'?` <small>± ${score(values.margem_erro)}</small>`:''}<small> / 5</small></strong>${!personal?`<p>Margem de erro: ${score(values.margem_erro)}</p>`:`<p>Margem de erro (SEM, n=1): ${score(values.margem_erro)} · ${values.itens_faltantes} itens sem resposta</p>`}</section><section class="metric"><span>${personal?'Equipe registrada na coleta':'Participantes na semana'}</span><h2>${personal?e(values.equipe||'Não informada'):values.participantes}</h2><p>${personal?'Este relatório não contém resultados de outras pessoas.':'Resultados agregados, sem identificação dos participantes.'}</p></section></div>${!personal?`<section class="panel"><h2>Participantes deste ciclo</h2><p>Identificados apenas por IDs. Os resultados apresentados são coletivos.</p>${values.ids_participantes?.length?`<ul class="participant-ids">${values.ids_participantes.map(identifier=>`<li><code class="public-id">${e(identifier)}</code></li>`).join('')}</ul>`:'<p>Os IDs não foram registrados neste relatório anterior.</p>'}</section>`:''}<div class="analytics-grid"><section class="panel"><h2>Evolução temporal</h2>${report.grafico_b64?`<img class="report-chart" src="data:image/png;base64,${report.grafico_b64}" alt="Gráfico de evolução gerado pela API do projeto">`:`<p>${values.historico.filter(h=>h.score_geral!==null).length<2?'Histórico insuficiente: são necessárias duas medições com score.':'Nenhum gráfico salvo nesta análise.'}</p>`}</section><section class="panel dimensions"><h2>Scores por pilar</h2>${entries.length?entries.map(([name,p])=>`<div class="dimension"><div><span>${e(name)}</span><strong>${score(p.score)}${personal&&typeof p.margem_erro==='number'?` <small>± ${score(p.margem_erro)}</small>`:''}<small> / 5</small></strong></div><div class="progress"><span style="transform:scaleX(${Number.isFinite(p.score)?Math.max(0,Math.min(1,p.score/5)):0})"></span></div><p>Margem de erro${personal?' (SEM, n=1)':''}: ${score(p.margem_erro)}</p></div>`).join(''):'<p>Não há scores por pilar registrados.</p>'}</section></div><section class="panel"><h2>Análise do Agente 2</h2>${analysis?`<p class="report-copy">${e(analysis.analise_scores_e_historico||'Não disponível')}</p>${analysis.pontos_de_atencao?.length?`<h3>Pontos de atenção</h3><ul>${analysis.pontos_de_atencao.map(p=>`<li>${e(p)}</li>`).join('')}</ul>`:''}${analysis.recomendacoes?.length?`<h3>Recomendações (Playbook de Intervenções)</h3><ul>${analysis.recomendacoes.map(r=>`<li>${e(r)}</li>`).join('')}</ul>`:''}${analysis.diretrizes_nr01?`<h3>Diretrizes da NR-01</h3><p class="report-copy">${e(analysis.diretrizes_nr01)}</p>`:''}<h3>Conclusão</h3><p class="report-copy">${e(analysis.conclusao_individual||analysis.conclusao_grupo||'Não disponível')}</p>`:'<p>A análise ainda não foi gerada. Os dados acima são exclusivamente os registros salvos pelo Agente 1.</p>'}</section><section class="panel"><h2>Referências consultadas</h2>${report.fontes.length?`<ul>${report.fontes.map(f=>`<li>${e(f)}</li>`).join('')}</ul>`:'<p>Nenhuma referência recuperada nesta execução.</p>'}</section>${personal&&values.respostas.length?`<section class="panel"><h2>Itens registrados</h2><div class="table-scroll"><table><thead><tr><th>Item BAT</th><th>Sua resposta</th><th>Nota</th><th>Justificativa do Agente 1</th></tr></thead><tbody>${values.respostas.map(r=>`<tr><td>${e(r.pergunta)}</td><td>${e(r.resposta||'Não registrada')}</td><td>${score(r.nota)}</td><td>${e(r.justificativa||'Não registrada')}</td></tr>`).join('')}</tbody></table></div></section>`:''}${!personal?explainability(values.explicabilidade,e):''}</div>`;
}
// Explicabilidade do Agente 1: pergunta feita, resposta, nota e justificativa de cada participante (só pelo ID).
function explainability(list,e) {
  if(!list?.length)return '<section class="panel"><h2>Explicabilidade (Agente 1)</h2><p>Este relatório não tem registros de explicabilidade.</p></section>';
  return `<section class="panel"><h2>Explicabilidade (Agente 1)</h2><p>Perguntas feitas pelo Agente 1, respostas registradas, notas atribuídas e justificativas, por participante.</p>${list.map(p=>`<details class="explain-participant"><summary><code class="public-id">${e(p.id)}</code> · ${p.interacoes.length} itens</summary>${p.interacoes.length?p.interacoes.map(i=>`<div class="explain-item"><p><strong>${e(i.pilar)}</strong> · ${e(i.item)}</p><p><strong>Pergunta (Agente 1):</strong> ${e(i.pergunta||'Não registrada')}</p><p><strong>Resposta:</strong> ${e(i.resposta||'Não registrada')}</p><p><strong>Nota:</strong> ${score(i.nota)} / 5 · <strong>Justificativa:</strong> ${e(i.justificativa||'Não registrada')}</p></div>`).join(''):'<p>Nenhum item registrado.</p>'}</details>`).join('')}</section>`;
}
export async function handleClick(action,button,context) {
  if(action==='open-team'){team={id:Number(button.dataset.id),name:button.dataset.name};selected=null;await context.render({focus:true});}
  if(action==='open-own'||action==='open-team-report'){selected=Number(button.dataset.id);await context.render({focus:true});}
  if(action==='back-teams'){team=null;selected=null;await context.render({focus:true});}
  if(action==='back-reports'){selected=null;await context.render({focus:true});}
  if(action==='generate-own'){const targetId=Number(button.dataset.id)||selected;if(!targetId)return;button.disabled=true;context.showNotice('Gerando análise. Aguarde a consulta ao agente…','pending');await context.request(`/me/evaluations/${targetId}/generate`,{method:'POST',body:{}});await context.render();context.showNotice('Análise gerada.','success');}
  if(action==='download-pdf'||action==='download-html'){
    const targetId=Number(button.dataset.id)||selected;if(!targetId)return;
    button.disabled=true;const format=action==='download-pdf'?'pdf':'html';const path=personal?`/me/evaluations/${targetId}`:`/rh/reports/${targetId}`;
    const response=await fetch('/api'+path+'/'+format,{credentials:'same-origin'});if(!response.ok){const error=await response.json();throw Error(error.error);}const url=URL.createObjectURL(await response.blob());const link=document.createElement('a');link.href=url;link.download=`relatorio-niksen.${format}`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
}
export async function handleSubmit(form, values, context) {
  if (form.id !== 'portal-generate-team') return;
  const currentTeam = team;
  form.setAttribute('aria-busy', 'true');
  form.querySelector('button').textContent = 'Gerando análise…';
  context.showNotice('Gerando relatório semanal. Aguarde a consulta ao agente…', 'pending');
  const result = await context.request(`/rh/teams/${currentTeam.id}/reports`, {method:'POST', body:{date:values.date}});
  if (!context.isView('rh') || team !== currentTeam) return;
  selected = result.id;
  await context.render({focus:true});
  context.showNotice('Relatório semanal gerado.', 'success');
}
