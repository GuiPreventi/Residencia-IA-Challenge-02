import { request } from './portal.js';

export function setupPasswordRecovery({modal,escape,onReset}) {
  let token = new URLSearchParams(location.hash.slice(1)).get('redefinir-senha') || '';
  const hasToken = !!token;
  if (hasToken) history.replaceState(null,'',location.pathname+location.search);
  const show = (title,content) => {
    modal.innerHTML=`<button type="button" class="close icon-button" data-action="close" aria-label="Fechar janela">×</button><h2 id="modal-title">${title}</h2>${content}`;
    if (!modal.open) modal.showModal();
  };
  function open() {
    const email = document.querySelector('#email')?.value || '';
    show('Esqueceu sua senha?',`<p>Informe seu e-mail de acesso. Enviaremos um link para confirmar que a conta é sua e criar uma nova senha.</p><form id="recovery-request"><label for="recovery-email">E-mail de acesso</label><input id="recovery-email" name="email" type="email" required maxlength="254" autocomplete="email" value="${escape(email)}"><p class="portal-error" role="alert" hidden></p><button class="primary full" type="submit">Enviar link de confirmação</button></form>`);
  }
  function showReset() {
    show('Crie sua nova senha',`<p>Confirme uma nova senha para recuperar o acesso à sua conta.</p><form id="recovery-reset"><label for="recovery-password">Nova senha · mínimo de 12 caracteres</label><input id="recovery-password" name="password" type="password" required minlength="12" maxlength="256" autocomplete="new-password"><label for="recovery-confirmation">Confirme a nova senha</label><input id="recovery-confirmation" name="confirmation" type="password" required minlength="12" maxlength="256" autocomplete="new-password"><p class="portal-error" role="alert" hidden></p><button class="primary full" type="submit">Confirmar nova senha</button></form>`);
  }
  window.addEventListener('hashchange',() => {
    const incoming=new URLSearchParams(location.hash.slice(1)).get('redefinir-senha');
    if (!incoming) return;
    token=incoming;history.replaceState(null,'',location.pathname+location.search);showReset();
  });
  document.addEventListener('submit',async event => {
    const form = event.target;
    if (!['recovery-request','recovery-reset'].includes(form.id)) return;
    event.preventDefault(); if (form.dataset.busy) return;
    const data = Object.fromEntries(new FormData(form)), button=form.querySelector('button[type=submit]'), error=form.querySelector('[role=alert]');
    error.hidden=true;
    if (form.id==='recovery-reset' && data.password!==data.confirmation) { error.textContent='A confirmação da senha está diferente.';error.hidden=false;return; }
    form.dataset.busy='1';form.setAttribute('aria-busy','true');button.disabled=true;const label=button.textContent;button.textContent='Aguarde…';
    try {
      const reset=form.id==='recovery-reset';
      const result=await request(reset?'/password/reset':'/password/recover',{method:'POST',body:reset?{...data,token}:data});
      if (reset) {token='';onReset();}
      show(reset?'Senha alterada':'Confira seu e-mail',`<p role="status">${escape(result.message)}</p><button type="button" class="primary full" data-action="close">Voltar ao login</button>`);
    } catch(failure) { error.textContent=failure.message;error.hidden=false; }
    finally { delete form.dataset.busy;form.removeAttribute('aria-busy');button.disabled=false;button.textContent=label; }
  });
  return {open,showReset,hasToken};
}
