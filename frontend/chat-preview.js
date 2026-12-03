export function renderChatPreview({ ui }) {
  const suggestions = [
    ['sun', 'Como foi o seu dia?', 'Comece por onde fizer sentido.', 'Quero falar sobre como foi meu dia no trabalho.'],
    ['wind', 'Minha cabeça está cheia', 'Um pensamento de cada vez.', 'Minha cabeça está cheia e gostaria de organizar meus pensamentos.'],
    ['cup', 'Só quero conversar', 'Não precisa ter um motivo.', 'Quero conversar sobre como tenho me sentido no trabalho.'],
  ];
  return `<section class="chat-preview" aria-labelledby="chat-preview-title">
    <div class="chat-heading"><span class="pill">${ui.icon('leaf')} Um espaço para você</span><button type="button" class="text-button" data-portal="chat-reset">${ui.icon('plus')} Nova conversa</button></div>
    <div class="chat-center">
      <div class="welcome"><div class="little-plant">${ui.icon('leaf')}</div><h1 id="chat-preview-title">Como você chega hoje?</h1><p>Pode ser um dia difícil, uma ideia solta ou só vontade de falar.<br>Aqui, você não precisa encontrar as palavras certas.</p><h2>Pode ir devagar.</h2></div>
      <div class="composer-area">
        <form id="chat-preview-composer" class="composer" aria-describedby="chat-preview-note">
          <label class="sr-only" for="chat-preview-message">Sua mensagem</label>
          <textarea id="chat-preview-message" rows="2" maxlength="2000" placeholder="O que está passando por aí?"></textarea>
          <div class="composer-bottom"><span>${ui.icon('chat')} Uma conversa, sem pressa</span><button class="send" type="button" aria-label="Enviar mensagem (disponível em breve)" disabled>${ui.icon('send')}</button></div>
        </form>
        <section class="suggestions" aria-labelledby="chat-suggestions-title"><h3 id="chat-suggestions-title">Se ajudar, comece por aqui</h3><div class="suggestion-grid">${suggestions.map(([symbol,title,description,prompt]) => `<button type="button" class="suggestion" data-portal="chat-prompt" data-prompt="${ui.escape(prompt)}">${ui.icon(symbol)}<strong>${title}</strong><span>${description}</span></button>`).join('')}</div></section>
        <p id="chat-preview-note" class="chat-disclaimer"><strong>Prévia visual</strong> · As mensagens não são enviadas nem salvas.<br>A conversa com a Niksen estará disponível em uma próxima etapa.</p>
      </div>
    </div>
    <div class="care-note">${ui.icon('leaf')} Você não precisa dar conta de tudo para merecer cuidado.</div>
  </section>`;
}

export function handleChatPreviewClick(action, button) {
  const field = document.querySelector('#chat-preview-message');
  if (!field) return;
  if (action === 'chat-prompt') { field.value = button.dataset.prompt; field.focus(); }
  if (action === 'chat-reset') { field.value = ''; field.focus(); }
}
