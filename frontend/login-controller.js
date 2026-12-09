import { setupStoryMotion } from './story-motion.js';
import { login, restoreSession, startPortal } from './portal.js';
import { setupPasswordRecovery } from './password-recovery.js';

export function initLogin({renderLogin,logo,icon,escape,modal}) {
  let cleanupMotion = () => {};
  const recovery=setupPasswordRecovery({modal,escape,onReset:render});
  // Remove the obsolete profile saved by the first front-only demonstration.
  try { localStorage.removeItem('niksen-profile'); } catch {}

  function render() { cleanupMotion(); renderLogin(); cleanupMotion=setupStoryMotion(); }
  async function enter(authenticated) {
    cleanupMotion();
    await startPortal(authenticated,{logo,icon,escape,onExit:render});
  }
  function info(title,message) {
    modal.innerHTML=`<button class="close icon-button" data-action="close" aria-label="Fechar janela">×</button><h2 id="modal-title">${title}</h2><p>${message}</p><button class="primary" data-action="close">Entendi</button>`;
    modal.showModal();
  }
  document.addEventListener('click',event=>{
    const button=event.target.closest('[data-action]');if(!button)return;
    switch(button.dataset.action) {
      case 'password': {
        const field=document.querySelector('#password');if(!field)return;
        field.type=field.type==='password'?'text':'password';
        button.setAttribute('aria-label',field.type==='password'?'Mostrar senha':'Ocultar senha');
        button.setAttribute('aria-pressed',field.type==='text');break;
      }
      case 'close':modal.close();break;
      case 'privacy':info('Sua privacidade importa.','Após o login, cada pessoa é representada por um ID aleatório. E-mails são usados apenas no cadastro e no acesso. O RH consulta resultados coletivos e uma lista de IDs, sem notas individuais.');break;
      case 'about':info('Niksen. Um tempo para cuidar.','A Niksen reúne escuta sobre o trabalho e indicadores coletivos para apoiar a compreensão do bem-estar das equipes. O acesso aos dados segue o perfil atribuído pela administração.');break;
      case 'help':info('Você pode buscar apoio.','Procure uma pessoa de confiança ou um profissional de saúde. Em uma emergência, procure o serviço de emergência da sua região. A Niksen não oferece atendimento de emergência.');break;
      case 'forgot':recovery.open();break;
    }
  });
  document.addEventListener('submit',async event=>{
    if(event.target.id!=='auth-form')return;
    event.preventDefault();
    const form = event.target;
    if (form.getAttribute('aria-busy') === 'true') return;
    const data = new FormData(form);
    const button = form.querySelector('button[type=submit]');
    const label = button.textContent;
    form.setAttribute('aria-busy', 'true');
    form.querySelector('#login-error').hidden = true;
    button.disabled = true;
    button.textContent = 'Entrando…';
    try { await enter(await login(String(data.get('email')),String(data.get('password')))); }
    catch(error) { const message=document.querySelector('#login-error');if(message){message.hidden=false;message.textContent=error.message;} }
    finally {
      form.removeAttribute('aria-busy');
      if (button.isConnected) {
        button.disabled = false;
        button.textContent = label;
      }
    }
  });
  render();
  if(recovery.hasToken){recovery.showReset();return;}
  restoreSession().then(authenticated=>{if(authenticated)return enter(authenticated);}).catch(()=>render());
}
