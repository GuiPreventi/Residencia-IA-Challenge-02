let pendingPoll;
export function stopChatPolling(){clearTimeout(pendingPoll);}
export function mountChat(context){
  stopChatPolling();
  if(document.querySelector('.chat-preview[data-busy=true]'))pendingPoll=setTimeout(()=>{if(context.isView('chat'))void context.render();},2000);
}
function showError(context,error){
  if(!context.isView('chat'))return;
  const label=document.querySelector('#chat-error');if(label){label.hidden=false;label.textContent=error.message;}
}
function busy(form){form?.setAttribute('aria-busy','true');for(const field of form?.querySelectorAll('button,textarea,input')||[])field.disabled=true;}
function idle(form){form?.removeAttribute('aria-busy');for(const field of form?.querySelectorAll('button,textarea,input')||[])field.disabled=false;}
function consent(context,message=''){
  context.dialog('Antes de começar, um combinado.',`<p>A participação é voluntária. A Niksen conversa sobre os 12 itens do BAT e não faz diagnóstico nem substitui um profissional.</p><p>O texto da conversa fica apenas em memória. Ao concluir, guardamos as frequências, notas e scores vinculados ao seu ID e à equipe cadastrada pelo administrador. Você vê seus resultados; o RH recebe apenas os resultados coletivos.</p><p>Você pode pular perguntas ou encerrar quando quiser. Itens pulados deixam a avaliação incompleta; nesse caso, você poderá retomá-los. Encerrar antes da conclusão descarta a conversa em andamento.</p><form id="portal-chat-consent"><label class="consent-check"><input name="consent" type="checkbox" required><span>Li e concordo em participar desta conversa e registrar os resultados descritos acima.</span></label><input type="hidden" name="initialMessage" value="${context.ui.escape(message)}"><p role="alert" class="portal-error" hidden></p><button type="submit" class="primary full">Concordar e iniciar</button></form>`);
}

export async function renderChatPreview(context){
  const {ui,request}=context,e=ui.escape;
  const {conversation:c}=await request('/me/chat');
  const active=c?.state==='active',messages=c?.messages||[],waiting=!!c?.busy;
  const closed=c&&!active;
  const suggestions=[['sun','Como foi o seu dia?','Comece por onde fizer sentido.','Quero falar sobre como foi meu dia no trabalho.'],['wind','Minha cabeça está cheia','Um pensamento de cada vez.','Minha cabeça está cheia e gostaria de organizar meus pensamentos.'],['cup','Só quero conversar','Não precisa ter um motivo.','Quero conversar sobre como tenho me sentido no trabalho.']];
  return `<section class="chat-preview" data-id="${c?.id||''}" data-turn="${c?.turn||0}" data-state="${c?.state||''}" data-busy="${waiting}" aria-labelledby="chat-preview-title">
    <div class="chat-heading"><span class="pill">${ui.icon('leaf')} Um espaço para você</span><div class="chat-actions">${active?'<button type="button" class="text-button" data-portal="chat-cancel">Encerrar conversa</button>':''}<button type="button" class="text-button" data-portal="chat-reset">${ui.icon('plus')} Nova conversa</button></div></div>
    <div class="chat-center">${messages.length?`<h1 id="chat-preview-title" class="sr-only">Conversa com a Niksen</h1><section class="conversation" aria-label="Sua conversa"><div class="conversation-caption">Uma conversa no seu tempo</div><div id="messages" role="log" aria-live="polite">${messages.map(m=>`<article class="message ${m.role==='user'?'user':'assistant'}">${m.role==='assistant'?`<span class="assistant-symbol">${ui.icon('leaf')}</span><span class="assistant-label">Niksen</span>`:''}<p>${e(m.text)}</p></article>`).join('')}</div></section>`:`<div class="welcome"><div class="little-plant">${ui.icon('leaf')}</div><h1 id="chat-preview-title">Como você chega hoje?</h1><p>Pode ser um dia difícil, uma ideia solta ou só vontade de falar.<br>Aqui, você não precisa encontrar as palavras certas.</p><h2>Pode ir devagar.</h2></div>`}
    <p id="chat-error" role="alert" class="portal-error" hidden></p>
    ${closed?`<div class="conversation-complete"><div><strong>${c.state==='completed'?'Sua avaliação foi concluída.':c.state==='incomplete'?'Ainda há itens sem resposta.':c.state==='expired'?'Esta conversa expirou.':'Esta conversa foi encerrada.'}</strong><p>${c.state==='completed'?'Os resultados já estão disponíveis no Acompanhamento.':c.state==='incomplete'?`${c.answered??'Alguns'} de 12 itens respondidos. Responda os itens pendentes para concluir a análise.`:'Inicie uma nova conversa quando quiser.'}</p></div>${c.state==='incomplete'?'<button type="button" class="secondary" data-portal="chat-resume">Responder itens pendentes</button>':''}${c.evaluationId?'<button type="button" class="text-button" data-portal="nav" data-view="mine">Ver Acompanhamento</button>':''}</div>`:`<div class="composer-area"><p id="chat-wait" role="status" ${waiting?'':'hidden'}>A Niksen está preparando a próxima mensagem…</p><form id="portal-chat" class="composer" aria-describedby="chat-note" ${waiting?'aria-busy="true"':''}><label class="sr-only" for="chat-preview-message">Sua mensagem</label><textarea id="chat-preview-message" name="message" rows="2" maxlength="800" required placeholder="${active?'Escreva no seu tempo…':'O que está passando por aí?'}" ${waiting?'disabled':''}></textarea><div class="composer-bottom"><span>${ui.icon('chat')} Uma conversa, sem pressa</span><button class="send" type="submit" aria-label="Enviar mensagem" ${waiting?'disabled':''}>${ui.icon('send')}</button></div></form>${!active?`<section class="suggestions"><h3>Se ajudar, comece por aqui</h3><div class="suggestion-grid">${suggestions.map(([symbol,title,description,prompt])=>`<button type="button" class="suggestion" data-portal="chat-prompt" data-prompt="${e(prompt)}">${ui.icon(symbol)}<strong>${title}</strong><span>${description}</span></button>`).join('')}</div></section>`:''}</div>`}
    <p id="chat-note" class="chat-disclaimer">A Niksen não faz diagnósticos e não substitui acompanhamento profissional. Você pode pular perguntas ou encerrar quando quiser.</p></div><div class="care-note">${ui.icon('leaf')} Você não precisa dar conta de tudo para merecer cuidado.</div>
  </section>`;
}

export async function handleChatPreviewClick(action,button,context){
  const panel=document.querySelector('.chat-preview'),field=document.querySelector('#chat-preview-message');
  if(action==='chat-prompt'&&field){field.value=button.dataset.prompt;field.focus();return;}
  if(action==='chat-reset'||action==='chat-cancel'){
    if(panel?.dataset.state==='active'||panel?.dataset.state==='incomplete'){
      context.dialog('Encerrar esta conversa?',`<p>As respostas desta conversa em andamento serão descartadas. Você poderá começar novamente depois.</p><button type="button" class="primary" data-portal="chat-confirm-cancel" data-new="${action==='chat-reset'}">Encerrar conversa</button>`);
    }else if(action==='chat-reset')consent(context);
    return;
  }
  if(action==='chat-confirm-cancel'){
    button.disabled=true;await context.request(`/me/chat/${panel.dataset.id}/cancel`,{method:'POST',body:{}});context.closeDialog();
    if(context.isView('chat'))await context.render();
    if(button.dataset.new==='true'&&context.isView('chat'))consent(context);return;
  }
  if(action==='chat-resume'){
    button.disabled=true;
    try{await context.request(`/me/chat/${panel.dataset.id}/resume`,{method:'POST',body:{}});if(context.isView('chat'))await context.render();}catch(error){showError(context,error);}finally{button.disabled=false;}
  }
}

export async function handleChatSubmit(form,values,context){
  if(!['portal-chat','portal-chat-consent'].includes(form.id))return;
  const panel=document.querySelector('.chat-preview');
  if(form.id==='portal-chat'&&panel.dataset.state!=='active'){consent(context,values.message);return;}
  busy(form);const waiting=document.querySelector('#chat-wait');if(waiting)waiting.hidden=false;
  try{
    let conversation;
    if(form.id==='portal-chat-consent'){
      if(values.consent!=='on')throw Error('Confirme seu consentimento antes de iniciar.');
      ({conversation}=await context.request('/me/chat/start',{method:'POST',body:{consent:true}}));
      if(values.initialMessage&&conversation.state==='active')({conversation}=await context.request(`/me/chat/${conversation.id}/messages`,{method:'POST',body:{message:values.initialMessage,turn:conversation.turn}}));
      context.closeDialog();
    }else await context.request(`/me/chat/${panel.dataset.id}/messages`,{method:'POST',body:{message:values.message,turn:Number(panel.dataset.turn)}});
    if(context.isView('chat')){await context.render();document.querySelector('#chat-preview-message')?.focus({preventScroll:true});document.querySelector('.composer-area,.conversation-complete')?.scrollIntoView({block:'nearest'});}
  }catch(error){
    if(form.id==='portal-chat-consent'){const label=form.querySelector('[role=alert]');label.hidden=false;label.textContent=error.message;}
    else {showError(context,error);if([503,504].includes(error.status))context.showNotice('A conversa foi encerrada por uma falha no serviço de IA. Abra uma nova conversa para tentar novamente.','error');}
  }finally{idle(form);if(waiting?.isConnected)waiting.hidden=true;}
}
