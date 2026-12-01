import { setupStoryMotion } from './story-motion.js';
import { treeArtwork } from './tree-art.js';
import { login, restoreSession, startPortal, setReportViews } from './portal.js';
import * as reportViews from './reports-ui.js';

setReportViews(reportViews);

let cleanupStoryMotion = () => {};
const app = document.querySelector('#app');
const modal = document.querySelector('#modal');
const paths = {
  leaf: '<path d="M19 4C10 2 3 6 5 13c2 6 12 7 14-9Z"/><path d="M5 20c1-6 5-10 10-12"/>',
  chat: '<path d="M20 11a8 8 0 0 1-8 8H4l-1 2V11a8.5 8.5 0 0 1 17 0Z"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
  shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6Z"/><path d="m8 12 3 3 5-6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"/>',
  wind: '<path d="M3 8h12a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h6a3 3 0 1 1-3 3"/>',
  cup: '<path d="M5 8h12v9a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4ZM17 9h2a3 3 0 0 1 0 6h-2M8 2v3m5-3v3"/>',
  send: '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  exit: '<path d="M9 4H4v16h5m6-13 5 5-5 5m-7-5h12"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
};
const icon = (name, cls = '') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.leaf}</svg>`;
const logo = '<span class="logo"><img src="assets/niksen.png" alt="Niksen"></span>';
const escape = (s) => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function readProfile() { try { return JSON.parse(localStorage.getItem('niksen-profile')) || {}; } catch { return {}; } }
let profile = { name: 'Camila Santana', email: 'camila@exemplo.com', role: 'Gestão de pessoas', ...readProfile() };
let logged = false;
let page = 'login';
let consent = false;
let team = 'Produto e design';
let messages = [];
let turns = 0;
let busy = false;
let generation = 0;
let noticeTimer;
const demoTeams = [{name:'Produto e design', count:12, total:15, score:'2,41'}, {name:'Engenharia',count:8,total:10,score:'2,63'}, {name:'Operações',count:3,total:8,score:null}];
const footer = () => `<footer><p>${icon('leaf')} Um espaço de escuta. Um passo de cada vez.</p><div><button data-action="privacy">Privacidade</button><span>·</span><button data-action="about">Sobre a Niksen</button><span>·</span><button data-action="help">Buscar apoio</button></div></footer>`;
function notify(text) { const el = document.querySelector('#notice'); el.textContent = text; el.classList.add('visible'); clearTimeout(noticeTimer); noticeTimer = setTimeout(() => el.classList.remove('visible'), 3800); }
function openModal(title, body) { modal.innerHTML = `<button class="close icon-button" data-action="close" aria-label="Fechar janela">×</button><h2 id="modal-title">${title}</h2>${body}`; modal.showModal(); }
function info(title, text) { openModal(title, `<p>${text}</p><button class="primary" data-action="close">Entendi</button>`); }
function resetChat() { generation++; messages = []; turns = 0; busy = false; consent = false; }
function navigate(next) { page = next; render(); document.querySelector('#main')?.focus({preventScroll:true}); window.scrollTo(0,0); }
function storyPresentation() {
  return `<div id="sobre-nos" class="story-intro">
    <span class="story-kicker">${icon('leaf')} Bem-estar no trabalho</span>
    <h1>O bem-estar começa<br>quando alguém escuta.</h1>
    <p>A Niksen combina escuta anônima e inteligência artificial para ajudar a compreender sinais de esgotamento nas equipes.</p>
    <p class="story-intro-detail">Um espaço para quem precisa falar. Uma visão mais humana para quem precisa cuidar.</p>
    <a class="story-scroll-cue" href="#como-funciona"><span class="scroll-track"><span></span></span> Conheça o nosso jeito de escutar</a>
    <div class="story-seed" aria-hidden="true">${icon('leaf')}<span>Uma escuta pode ser o começo.</span></div>
  </div>
  <div id="como-funciona" class="story-journey">
    <div class="journey-visual" aria-hidden="true">
      ${treeArtwork()}
      <span class="growth-caption">Cuidado que ganha raízes.</span>
    </div>
    <section class="journey-step"><span class="journey-symbol">${icon('chat')}</span><h2>Primeiro, espaço<br>para falar.</h2><p>Uma conversa acolhedora sobre a rotina de trabalho, inspirada no BAT-12. No seu tempo e com participação voluntária.</p></section>
    <section class="journey-step"><span class="journey-symbol">${icon('user')}</span><h2>No seu tempo.<br>Por sua escolha.</h2><p>Participar é uma decisão sua. A conversa começa com o seu consentimento, e você pode interromper quando quiser.</p><span class="journey-detail">Uma escuta voluntária, respeitando seus limites.</span></section>
    <section class="journey-step"><span class="journey-symbol">${icon('shield')}</span><h2>A sua voz.<br>A sua privacidade.</h2><p>A proposta é ouvir sem expor. Gestores e RH acessam indicadores coletivos, sem conversas ou resultados individuais.</p><span class="journey-detail">Resultados para grupos com pelo menos 5 participantes.</span></section>
    <section class="journey-step"><span class="journey-symbol">${icon('leaf')}</span><h2>Um olhar para<br>a equipe inteira.</h2><p>A escuta se transforma em uma visão do bem-estar no trabalho, ajudando a liderança a perceber o que merece atenção.</p><span class="journey-detail">Apoio à compreensão. Sem diagnóstico clínico.</span></section>
  </div>
  <div class="story-closing"><span class="closing-line"></span><h2>Ouvir é o primeiro<br>passo para cuidar.</h2><p>É sobre pessoas. E sobre tornar o trabalho<br>um lugar melhor para elas.</p></div>`;
}

function renderAuth() {
  app.innerHTML = `<div class="auth-page"><section class="auth-story" tabindex="0" aria-label="Apresentação da Niksen"><div class="story-header">${logo}<a class="story-about-link" href="#sobre-nos">Sobre nós</a></div>${storyPresentation()}<div class="story-footer"><div class="story-bottom">Uma conversa, sem pressa.<span>Feito para cuidar de pessoas.</span></div>${footer()}</div></section><section class="auth-content"><div class="auth-top"><span>Seu espaço de cuidado</span><button class="text-button" data-action="about">Conheça a Niksen ${icon('leaf')}</button></div><main id="main" class="auth-form-wrap" tabindex="-1"><div class="welcome-mark">${icon('leaf')}</div><h2>Que bom ter você aqui.</h2><p>Entre para acompanhar e cuidar da sua equipe.</p><form id="auth-form"><label for="email">E-mail de trabalho</label><input id="email" name="email" type="email" autocomplete="email" placeholder="voce@empresa.com.br" required maxlength="120"><div class="label-row"><label for="password">Senha</label><button type="button" class="text-button" data-action="forgot">Esqueci minha senha</button></div><div class="password-field"><input id="password" name="password" type="password" autocomplete="current-password" placeholder="Digite sua senha" minlength="1" required><button type="button" class="icon-button" data-action="password" aria-label="Mostrar senha" aria-pressed="false">${icon('eye')}</button></div><p class="demo-note">Use o acesso fornecido pelo administrador da sua empresa.</p><p id="login-error" role="alert" class="portal-error" hidden></p><button class="primary full" type="submit">Entrar no meu espaço</button></form></main><div class="auth-mobile-footer">${footer()}</div></section></div>`;
}
function shell(content) {
  const links = [['chat','chat','Espaço de escuta'],['dashboard','grid','Visão da equipe'],['profile','user','Meu perfil']];
  return `<div class="workspace"><aside class="sidebar"><button class="brand-button" data-action="nav-chat" aria-label="Ir ao espaço de escuta">${logo}</button><span class="workspace-label">Seu espaço Niksen</span><nav aria-label="Navegação principal">${links.filter(([p])=> logged || p==='chat').map(([p,i,t])=>`<button data-action="nav-${p}" class="nav-item ${page===p?'active':''}" ${page===p?'aria-current="page"':''}>${icon(i)}<span>${t}</span>${page===p?'<span class="nav-dot"></span>':''}</button>`).join('')}</nav><div class="sidebar-note">${icon('shield')}<strong>O cuidado é coletivo.<br>A escuta é anônima.</strong><p>Pequenos passos fazem parte de grandes mudanças.</p><button class="text-button" data-action="privacy">Entenda sua privacidade</button></div><button class="sidebar-profile" data-action="${logged?'nav-profile':'back-login'}"><span class="avatar">${logged?escape(initials()):icon('user')}</span><span><strong>${logged?escape(profile.name):'Espaço anônimo'}</strong><small>${logged?'Perfil de demonstração':'Sem identificação'}</small></span>${icon('user')}</button></aside><div class="workspace-body"><header class="topbar"><span>${page==='chat'?'Um respiro no seu dia':page==='dashboard'?'Cuidar começa por entender':page==='actions'?'Da escuta à ação':'Seu jeito de estar aqui'}</span><div><span class="demo-badge">Demonstração</span><button class="icon-button" data-action="logout" aria-label="${logged?'Sair da conta':'Voltar ao login'}">${icon('exit')}</button></div></header><main id="main" tabindex="-1" class="page-${page}">${content}</main>${footer()}</div></div>`;
}
function initials() { return profile.name.trim().split(/\s+/).map(s=>s[0]).slice(0,2).join('').toUpperCase(); }
function chatView() {
  return `<div class="chat-heading"><span class="pill">${icon('shield')} Sua conversa é anônima</span><button class="text-button" data-action="new-chat">${icon('plus')} Nova conversa</button></div><div class="chat-center">${!messages.length?`<section class="welcome"><div class="little-plant">${icon('leaf')}</div><h1>Como você chega hoje?</h1><p>Pode ser um dia difícil, uma ideia solta ou só vontade de falar.<br>Aqui, você não precisa encontrar as palavras certas.</p><h2>Pode ir devagar.</h2></section>`:`<section class="conversation" aria-label="Conversa demonstrativa"><div class="conversation-caption">Uma conversa no seu tempo <span>·</span> ${escape(team)}</div><div id="messages" role="log" aria-live="polite">${messages.map(m=>`<article class="message ${m.role}">${m.role==='assistant'?`<span class="assistant-symbol">${icon('leaf')}</span><span class="assistant-label">Niksen <small>· roteiro demonstrativo</small></span>`:''}<p>${escape(m.text)}</p></article>`).join('')}${busy?'<div class="typing" aria-label="Preparando próxima mensagem"><span></span><span></span><span></span></div>':''}</div></section>`}<div class="composer-area">${turns>=4?`<div class="conversation-complete">${icon('check')}<div><strong>Obrigada por reservar esse tempo.</strong><p>Você concluiu o roteiro de demonstração. Nenhuma avaliação foi calculada ou enviada.</p></div><button class="text-button" data-action="new-chat">Recomeçar</button></div>`:`<form id="composer" class="composer"><label class="sr-only" for="message">Sua mensagem</label><textarea id="message" rows="2" maxlength="2000" placeholder="${messages.length?'Escreva no seu tempo…':'O que está passando por aí?'}" ${busy?'disabled':''}></textarea><div class="composer-bottom"><span>${icon('chat')} Uma conversa, sem pressa</span><button class="send" type="submit" aria-label="Enviar mensagem" disabled>${icon('send')}</button></div></form>`}${!messages.length?`<section class="suggestions"><h3>Se ajudar, comece por aqui</h3><div class="suggestion-grid">${[['sun','Como foi o seu dia?','Comece por onde fizer sentido.','Quero falar sobre como foi meu dia no trabalho.'],['wind','Minha cabeça está cheia','Um pensamento de cada vez.','Minha cabeça está cheia e gostaria de organizar meus pensamentos.'],['cup','Só quero conversar','Não precisa ter um motivo.','Quero conversar sobre como tenho me sentido no trabalho.']].map(([i,t,d,p])=>`<button class="suggestion" data-prompt="${p}">${icon(i)}<strong>${t}</strong><span>${d}</span></button>`).join('')}</div></section>`:''}<p class="chat-disclaimer">A Niksen não faz diagnósticos e não substitui acompanhamento profissional.<br><span>Protótipo visual · respostas fixas, sem conexão com IA.</span></p></div></div><div class="care-note">${icon('leaf')} Você não precisa dar conta de tudo para merecer cuidado.</div>`;
}
function dashboardView() {
  const t = demoTeams.find(t=>t.name===team) || demoTeams[0];
  return `<div class="section-heading"><div><span class="eyebrow">O cuidado em perspectiva</span><h1>Como está a sua equipe?</h1><p>Transforme a escuta em um ambiente de trabalho mais saudável.</p></div><button class="secondary" data-action="export">${icon('download')} Exportar resumo</button></div><div class="dashboard-toolbar"><label for="team-filter">Equipe <select id="team-filter">${demoTeams.map(t=>`<option ${team===t.name?'selected':''}>${t.name}</option>`).join('')}</select></label><span>Ciclo de novembro de 2026 · Dados fictícios</span></div>${t.count<5?`<section class="locked-panel">${icon('lock')}<h2>A privacidade vem primeiro.</h2><p>Esta equipe tem ${t.count} respostas. Os indicadores ficam disponíveis somente a partir de 5 participantes.</p><span class="pill">Aguardando mais ${5-t.count} participações</span></section>`:`<div class="metric-grid"><section class="metric"><span>Participação da equipe</span><strong>${t.count}<small> / ${t.total}</small></strong><div class="progress"><span style="transform:scaleX(${t.count/t.total})"></span></div><p>${Math.round(t.count/t.total*100)}% da equipe participou</p></section><section class="metric"><span>Indicador coletivo</span><strong>${t.score}<small> / 5</small></strong><span class="status ${team==='Engenharia'?'attention':''}">${team==='Engenharia'?'Ponto de atenção':'Acompanhar com cuidado'}</span><p>Exemplo ilustrativo, sem valor clínico</p></section></div><div class="analytics-grid"><section class="panel"><div class="panel-heading"><div><h2>Um olhar ao longo do tempo</h2><p>Indicador coletivo nos últimos ciclos</p></div><span class="legend"><i></i> ${escape(team)}</span></div><div class="chart" role="img" aria-label="Exemplo ilustrativo de evolução: julho 3,1; agosto 2,9; setembro 2,7; outubro 2,5; novembro ${t.score}"><div class="chart-y"><span>5,0</span><span>4,0</span><span>3,0</span><span>2,0</span><span>1,0</span></div><svg viewBox="0 0 600 200" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="fill" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#a5b995" stop-opacity=".4"/><stop offset="1" stop-color="#a5b995" stop-opacity="0"/></linearGradient></defs><g stroke="#e8eae2" stroke-dasharray="3 5"><path d="M0 5H600M0 50H600M0 95H600M0 140H600M0 185H600"/></g><path d="M12 90C75 90 99 101 155 100S245 110 300 109S397 120 445 118S540 123 586 ${team==='Engenharia'?112:122}V195H12Z" fill="url(#fill)"/><path d="M12 90C75 90 99 101 155 100S245 110 300 109S397 120 445 118S540 123 586 ${team==='Engenharia'?112:122}" stroke="#6c8561" stroke-width="3" fill="none"/><g fill="#faf9f6" stroke="#6c8561" stroke-width="3"><circle cx="12" cy="90" r="4"/><circle cx="155" cy="100" r="4"/><circle cx="300" cy="109" r="4"/><circle cx="445" cy="118" r="4"/><circle cx="586" cy="${team==='Engenharia'?112:122}" r="5"/></g></svg><div class="chart-x"><span>Jul</span><span>Ago</span><span>Set</span><span>Out</span><span>Nov</span></div></div><div class="chart-caption">Um ciclo de escuta, ação e acompanhamento.</div></section><section class="panel dimensions"><h2>Dimensões da escuta</h2><p>Quatro perspectivas do bem-estar no trabalho</p>${[['Exaustão','2,8',56],['Distanciamento mental','2,2',44],['Aspectos cognitivos','2,4',48],['Aspectos emocionais','2,3',46]].map(([n,v,w])=>`<div class="dimension"><div><span>${n}</span><strong>${v}<small> / 5</small></strong></div><div class="progress"><span style="transform:scaleX(${w/100})"></span></div></div>`).join('')}</section></div><div class="privacy-banner">${icon('shield')}<div><strong>Pessoas preservadas. Cuidado compartilhado.</strong><p>Você acessa apenas exemplos de indicadores agregados. Conversas e resultados individuais não aparecem neste painel.</p></div></div>`}`;
}
function profileView() { return `<div class="section-heading"><div><span class="eyebrow">Um espaço que é seu</span><h1>Meu perfil</h1><p>Escolha como quer aparecer no espaço de gestão.</p></div></div><div class="profile-layout"><section class="panel profile-form"><div class="profile-identity"><span class="avatar large">${escape(initials())}</span><div><h2>${escape(profile.name)}</h2><p>Perfil local de demonstração</p></div></div><form id="profile-form"><label for="profile-name">Nome</label><input id="profile-name" name="name" required maxlength="70" value="${escape(profile.name)}" autocomplete="name"><label for="profile-email">E-mail</label><input id="profile-email" name="email" type="email" required maxlength="120" value="${escape(profile.email)}" autocomplete="email"><label for="profile-role">Área de atuação</label><select id="profile-role" name="role">${['Gestão de pessoas','Recursos humanos','Liderança de equipe'].map(r=>`<option ${profile.role===r?'selected':''}>${r}</option>`).join('')}</select><div class="form-actions"><button class="primary" type="submit">Salvar alterações</button><button class="text-button" type="button" data-action="logout">Sair do espaço</button></div><p class="demo-note">Somente estes dados de perfil ficam neste navegador. Não use dados pessoais reais na demonstração.</p></form></section><aside class="profile-aside"><section class="panel"><div class="welcome-mark">${icon('shield')}</div><h2>Seu perfil não acompanha a conversa.</h2><p>A área de gestão e a escuta anônima são experiências separadas. Neste protótipo, nenhuma mensagem é salva ou enviada.</p><button class="text-button" data-action="privacy">Como funciona a privacidade</button></section><button class="delete-local" data-action="delete-profile">Apagar perfil deste navegador</button></aside></div>`; }
function render() { cleanupStoryMotion(); if(page==='login') { renderAuth(); cleanupStoryMotion = setupStoryMotion(); } else { app.innerHTML = shell(page==='chat'?chatView():page==='dashboard'?dashboardView():profileView()); cleanupStoryMotion = () => {}; } }
function consentDialog(pending='') { openModal('Antes de começar, um combinado.', `<div class="modal-icon">${icon('shield')}</div><p>Este é um roteiro demonstrativo de escuta no trabalho, sem IA conectada. A participação é voluntária. Não escreva nomes ou informações que identifiquem você ou outras pessoas.</p><p>As mensagens ficam apenas na memória da página e são descartadas ao sair ou iniciar uma nova conversa. Nenhuma pontuação será calculada.</p><form id="consent-form"><label for="consent-team">Qual é a sua equipe?</label><select id="consent-team"><option>Prefiro não informar</option>${demoTeams.map(t=>`<option>${t.name}</option>`).join('')}</select><label class="consent-check"><input type="checkbox" required> <span>Li e aceito participar desta demonstração de forma voluntária.</span></label><input type="hidden" name="pending" value="${escape(pending)}"><button class="primary full" type="submit">Começar a conversa</button><button class="text-button full cancel" type="button" data-action="close">Agora não</button></form>`); }
function sendMessage(text) {
  if(busy || turns>=4 || !text.trim()) return;
  if(!consent) { consentDialog(text); return; }
  messages.push({role:'user',text:text.trim()}); busy = true; const current = generation; render();
  const replies = ['Obrigada por reservar esse momento. Neste exemplo, vamos olhar para a rotina de trabalho. O que mais tem ocupado seus pensamentos nos últimos dias?', 'Às vezes, a rotina deixa pouco espaço para recuperar o fôlego. Como tem sido sua energia ao terminar o expediente?', 'E quando você se afasta do trabalho, como tem sido encontrar espaço para descansar e se desligar das tarefas?', 'Obrigada por compartilhar este tempo. O roteiro demonstrativo termina aqui. Na solução completa, a escuta seguirá o BAT-12 e contribuirá somente para uma análise coletiva, respeitando o mínimo de cinco participantes.'];
  setTimeout(()=> { if(current!==generation) return; messages.push({role:'assistant',text:replies[turns++]}); busy=false; render(); document.querySelector('#message')?.focus({preventScroll:true}); document.querySelector('.composer-area')?.scrollIntoView({block:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'}); },650);
}
document.addEventListener('click', e=> {
  const prompt = e.target.closest('[data-prompt]'); if(prompt) { const field=document.querySelector('#message'); field.value=prompt.dataset.prompt; document.querySelector('.send').disabled=false; field.focus(); return; }
  const action=e.target.closest('[data-action]')?.dataset.action; if(!action) return;
  if(action.startsWith('nav-')) { const next=action.slice(4); if(logged||next==='chat') navigate(next); return; }
  switch(action) {
    case 'password': { const input=document.querySelector('#password'); input.type=input.type==='password'?'text':'password'; e.target.closest('button').setAttribute('aria-label',input.type==='password'?'Mostrar senha':'Ocultar senha'); e.target.closest('button').setAttribute('aria-pressed',input.type==='text'); break; }
    case 'demo': logged=true; navigate('chat'); break;
    case 'anonymous': logged=false; resetChat(); navigate('chat'); break;
    case 'back-login': navigate('login'); break;
    case 'logout': logged=false; resetChat(); navigate('login'); break;
    case 'close': modal.close(); break;
    case 'privacy': info('Sua privacidade importa.', 'O acesso é protegido por login. Cada pessoa consulta apenas suas próprias avaliações; o RH acessa relatórios coletivos e o ADM gerencia acessos e equipes. E-mails são cifrados e senhas são protegidas por hash.'); break;
    case 'about': info('Niksen. Um tempo para cuidar.', 'Inspirada na ideia de desacelerar, a Niksen propõe uma escuta mais humana sobre o trabalho. O projeto reúne conversa anônima, indicadores coletivos para gestores e RH. O acesso aos dados segue o perfil atribuído pela administração.'); break;
    case 'help': info('Você pode buscar apoio.', 'Se precisar de apoio, procure uma pessoa de confiança ou um profissional de saúde. Em uma emergência, procure o serviço de emergência da sua região. A Niksen não oferece atendimento de emergência.'); break;
    case 'forgot': info('Recuperação de acesso', 'Entre em contato com o administrador responsável pelos acessos da sua empresa. Não há cadastro público nesta plataforma.'); break;
    case 'new-chat': if(messages.length) openModal('Começar uma nova conversa?', '<p>As mensagens desta conversa serão descartadas. Você pode continuar aqui ou abrir um novo espaço de escuta.</p><div class="form-actions"><button class="secondary" data-action="close">Continuar aqui</button><button class="primary" data-action="confirm-new">Nova conversa</button></div>'); else { resetChat(); render(); document.querySelector('#message')?.focus(); } break;
    case 'confirm-new': modal.close(); resetChat(); render(); break;
    case 'delete-profile': openModal('Apagar seu perfil local?', '<p>Isso remove o nome, o e-mail e a área de atuação salvos neste navegador.</p><div class="form-actions"><button class="secondary" data-action="close">Manter perfil</button><button class="primary" data-action="confirm-delete">Apagar perfil</button></div>'); break;
    case 'confirm-delete': { try {localStorage.removeItem('niksen-profile');} catch {} profile={name:'Camila Santana',email:'camila@exemplo.com',role:'Gestão de pessoas'}; modal.close(); logged=false; resetChat(); navigate('login'); notify('Perfil local apagado.'); break; }
    case 'export': exportSummary(); break;
  }
});
document.addEventListener('submit',async e=> {
  if(!['auth-form','profile-form','composer','consent-form'].includes(e.target.id)) return;
  e.preventDefault(); const data=new FormData(e.target);
  if(e.target.id==='auth-form') {
    const button=e.target.querySelector('button[type=submit]');button.disabled=true;
    try { const authenticated=await login(String(data.get('email')),String(data.get('password'))); cleanupStoryMotion(); await startPortal(authenticated,{logo,icon,escape,onExit:()=>{logged=false;render();}}); }
    catch(error){const message=document.querySelector('#login-error');message.hidden=false;message.textContent=error.message;}
    finally{button.disabled=false;}
  }
  if(e.target.id==='profile-form') { const name=String(data.get('name')).trim(); if(!name) { document.querySelector('#profile-name').setCustomValidity('Digite seu nome.'); document.querySelector('#profile-name').reportValidity(); return; } profile={name,email:String(data.get('email')),role:String(data.get('role'))}; try {localStorage.setItem('niksen-profile',JSON.stringify(profile)); render(); notify('Perfil salvo neste navegador.');} catch { render(); notify('Perfil atualizado nesta sessão. O navegador não permitiu salvá-lo.'); } }
  if(e.target.id==='composer') sendMessage(document.querySelector('#message').value);
  if(e.target.id==='consent-form') { consent=true; team=document.querySelector('#consent-team').value; modal.close(); sendMessage(String(data.get('pending'))); }
});
document.addEventListener('input',e=> { e.target.setCustomValidity?.(''); if(e.target.id==='message') document.querySelector('.send').disabled=!e.target.value.trim()||busy; });
document.addEventListener('keydown',e=> { if(e.target.id==='message' && e.key==='Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); document.querySelector('#composer').requestSubmit(); } });
document.addEventListener('change',e=> { if(e.target.id==='team-filter') {team=e.target.value;render();document.querySelector('#team-filter').focus();} });
function exportSummary() { const t=demoTeams.find(t=>t.name===team)||demoTeams[0]; if(t.count<5) {notify('O resumo exige pelo menos cinco respostas.');return;} const summary=`NIKSEN — RESUMO DEMONSTRATIVO\n\nDados fictícios. Sem valor clínico.\nEquipe: ${t.name}\nCiclo: novembro de 2026\nParticipação: ${t.count} de ${t.total}\nIndicador coletivo ilustrativo: ${t.score} / 5\n\nNenhum resultado individual é incluído. Nenhuma avaliação real foi realizada.\n`; const url=URL.createObjectURL(new Blob([summary],{type:'text/plain;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download='niksen-resumo-demonstrativo.txt';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);notify('Resumo demonstrativo exportado.'); }
render();

restoreSession().then(authenticated=>{if(authenticated){cleanupStoryMotion();startPortal(authenticated,{logo,icon,escape,onExit:()=>{logged=false;render();}});}});
