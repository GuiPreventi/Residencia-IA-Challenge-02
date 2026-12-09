const events = new EventSource('/__niksen_events');
let connected = false;

events.addEventListener('open', () => {
  // Also pick up changes saved while the development server was offline.
  if (connected) location.reload();
  connected = true;
});

events.addEventListener('change', event => {
  const { cssOnly } = JSON.parse(event.data);
  if (!cssOnly) {
    location.reload();
    return;
  }

  // Swap CSS after it loads, preserving the current screen and form values.
  document.querySelectorAll('link[rel="stylesheet"]').forEach(link => {
    const replacement = link.cloneNode();
    const url = new URL(link.href);
    url.searchParams.set('niksen-update', Date.now());
    replacement.href = url.href;
    replacement.addEventListener('load', () => link.remove(), { once: true });
    replacement.addEventListener('error', () => {
      replacement.remove();
      console.warn('Não foi possível atualizar o CSS. Salve novamente para tentar outra vez.');
    }, { once: true });
    link.after(replacement);
  });
});
