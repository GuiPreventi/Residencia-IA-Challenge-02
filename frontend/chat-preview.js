import { consentTerm } from './chat-consent.js';

let pendingPoll;
let startingOwner;
let landingOwner;
let lastMountedChat;

export function stopChatPolling(){clearTimeout(pendingPoll);}
export function mountChat(context) {
  stopChatPolling();
  const panel = document.querySelector('.chat-preview');
  if (!panel) return;

  if (panel.dataset.id) {
    const { id, state, turn } = panel.dataset;
    const messages = [...panel.querySelectorAll('#messages > .message')];
    const previous = lastMountedChat?.id === id ? lastMountedChat : null;
    // The first response and new replies get an entrance. Revisiting a chat
    // or polling an unchanged conversation leaves the existing history still.
    const revealed = previous?.count ?? (Number(turn) === 1 ? 0 : messages.length);
    messages.slice(revealed).filter(message => message.classList.contains('assistant'))
      .slice(-2).forEach((message, index) => {
        message.classList.add('is-arriving');
        if (index > 0) message.classList.add('is-following');
      });
    if (state === 'completed' && previous && previous.state !== state) {
      panel.querySelector('.conversation-complete')?.classList.add('is-arriving');
    }
    lastMountedChat = { id, state, count: messages.length };
  }

  if (panel.dataset.busy === 'true') {
    pendingPoll = setTimeout(() => { if (context.isView('chat')) void context.render(); }, 2000);
  }
}
function showError(context,error){
  if(!context.isView('chat'))return;
  const label=document.querySelector('#chat-error');if(label){label.hidden=false;label.textContent=error.message;}
}
function busy(form){form?.setAttribute('aria-busy','true');for(const field of form?.querySelectorAll('button,textarea,input')||[])field.disabled=true;}
function idle(form){form?.removeAttribute('aria-busy');for(const field of form?.querySelectorAll('button,textarea,input')||[])field.disabled=false;}
function symbol(){
  return '<span class="niksen-symbol" role="img" aria-label="Símbolo da Niksen"><img src="assets/symbol.png" alt="" width="683" height="930" draggable="false"></span>';
}
function waitDots() {
  return '<span class="chat-wait-dots" aria-hidden="true"><i></i><i></i><i></i></span>';
}
function landing({ ui }) {
  return `<section class="chat-entry" aria-labelledby="chat-preview-title">
    <div class="chat-entry-layout">
      <div class="chat-entry-copy">
        <h1 id="chat-preview-title">Como você tem se sentido no trabalho?</h1>
        <p class="chat-entry-description">Converse com a Niksen sobre sua rotina. Você pode encerrar a conversa quando quiser.</p>
        <button type="button" class="primary chat-start-button" data-portal="chat-start" aria-haspopup="dialog" aria-describedby="chat-entry-next">${ui.icon('chat')} Iniciar conversa</button>
        <p class="chat-entry-next" id="chat-entry-next">O termo de consentimento vem primeiro.</p>
        <p id="chat-error" class="portal-error" role="alert" hidden></p>
      </div>
      <div class="chat-entry-art" aria-hidden="true">
        <div class="entry-emblem">${symbol()}</div>
      </div>
    </div>
  </section>`;
}
function preparing(poll=false){
  return `<section class="chat-starting ${poll?'chat-preview':''}" data-busy="${poll}" aria-labelledby="chat-preview-title">
    <div class="chat-starting-mark" aria-hidden="true">${symbol()}</div>
    <div class="chat-starting-copy"><h1 id="chat-preview-title" tabindex="-1">Vamos começar com calma.</h1><p class="chat-wait-status" role="status">${waitDots()} A Niksen está preparando a primeira mensagem</p></div>
  </section>`;
}
function syncConsent(form){
  form.querySelector('[type=submit]').disabled=form.getAttribute('aria-busy')==='true'||![...form.querySelectorAll('input[required]')].every(input=>input.checked);
}
function consent(context){
  if(document.querySelector('#modal').open)return;
  context.dialog('Termo de consentimento',`<p class="consent-intro">Antes de conversar, conheça como sua participação e seus dados serão tratados.</p>
    <div class="consent-document" role="region" aria-label="Texto completo do termo de consentimento" tabindex="0">${consentTerm}</div>
    <form id="portal-chat-consent">
      <label class="consent-check"><input name="read" type="checkbox" required><span>Confirmo que li todo o termo de consentimento.</span></label>
      <label class="consent-check"><input name="consent" type="checkbox" required><span>Aceito o termo e concordo em participar voluntariamente desta conversa e registrar os resultados descritos.</span></label>
      <p role="alert" class="portal-error" hidden></p>
      <div class="consent-actions"><button type="button" class="text-button" data-portal="chat-consent-close">Agora não</button><button type="submit" class="primary" disabled>Aceitar e iniciar</button></div>
    </form>`);
  const modal=document.querySelector('#modal'),form=modal.querySelector('form');
  modal.classList.add('chat-consent');
  modal.querySelector('.close').dataset.portal='chat-consent-close';
  const cancel=event=>{event.preventDefault();if(form.getAttribute('aria-busy')!=='true')void closeConsent(context);};
  const change=()=>syncConsent(form);
  modal.addEventListener('cancel',cancel);
  form.addEventListener('change',change);
  modal.addEventListener('close',()=>{
    modal.removeEventListener('cancel',cancel);form.removeEventListener('change',change);
  },{once:true});
  // The complete document gets the initial focus; the native dialog traps Tab.
  modal.querySelector('.consent-document').focus({preventScroll:true});
}
async function closeConsent(context){
  const modal=document.querySelector('#modal');
  if(!modal.open||modal.dataset.closing)return;
  modal.dataset.closing='true';
  const style=getComputedStyle(modal);
  const duration = parseFloat(style.getPropertyValue('--motion-exit'));
  if (duration > 0) {
    const animation = modal.animate(
      [{opacity:style.opacity, transform:style.transform}, {opacity:0, transform:'scale(.96)'}],
      {duration, easing:style.getPropertyValue('--ease-out').trim()}
    );
    await animation.finished.catch(() => {});
    animation.cancel();
  }
  // Clear state synchronously. The native close event is queued, and a
  // new consent form may already be open by the time it runs.
  modal.classList.remove('chat-consent');
  delete modal.dataset.closing;
  context.closeDialog();
  if(context.isView('chat')&&modal.querySelector('form')?.getAttribute('aria-busy')!=='true')document.querySelector('[data-portal=chat-start]')?.focus({preventScroll:true});
}

function conversationMessages(messages, ui) {
  return messages.map(message => {
    const assistant = message.role === 'assistant';
    return `<article class="message ${assistant ? 'assistant' : 'user'}">
      ${assistant ? '<span class="assistant-label">Niksen</span>' : ''}
      <p>${ui.escape(message.text)}</p>
    </article>`;
  }).join('');
}

function conversationEnd(conversation, ui) {
  const { state, answered, evaluationId } = conversation;
  const completed = state === 'completed';
  const incomplete = state === 'incomplete';
  const title = completed ? 'Sua avaliação foi concluída.' : incomplete ? 'Ainda há itens sem resposta.' : state === 'expired' ? 'Esta conversa expirou.' : 'Esta conversa foi encerrada.';
  const description = completed ? 'Os resultados já estão disponíveis no Acompanhamento.' : incomplete ? `${answered ?? 'Alguns'} de 12 perguntas respondidas. As que ficaram sem resposta não entram na análise. Clique em "Responder itens pendentes" para a Niksen perguntar só o que falta.` : 'Inicie uma nova conversa quando quiser.';
  return `<div class="conversation-complete">
    ${completed ? `<span class="chat-complete-mark" aria-hidden="true">${ui.icon('check')}</span>` : ''}
    <div class="conversation-end-copy"><strong>${title}</strong><p>${description}</p></div>
    ${incomplete ? '<button type="button" class="secondary" data-portal="chat-resume">Responder itens pendentes</button>' : ''}
    ${evaluationId ? '<button type="button" class="text-button" data-portal="nav" data-view="mine">Ver Acompanhamento</button>' : ''}
  </div>`;
}

// Barra de progresso: quantos dos 12 itens do BAT-12 já foram respondidos nesta conversa.
function progress(answered) {
  const total = 12, done = Math.max(0, Math.min(total, Number(answered) || 0));
  return `<div class="chat-progress" role="progressbar" aria-label="Itens respondidos" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}">
    <span class="chat-progress-label">${done} de ${total} perguntas respondidas</span>
    <div class="progress"><span style="transform:scaleX(${done / total})"></span></div>
  </div>`;
}

function composer(waiting, ui, answered) {
  return `<div class="composer-area">
    ${progress(answered)}
    <p id="chat-wait" class="chat-wait-status" role="status" ${waiting ? '' : 'hidden'}>${waitDots()} A Niksen está preparando a próxima mensagem</p>
    <form id="portal-chat" class="composer" aria-describedby="chat-note" ${waiting ? 'aria-busy="true"' : ''}>
      <label class="sr-only" for="chat-preview-message">Sua mensagem</label>
      <div class="composer-row">
        <textarea id="chat-preview-message" name="message" rows="1" maxlength="800" required placeholder="Escreva sua resposta…" ${waiting ? 'disabled' : ''}></textarea>
        <button class="send" type="submit" aria-label="Enviar mensagem" ${waiting ? 'disabled' : ''}>${ui.icon('send')}</button>
      </div>
      <div class="composer-bottom"><span class="composer-hint">Enter para enviar · Shift+Enter para nova linha</span><button type="button" class="text-button chat-skip" data-portal="chat-cancel" ${waiting ? 'disabled' : ''}>Encerrar conversa</button></div>
    </form>
  </div>`;
}

export async function renderChatPreview(context){
  const {ui,request}=context,owner=context.session.publicId;
  if(startingOwner===owner)return preparing();
  const {conversation:c}=await request('/me/chat');
  const active=c?.state==='active',messages=c?.messages||[],waiting=!!c?.busy;
  const closed=c&&!active;
  const doneCount=Math.max(0,Math.min(12,Number(c?.answered)||0));
  const resumeBanner=active&&c?.resumed?`<p class="chat-resume-banner" role="status">Conversa anterior retomada — você está em ${doneCount} de 12 perguntas respondidas. Continue de onde parou ou clique em “Encerrar conversa” para recomeçar.</p>`:'';
  if(!c||(!active&&c.state!=='incomplete'&&(landingOwner===owner||!messages.length)))return landing(context);
  if(active&&!messages.length)return preparing(true);
  return `<section class="chat-preview" data-id="${c.id}" data-turn="${c.turn}" data-state="${c.state}" data-busy="${waiting}" aria-labelledby="chat-preview-title">
    <div class="chat-heading"><div class="chat-actions">${active?'<button type="button" class="text-button" data-portal="chat-cancel">Encerrar conversa</button>':''}<button type="button" class="text-button" data-portal="chat-reset">${ui.icon('plus')} Nova conversa</button></div></div>
    <div class="chat-center"><h1 id="chat-preview-title" class="sr-only">Conversa com a Niksen</h1>${resumeBanner}<section class="conversation" aria-label="Sua conversa"><div id="messages" role="log" aria-live="polite">${conversationMessages(messages, ui)}</div></section>
    <p id="chat-error" role="alert" class="portal-error" hidden></p>
    ${closed ? conversationEnd(c, ui) : composer(waiting, ui, c.answered)}
    <p id="chat-note" class="chat-disclaimer">A Niksen não faz diagnósticos e não substitui acompanhamento profissional. Você pode encerrar a conversa quando quiser.</p></div>
  </section>`;
}

export async function handleChatPreviewClick(action,button,context){
  const panel=document.querySelector('.chat-preview');
  if(action==='chat-start'){if(startingOwner!==context.session.publicId)consent(context);return;}
  if(action==='chat-consent-close'){
    if(document.querySelector('#portal-chat-consent')?.getAttribute('aria-busy')!=='true')await closeConsent(context);
    return;
  }
  if(action==='chat-reset'||action==='chat-cancel'){
    if(panel?.dataset.state==='active'||panel?.dataset.state==='incomplete'){
      context.dialog('Encerrar esta conversa?',`<p>As respostas desta conversa em andamento serão descartadas. Você poderá começar novamente depois.</p><button type="button" class="primary" data-portal="chat-confirm-cancel">Encerrar conversa</button>`);
    }else if(action==='chat-reset'){landingOwner=context.session.publicId;await context.render();document.querySelector('[data-portal=chat-start]')?.focus({preventScroll:true});}
    return;
  }
  if(action==='chat-confirm-cancel'){
    button.disabled=true;
    try{
      await context.request(`/me/chat/${panel.dataset.id}/cancel`,{method:'POST',body:{}});
      context.closeDialog();
      landingOwner=context.session.publicId;
      if(context.isView('chat')){await context.render();document.querySelector('[data-portal=chat-start]')?.focus({preventScroll:true});}
    }catch(error){
      showError(context,error);
    }finally{
      button.disabled=false;
    }
    return;
  }
  if(action==='chat-resume'){
    const label = button.textContent;
    button.disabled=true;
    button.textContent = 'Retomando…';
    try {
      await context.request(`/me/chat/${panel.dataset.id}/resume`,{method:'POST',body:{}});
      if (context.isView('chat')) {
        await context.render();
        document.querySelector('#chat-preview-message')?.focus({preventScroll:true});
      }
    } catch(error) {
      showError(context,error);
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
  }
}

export async function handleChatSubmit(form,values,context){
  if(!['portal-chat','portal-chat-consent'].includes(form.id))return;
  const accepting=form.id==='portal-chat-consent',owner=context.session.publicId;
  if (accepting && form.closest('dialog')?.dataset.closing) return;
  if(accepting&&(values.read!=='on'||values.consent!=='on')){
    const label=form.querySelector('[role=alert]');label.hidden=false;label.textContent='Confirme a leitura e a aceitação do termo para iniciar.';return;
  }
  const panel=document.querySelector('.chat-preview');
  if(!accepting&&panel?.dataset.state!=='active')return;
  if(accepting&&startingOwner===owner)return;
  busy(form);const waiting=document.querySelector('#chat-wait');if(waiting)waiting.hidden=false;
  try{
    if(accepting){
      startingOwner=owner;landingOwner=undefined;
      await closeConsent(context);
      if(context.isView('chat')){
        document.querySelector('#portal-content').innerHTML=preparing();
        document.querySelector('#chat-preview-title')?.focus({preventScroll:true});
      }
      // Only the agent starts the conversation. No user message is manufactured here.
      await context.request('/me/chat/start',{method:'POST',body:{consent:true}});
      if(startingOwner===owner)startingOwner=undefined;
    }else await context.request(`/me/chat/${panel.dataset.id}/messages`,{method:'POST',body:{message:values.message,turn:Number(panel.dataset.turn)}});
    if(context.isView('chat')){await context.render();document.querySelector('#chat-preview-message')?.focus({preventScroll:true});document.querySelector('.composer-area,.conversation-complete')?.scrollIntoView({block:'nearest'});}
  }catch(error){
    if(accepting){
      if(startingOwner===owner)startingOwner=undefined;
      landingOwner=owner;
      if(context.isView('chat')){await context.render();showError(context,error);document.querySelector('[data-portal=chat-start]')?.focus({preventScroll:true});}
    }else {showError(context,error);if([503,504].includes(error.status))context.showNotice('A conversa foi encerrada por uma falha no serviço de IA. Abra uma nova conversa para tentar novamente.','error');}
  }finally{idle(form);if(accepting)syncConsent(form);if(waiting?.isConnected)waiting.hidden=true;}
}

document.addEventListener('keydown', event => {
  if (event.target?.id !== 'chat-preview-message') return;
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    const form = event.target.form;
    if (form && !event.target.disabled && event.target.value.trim()) {
      form.requestSubmit();
    }
  }
});

document.addEventListener('input', event => {
  if (event.target?.id !== 'chat-preview-message') return;
  const el = event.target;
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 120) + 'px';
});
