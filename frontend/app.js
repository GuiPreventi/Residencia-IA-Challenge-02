import { treeArtwork } from './tree-art.js';
import { setReportViews } from './portal.js';
import { initLogin } from './login-controller.js';
import * as reportViews from './reports-ui.js';

setReportViews(reportViews);

const app = document.querySelector('#app');
const modal = document.querySelector('#modal');
const paths = {
  leaf: '<path d="M19 4C10 2 3 6 5 13c2 6 12 7 14-9Z"/><path d="M5 20c1-6 5-10 10-12"/>',
  chat: '<path d="M20 11a8 8 0 0 1-8 8H4l-1 2V11a8.5 8.5 0 0 1 17 0Z"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
  trend: '<path d="M4 4v16h16M8 15l4-5 3 2 5-6"/>',
  shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6Z"/><path d="m8 12 3 3 5-6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"/>',
  wind: '<path d="M3 8h12a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h6a3 3 0 1 1-3 3"/>',
  cup: '<path d="M5 8h12v9a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4ZM17 9h2a3 3 0 0 1 0 6h-2M8 2v3m5-3v3"/>',
  send: '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  exit: '<path d="M9 4H4v16h5m6-13 5 5-5 5m-7-5h12"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="m3 3 18 18M10.5 5.2a10 10 0 0 1 1.5-.2c6 0 10 7 10 7a19 19 0 0 1-3.2 3.8M6.3 6.5A19 19 0 0 0 2 12s4 7 10 7a10 10 0 0 0 4.8-1.4M10 10a3 3 0 0 0 4 4"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
};
const icon = (name, cls = '') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.leaf}</svg>`;
const logo = '<span class="logo"><img src="assets/niksen.png" alt="Niksen"></span>';
const escape = (s) => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const footer = () => `<footer><div><button data-action="privacy">Privacidade</button><button data-action="about">Sobre a Niksen</button><button data-action="help">Buscar apoio</button></div></footer>`;
const storySteps = [
  { id: 'a-conversa', iconName: 'chat', title: 'A conversa', description: 'A Niksen faz perguntas sobre sua rotina com base no questionário BAT-12.' },
  { id: 'seu-consentimento', iconName: 'user', title: 'Seu consentimento', description: 'Você escolhe se quer participar após ler o termo e pode interromper a conversa quando quiser.' },
  { id: 'seus-resultados', iconName: 'shield', title: 'Seus resultados', description: 'Você pode consultar suas avaliações no Acompanhamento. Os resultados ajudam a entender sua rotina e não são um diagnóstico clínico.' },
  { id: 'relatorios-de-equipe', iconName: 'leaf', title: 'Relatórios de equipe', description: 'O RH consulta apenas os resultados agregados, em grupos com pelo menos cinco participantes com avaliações completas.' },
];
function storyPresentation() {
  return `<div id="sobre-nos" class="story-intro">
    <h2>Escuta e bem&#8209;estar no trabalho</h2>
    <p>Converse sobre sua rotina de trabalho em uma avaliação de 12 itens. O RH consulta indicadores coletivos para entender como a equipe está.</p>
    <a class="story-scroll-cue" href="#como-funciona">Como funciona <span class="story-arrow" aria-hidden="true">↓</span></a>
    <div class="mark-study" aria-hidden="true"><span class="niksen-symbol"><img src="assets/symbol.png" alt="" width="683" height="930"></span></div>
  </div>
  <div id="como-funciona" class="story-journey" tabindex="-1">
    <div class="journey-visual">
      <div class="journey-tree" aria-hidden="true">${treeArtwork()}</div>
      <nav class="journey-chapters" aria-label="Etapas da apresentação">
        ${storySteps.map(({ id, title }) => `<a href="#${id}" aria-label="${title}"></a>`).join('')}
      </nav>
    </div>
    ${storySteps.map(({ id, iconName, title, description }) => `
      <section class="journey-step" id="${id}" tabindex="-1" aria-labelledby="${id}-titulo">
        <span class="journey-symbol">${icon(iconName)}</span><h2 id="${id}-titulo">${title}</h2><p>${description}</p>
      </section>`).join('')}
  </div>`;
}

function renderAuth() {
  app.innerHTML = `<div class="auth-page">
    <section class="auth-content" aria-label="Acesso">
      <div class="auth-top"><span class="auth-mobile-logo">${logo}</span><a class="text-button" href="#sobre-nos">Sobre nós</a></div>
      <main id="main" class="auth-form-wrap" tabindex="-1">
        <h1>Entrar na Niksen</h1>
        <p>Use o acesso fornecido pela sua empresa para abrir seu espaço.</p>
        <form id="auth-form">
          <label for="email">E-mail de trabalho</label>
          <input id="email" name="email" type="email" autocomplete="email" placeholder="voce@empresa.com.br" required maxlength="120">
          <div class="label-row"><label for="password">Senha</label><button type="button" class="text-button" data-action="forgot">Esqueci minha senha</button></div>
          <div class="password-field"><input id="password" name="password" type="password" autocomplete="current-password" placeholder="Digite sua senha" minlength="1" required><button type="button" class="icon-button" data-action="password" aria-label="Mostrar senha" aria-pressed="false">${icon('eye','password-eye')}${icon('eyeOff','password-eye-off')}</button></div>
          <p id="login-error" role="alert" class="portal-error" hidden></p>
          <button class="primary full" type="submit">Entrar no meu espaço</button>
        </form>
      </main>
      ${footer()}
    </section>
    <section class="auth-story" aria-label="Apresentação da Niksen">
      <div class="story-header">${logo}</div>
      ${storyPresentation()}
    </section>
  </div>`;
}
initLogin({renderLogin:renderAuth,logo,icon,escape,modal});
