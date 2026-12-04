import { renderChatPreview, handleChatPreviewClick, handleChatSubmit, mountChat, stopChatPolling } from './chat-preview.js';

let csrf = '';
let session;
let ui;
let view = 'mine';
let teams = [], users = [];
let notice = '';
let draft = null;
let reportViews;
let renderVersion=0;
const $ = selector => document.querySelector(selector);
export async function request(path, options = {}) {
  const response = await fetch('/api' + path, { credentials: 'same-origin', ...options,
    headers: { ...(options.body ? { 'Content-Type':'application/json' } : {}), 'X-CSRF-Token':csrf, ...options.headers },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await response.json();
  if (!response.ok) { const error = new Error(data.error || 'Não foi possível concluir.'); error.status=response.status; throw error; }
  return data;
}
export async function login(email,password) { const data=await request('/login',{method:'POST',body:{email,password}}); csrf=data.csrf; return data; }
export async function restoreSession() { try { const data=await request('/session');csrf=data.csrf;return data; } catch { return null; } }
export function setReportViews(module) { reportViews = module; }
export function portalContext() { const owner=session?.publicId;return {request,session,ui,render,showNotice,dialog,closeDialog,isView:expected=>view===expected&&!!session&&session.publicId===owner}; }
function showNotice(message,kind='info') { notice=message; const status=$('#portal-notice');if(status){status.textContent=notice;status.dataset.kind=kind;} }
function createStatus(message,kind='info') { const status=$('#create-user-status');if(status){status.hidden=!message;status.textContent=message;status.dataset.kind=kind;status.setAttribute('role',kind==='error'?'alert':'status');} }
function closeDialog() { $('#modal').close(); }
function dialog(title,body) { const m=$('#modal');m.innerHTML=`<button class="close icon-button" data-portal="close" aria-label="Fechar janela">×</button><h2 id="modal-title">${title}</h2>${body}`;m.showModal(); }
export async function startPortal(data, utilities) {
  reportViews?.reset();
  session=data.user;csrf=data.csrf;ui=utilities;view=session.mustChangePassword?'profile':'mine';notice='';await render();
}
async function profileView() {
  const {profile}=await request('/me/profile');
  const e=ui.escape;
  const role=profile.isADM?'ADM':profile.isRH?'RH':'Usuário padrão';
  return `<div class="section-heading"><div><h1>Perfil</h1><p>Suas informações de acesso e a segurança da sua conta.</p></div></div>
    ${profile.mustChangePassword?'<p class="portal-warning">Defina uma nova senha para acessar os demais recursos.</p>':''}
    <div class="profile-layout">
      <section class="panel account-summary"><div class="profile-identity"><span class="avatar large">${ui.icon('user')}</span><div><h2>Minha conta</h2><p>Estas informações são visíveis somente para você.</p></div></div>
        <dl class="profile-details"><div><dt>E-mail de acesso</dt><dd class="profile-email">${e(profile.email)}</dd></div><div><dt>ID do participante</dt><dd><code class="public-id">${e(profile.publicId)}</code></dd></div><div><dt>Perfil de acesso</dt><dd>${role}</dd></div><div><dt>Equipe</dt><dd>${e(profile.teamName||'Sem equipe')}</dd></div></dl>
        <p class="profile-privacy">Nas equipes e nos relatórios coletivos, sua identificação continua sendo apenas o ID.</p>
      </section>
      <section class="panel profile-security"><div class="welcome-mark">${ui.icon('lock')}</div><h2>Segurança da conta</h2><p>Você pode alterar sua senha por aqui. Depois de salvar, será necessário entrar novamente.</p>
        <details class="password-disclosure" ${profile.mustChangePassword?'open':''}><summary>${profile.mustChangePassword?'Definir nova senha':'Alterar senha'}</summary>
          <form id="portal-password" class="account-form"><label for="old-password">Senha atual</label><input id="old-password" name="currentPassword" type="password" required autocomplete="current-password"><label for="new-password">Nova senha · mínimo de 12 caracteres</label><input id="new-password" name="password" type="password" required minlength="12" maxlength="256" autocomplete="new-password"><label for="confirm-password">Confirme a nova senha</label><input id="confirm-password" name="confirm" type="password" required autocomplete="new-password"><button class="primary">Salvar nova senha</button></form>
        </details>
      </section>
    </div>`;
}
async function adminView() {
  const [t,u]=await Promise.all([request('/admin/teams'),request('/admin/users')]);teams=t.teams;users=u.users;
  const e=ui.escape;
  return `<div class="section-heading"><div><h1>Usuários e equipes</h1><p>Cadastre os acessos e organize a participação de cada pessoa.</p></div><button class="secondary" data-portal="new-team">${ui.icon('plus')} Criar equipe</button></div>${!t.mailConfigured?'<p class="portal-warning">O envio pelo Google ainda precisa ser configurado no .env. Cadastros só serão concluídos após o envio do e-mail.</p>':''}<div class="admin-layout"><section class="panel"><h2>Cadastrar usuário</h2><form id="portal-create-user"><label for="create-email">E-mail corporativo</label><input id="create-email" name="email" type="email" maxlength="254" required autocomplete="off"><label for="create-role">Perfil de acesso</label><select id="create-role" name="role"><option value="user">Usuário padrão</option><option value="rh">RH</option><option value="adm">ADM</option></select><label for="create-team">Equipe</label><select id="create-team" name="teamId">${teamOptions(null)}</select><label for="generated-password">Senha temporária</label><output id="generated-password" aria-live="polite">Senha ainda não gerada.</output><div class="form-actions"><button class="secondary" type="button" data-portal="generate-password">Gerar senha aleatória</button><button class="primary" type="submit">Cadastrar e enviar e-mail</button></div><p id="create-user-status" role="status" aria-live="polite" hidden></p><p class="demo-note">O novo usuário deverá trocar a senha no primeiro acesso.</p></form></section><section class="panel"><h2>Equipes</h2>${teams.length?teams.map(t=>`<div class="admin-row"><div><strong>${e(t.nome)}</strong><small>${t.membros} membros</small></div><div><button class="text-button" data-portal="edit-team" data-id="${t.id}">Editar</button><button class="text-button" data-portal="delete-team" data-id="${t.id}">Excluir</button></div></div>`).join(''):'<p>Nenhuma equipe cadastrada.</p>'}</section></div><section class="panel users-panel"><h2>Usuários cadastrados</h2><div class="table-scroll"><table><thead><tr><th>ID do participante</th><th>Perfil</th><th>Equipe</th><th>Situação</th><th>Ações</th></tr></thead><tbody>${users.map(u=>`<tr><td><code class="public-id">${e(u.publicId)}</code></td><td>${u.isADM?'ADM':u.isRH?'RH':'Usuário'}</td><td>${e(teams.find(t=>t.id===u.teamId)?.nome||'Sem equipe')}</td><td>${u.active?'Ativo':'Desativado'}</td><td><button class="text-button" data-portal="edit-user" data-id="${u.id}">Editar acesso</button>${u.active?`<button class="text-button" data-portal="deactivate-user" data-id="${u.id}">Desativar</button>`:''}</td></tr>`).join('')}</tbody></table></div></section>`;
}
function teamOptions(current) { return `<option value="">Sem equipe</option>`+teams.map(t=>`<option value="${t.id}" ${t.id===current?'selected':''}>${ui.escape(t.nome)}</option>`).join(''); }
export async function render() {
  stopChatPolling();
  reportViews?.unmount?.();
  const version=++renderVersion;
  const app=$('#app');
  const links=session.mustChangePassword?[['profile','user','Perfil']]:[['chat','chat','Conversa'],['mine','user','Acompanhamento'],...(session.isADM?[['admin','grid','Usuários e equipes']]:[]),...(session.isRH&&!session.isADM?[['rh','grid','Relatórios de equipes']]:[]),['profile','user','Perfil']];
  app.innerHTML=`<div class="workspace"><aside class="sidebar"><span class="brand-button">${ui.logo}</span><span class="workspace-label">Seu espaço Niksen</span><nav aria-label="Navegação principal">${links.map(([key,i,name])=>`<button class="nav-item ${key===view?'active':''}" data-portal="nav" data-view="${key}" ${key===view?'aria-current="page"':''}>${ui.icon(i)}<span>${name}</span></button>`).join('')}</nav><div class="sidebar-note">${ui.icon('shield')}<strong>Acesso protegido.</strong><p>${session.isADM?'Administração de usuários e equipes.':session.isRH?'Indicadores coletivos e seu relatório pessoal.':'Somente seus próprios resultados.'}</p></div><button type="button" class="sidebar-profile" data-portal="nav" data-view="profile" aria-label="Abrir meu perfil"><span class="avatar">${ui.icon('user')}</span><span><strong>${ui.escape(session.publicId)}</strong><small>${session.isADM?'ADM':session.isRH?'RH':'Usuário'}</small></span></button></aside><div class="workspace-body"><header class="topbar"><span>Seu espaço de cuidado</span><button class="text-button" data-portal="logout">${ui.icon('exit')} Sair</button></header><main id="main" class="portal-main" tabindex="-1"><p id="portal-notice" role="status" aria-live="polite">${ui.escape(notice)}</p><div id="portal-content"><p>Carregando…</p></div></main></div></div>`;
  try {
    const content=view==='chat'?await renderChatPreview(portalContext()):view==='profile'?await profileView():view==='admin'?await adminView():reportViews?await reportViews.renderView(view,portalContext()):'<div class="section-heading"><div><h1>Acompanhamento</h1><p>Nenhuma análise disponível.</p></div></div>';
    if(version===renderVersion&&$('#portal-content')){$('#portal-content').innerHTML=content;reportViews?.mount?.(view,portalContext());if(view==='chat')mountChat(portalContext());}
  } catch(error) { if(version===renderVersion&&$('#portal-content'))$('#portal-content').innerHTML=`<p class="portal-error" role="alert">${ui.escape(error.message)}</p>`; }
}
document.addEventListener('click',async event=>{
  const button=event.target.closest('[data-portal]');if(!button||!session)return;
  const action=button.dataset.portal,key=button.dataset.id;
  try {
    if(action.startsWith('chat-'))await handleChatPreviewClick(action,button,portalContext());
    if(action==='nav'){reportViews?.reset();view=button.dataset.view;notice='';draft=null;await render();$('#main').focus();window.scrollTo(0,0);}
    if(action==='logout'){await request('/logout',{method:'POST',body:{}});reportViews?.unmount?.();session=null;csrf='';ui.onExit();}
    if(action==='close')closeDialog();
    if(action==='new-team'||action==='edit-team'){const t=teams.find(t=>t.id===Number(key));dialog(t?'Editar equipe':'Criar equipe',`<form id="portal-team" data-id="${t?.id||''}"><label for="team-name">Nome da equipe</label><input id="team-name" name="nome" required maxlength="120" value="${ui.escape(t?.nome||'')}"><button class="primary">Salvar equipe</button></form>`);}
    if(action==='delete-team')dialog('Excluir equipe?',`<p>Os membros ficarão sem equipe. Os relatórios e as avaliações históricas serão preservados.</p><button class="primary" data-portal="confirm-delete-team" data-id="${key}">Excluir equipe</button>`);
    if(action==='confirm-delete-team'){await request('/admin/teams/'+key,{method:'DELETE',body:{}});closeDialog();await render();showNotice('Equipe excluída.');}
    if(action==='generate-password') { if(!$('#create-email').reportValidity())return;button.disabled=true;draft=await request('/admin/password',{method:'POST',body:{email:$('#create-email').value}});$('#generated-password').textContent='Senha aleatória gerada. Será enviada por e-mail.'; }
    if(action==='edit-user'){const u=users.find(u=>u.id===key);dialog('Editar acesso',`<p>${ui.escape(u.publicId)}</p><form id="portal-edit-user" data-id="${u.id}"><label for="edit-role">Perfil</label><select id="edit-role" name="role"><option value="user">Usuário padrão</option><option value="rh" ${u.isRH?'selected':''}>RH</option><option value="adm" ${u.isADM?'selected':''}>ADM</option></select><label for="edit-team">Equipe</label><select id="edit-team" name="teamId">${teamOptions(u.teamId)}</select><label for="edit-active">Situação</label><select id="edit-active" name="active"><option value="1">Ativo</option><option value="0" ${!u.active?'selected':''}>Desativado</option></select><button class="primary">Salvar acesso</button></form>`);}
    if(action==='deactivate-user')dialog('Desativar acesso?',`<p>A pessoa não poderá entrar. O histórico será preservado.</p><button class="primary" data-portal="confirm-deactivate" data-id="${key}">Desativar</button>`);
    if(action==='confirm-deactivate'){await request('/admin/users/'+key,{method:'DELETE',body:{}});closeDialog();await render();showNotice('Acesso desativado.');}
    if(reportViews)await reportViews.handleClick(action,button,portalContext());
  }catch(error){showNotice(error.message,'error');const m=$('#modal');if(m.open){let p=m.querySelector('[role=alert]');if(!p){p=document.createElement('p');p.role='alert';m.append(p);}p.textContent=error.message;}}
  finally{if(button.isConnected)button.disabled=false;}
});
document.addEventListener('change',async event=>{if(!session)return;try{await reportViews?.handleChange?.(event,portalContext());}catch(error){showNotice(error.message,'error');}});
document.addEventListener('input',event=>{if(event.target.id==='create-email'){draft=null;if($('#generated-password'))$('#generated-password').textContent='Senha ainda não gerada.';}});
document.addEventListener('submit',async event=>{
  const form=event.target;if(!form.id.startsWith('portal-'))return;event.preventDefault();if(form.dataset.submitting)return;form.dataset.submitting='true';const values=Object.fromEntries(new FormData(form));const button=form.querySelector('button[type=submit],button:not([type])');if(button)button.disabled=true;
  const buttonLabel=button?.textContent;
  try {
    if(form.id==='portal-chat'||form.id==='portal-chat-consent'){await handleChatSubmit(form,values,portalContext());return;}
    if(form.id==='portal-password'){if(values.password!==values.confirm)throw Error('A confirmação da senha está diferente.');await request('/password',{method:'POST',body:values});session=null;ui.onExit();return;}
    if(form.id==='portal-team'){const key=form.dataset.id;await request('/admin/teams'+(key?'/'+key:''),{method:key?'PUT':'POST',body:values});closeDialog();await render();showNotice('Equipe salva.');}
    if(form.id==='portal-create-user'){if(!draft)throw Error('Gere uma senha aleatória antes de cadastrar.');createStatus('Enviando o e-mail de acesso. Aguarde…');form.setAttribute('aria-busy','true');if(button)button.textContent='Enviando e-mail…';const created=await request('/admin/users',{method:'POST',body:{email:values.email,draft:draft.draft,teamId:values.teamId||null,isRH:values.role==='rh'?1:0,isADM:values.role==='adm'?1:0}});draft=null;await render();const message=`Usuário ${created.publicId} cadastrado com sucesso. E-mail aceito pelo servidor; confira também o spam.`;showNotice(message);createStatus(message,'success');}
    if(form.id==='portal-edit-user'){await request('/admin/users/'+form.dataset.id,{method:'PUT',body:{teamId:values.teamId||null,isRH:values.role==='rh'?1:0,isADM:values.role==='adm'?1:0,active:Number(values.active)}});closeDialog();await render();showNotice('Acesso atualizado.');}
    if(reportViews)await reportViews.handleSubmit(form,values,portalContext());
  }catch(error){showNotice(error.message,'error');if(form.id==='portal-create-user'){createStatus(error.message,'error');if(error.status===502){draft=null;const output=$('#generated-password');if(output)output.textContent='O e-mail não foi enviado. Gere uma nova senha para tentar novamente.';}}if($('#modal').open){const p=document.createElement('p');p.role='alert';p.textContent=error.message;$('#modal').append(p);}}
  finally{delete form.dataset.submitting;form.removeAttribute('aria-busy');if(button?.isConnected){button.disabled=form.id==='portal-chat-consent'&&[...form.querySelectorAll('input[required]')].some(input=>!input.checked);button.textContent=buttonLabel;}}
});
