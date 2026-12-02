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
const footer = () => `<footer><p>${icon('leaf')} Um espaço de escuta. Um passo de cada vez.</p><div><button data-action="privacy">Privacidade</button><span>·</span><button data-action="about">Sobre a Niksen</button><span>·</span><button data-action="help">Buscar apoio</button></div></footer>`;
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
initLogin({renderLogin:renderAuth,logo,icon,escape,modal});
