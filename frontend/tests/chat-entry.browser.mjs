import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {existsSync,mkdirSync} from 'node:fs';
import {createServer} from 'node:net';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
process.chdir(fileURLToPath(new URL('../../',import.meta.url)));
const chromePath=process.env.CHROME_PATH||(process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'/usr/bin/google-chrome');
assert.ok(existsSync(chromePath),'Configure CHROME_PATH com o executável do Chrome/Chromium.');
async function freePort(){const listener=createServer();await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));return port;}
const webPort=await freePort(),debugPort=await freePort(),modelPort=await freePort();
const base=`http://127.0.0.1:${webPort}`;
const fixture=await mkdtemp(path.join(os.tmpdir(),'niksen-chat-qa-'));
const filename=path.join(fixture,'test.db');
const server=spawn(process.execPath,['backend/tests/fixtures/chat-ui.mjs','--no-open'],{env:{...process.env,NIKSEN_DB_PATH:filename,NIKSEN_MASTER_KEY:randomBytes(32).toString('hex'),PORT:String(webPort),UI_MODEL_PORT:String(modelPort)},stdio:'ignore',windowsHide:true});
const directory=await mkdtemp(path.join(os.tmpdir(),'niksen-chat-chrome-'));
const chrome=spawn(chromePath,['--headless=new','--no-sandbox','--in-process-gpu','--disable-gpu','--no-first-run','--remote-debugging-port='+debugPort,'--user-data-dir='+directory,'about:blank'],{stdio:'ignore',windowsHide:true});
mkdirSync('.runtime',{recursive:true});
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const hold=setInterval(()=>{},1000);
let socket;
try{
  let tabs;
  for(let i=0;i<60;i++){try{tabs=await(await fetch(`http://127.0.0.1:${debugPort}/json`)).json();break;}catch{await delay(150);}}
  assert.ok(tabs);
  socket=new WebSocket(tabs.find(tab=>tab.type==='page').webSocketDebuggerUrl);
  await new Promise(resolve=>socket.addEventListener('open',resolve,{once:true}));
  let serial=0;
  const pending=new Map(),errors=[],requests=[];
  let rejectStart=false;
  socket.addEventListener('message',event=>{const message=JSON.parse(event.data);if(message.id){pending.get(message.id)?.(message.result);pending.delete(message.id);}if(message.method==='Runtime.exceptionThrown')errors.push(message.params);if(message.method==='Network.requestWillBeSent')requests.push(message.params.request);if(message.method==='Fetch.requestPaused'){const params=message.params;if(rejectStart&&params.request.url.endsWith('/api/me/chat/start')){rejectStart=false;void call('Fetch.fulfillRequest',{requestId:params.requestId,responseCode:503,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from(JSON.stringify({error:'Falha controlada de teste no serviço de IA.'})).toString('base64')});}else void call('Fetch.continueRequest',{requestId:params.requestId});}});
  const call=(method,params={})=>new Promise(resolve=>{pending.set(++serial,resolve);socket.send(JSON.stringify({id:serial,method,params}));});
  const ev=async expression=>{const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});assert.ok(!result.exceptionDetails,result.exceptionDetails?.text);return result.result.value;};
  const until=async expression=>{for(let i=0;i<300;i++){if(await ev(expression))return;await delay(100);}throw Error('Timeout '+expression);};
  for(let i=0;i<60;i++){try{if((await fetch(base)).ok)break;}catch{}await delay(100);}
  await call('Page.enable');await call('Runtime.enable');await call('Network.enable');
  const screenshot=async name=>{await delay(400);const result=await call('Page.captureScreenshot',{format:'png'});await writeFile('.runtime/'+name+'.png',Buffer.from(result.data,'base64'));};
  const opens=()=>requests.filter(r=>r.method==='POST'&&r.url.endsWith('/api/me/chat/start')).length;
  const messages=()=>requests.filter(r=>r.method==='POST'&&r.url.endsWith('/messages')).length;
  const tickCheck=async name=>ev(`document.querySelector('#portal-chat-consent input[name=${name}]').click()`);
  const openTerm=async()=>{await ev("document.querySelector('[data-portal=chat-start]').click()");await until("document.querySelector('#modal').open&&!!document.querySelector('#portal-chat-consent')");};
  const checkBoth=async()=>{await tickCheck('read');await tickCheck('consent');};
  await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
  await call('Page.navigate',{url:base});
  await until("!!document.querySelector('#auth-form')");
  await ev("document.querySelector('#email').value='adm@fixture.test';document.querySelector('#password').value='fixture-password-2026!';document.querySelector('#auth-form').requestSubmit()");

  await until("!!document.querySelector('[data-view=chat]')");
  await ev("document.querySelector('[data-view=chat]').click()");
  await until("!!document.querySelector('[data-portal=chat-start]')");
  assert.equal(await ev("!!document.querySelector('#portal-chat,.suggestions,.welcome')"),false);
  await screenshot('chat-entry-desktop');
  for(const [width,height] of [[320,740],[390,844],[768,1024],[1440,1000]]){
    await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<540});
    assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth'),true);
    const bounds=await ev("(()=>{const r=document.querySelector('.chat-start-button').getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom};})()");
    assert.ok(bounds.left>=0&&bounds.right<=width&&bounds.top>=0&&bounds.bottom<=height-65);
    if(width===390)await screenshot('chat-entry-mobile');
    if(width===768)await screenshot('chat-entry-tablet');
  }
  assert.equal(opens(),0);assert.equal(messages(),0);
  await openTerm();
  assert.equal(await ev("document.activeElement.className"),'consent-document');
  assert.equal(await ev("document.querySelectorAll('.consent-document section').length"),7);
  assert.equal(await ev("document.querySelector('#portal-chat-consent [type=submit]').disabled"),true);
  const key=async(key,code,value)=>{for(const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode:value});};
  await key('Tab','Tab',9);assert.equal(await ev('document.activeElement.name'),'read');
  await key(' ','Space',32);assert.equal(await ev("document.querySelector('[name=read]').checked"),true);
  assert.equal(await ev("document.querySelector('#portal-chat-consent [type=submit]').disabled"),true);
  await tickCheck('read');
  // Native dialogs may let Tab reach browser chrome, but the app behind the
  // modal must remain inert and never receive focus.
  for(let i=0;i<7;i++){await key('Tab','Tab',9);assert.equal(await ev("!!document.activeElement.closest('#app')"),false);}
  await ev("document.querySelector('.consent-document').focus();document.querySelector('[data-view=profile]').focus()");
  assert.equal(await ev("document.activeElement.className"),'consent-document');
  await tickCheck('consent');
  assert.equal(await ev("document.querySelector('#portal-chat-consent [type=submit]').disabled"),true);
  await ev("document.querySelector('#portal-chat-consent').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))");
  await delay(120);assert.equal(opens(),0);
  assert.equal(await ev("document.querySelector('#portal-chat-consent [type=submit]').disabled"),true);
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await until("!document.querySelector('#modal').open");
  await until("document.activeElement.dataset.portal==='chat-start'");
  await openTerm();
  await ev("document.querySelector('[data-portal=chat-consent-close]:not(.close)').click()");
  await until("!document.querySelector('#modal').open");
  assert.equal(opens(),0);
  await openTerm();
  await screenshot('chat-consent-desktop');
  for(const [width,height] of [[320,740],[390,844],[320,568],[768,420],[667,375]]){
    await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<540});
    const fits=await ev("(()=>{const m=document.querySelector('#modal'),r=m.getBoundingClientRect(),b=m.querySelector('[type=submit]').getBoundingClientRect();return {horizontal:m.scrollWidth<=m.clientWidth,vertical:m.scrollHeight<=m.clientHeight,top:r.top,bottom:r.bottom,buttonBottom:b.bottom};})()");
    assert.equal(fits.horizontal,true);assert.equal(fits.vertical,true);assert.ok(fits.top>=0&&fits.bottom<=height&&fits.buttonBottom<=height,JSON.stringify({width,height,...fits}));
    await ev("document.querySelector('.consent-document').scrollTop=10000");
    assert.equal(await ev("(()=>{const d=document.querySelector('.consent-document');return d.scrollTop+d.clientHeight>=d.scrollHeight-2;})()"),true);
    if(width===390)await screenshot('chat-consent-mobile');
  }
  await ev("document.querySelector('.close').click()");await until("!document.querySelector('#modal').open");
  await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
  await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  assert.equal(await ev("getComputedStyle(document.querySelector('.chat-entry')).animationName"),'none');
  await openTerm();await ev("document.querySelector('.close').click()");await until("!document.querySelector('#modal').open");
  await call('Emulation.setEmulatedMedia',{features:[]});
  console.log('PASS landing, responsive layouts, complete consent, both required confirmations, decline, Escape, focus restoration and reduced motion; zero model starts.');

  // A failed start returns to the entry with an error, without a chat composer.
  rejectStart=true;await call('Fetch.enable',{patterns:[{urlPattern:'*/api/me/chat/start'}]});
  await openTerm();await checkBoth();await ev("document.querySelector('#portal-chat-consent').requestSubmit()");
  await until("!!document.querySelector('.chat-entry #chat-error:not([hidden])')");
  assert.equal(await ev("!!document.querySelector('#portal-chat')"),false);
  assert.match(await ev("document.querySelector('#chat-error').textContent"),/Falha controlada/);
  await call('Fetch.disable');
  const storedBefore=await ev("fetch('/api/me/chat').then(r=>r.json()).then(d=>d.conversation)");assert.equal(storedBefore,null);
  console.log('PASS start failure, retry available, no conversation stored before successful consent.');

  await openTerm();await checkBoth();
  await ev("document.querySelector('#portal-chat-consent').requestSubmit();document.querySelector('#portal-chat-consent').requestSubmit()");
  await until("!!document.querySelector('.chat-starting')");
  assert.equal(await ev("!!document.querySelector('#portal-chat')"),false);
  assert.equal(await ev("!!document.querySelector('.chat-starting .chat-wait-status[role=status]')"),true);
  await screenshot('chat-agent-preparing');
  await ev("document.querySelector('[data-view=profile]').click()");await until("!!document.querySelector('.profile-layout')");
  await ev("document.querySelector('[data-view=chat]').click()");
  await until("document.querySelector('.chat-preview')?.dataset.state==='active'&&!document.querySelector('#modal').open");
  assert.equal(opens(),2,'one rejected network request, then exactly one real start');
  assert.equal(messages(),0);
  assert.equal(await ev("document.querySelector('#messages article').classList.contains('assistant')"),true);
  assert.equal(await ev("document.querySelectorAll('#messages .user').length"),0);
  await screenshot('chat-agent-first');
  console.log('PASS acceptance -> loading -> first message from original Agent 1; duplicate submit did not duplicate the start.');
  let ended=false;
  for(let turn=0;turn<14;turn++){
    const version=await ev("document.querySelector('.chat-preview').dataset.turn");
    const visibleMessages=await ev("document.querySelectorAll('#messages .message').length");
    await ev("document.querySelector('#chat-preview-message').value='Algumas vezes termino o expediente com dificuldades na rotina de trabalho';document.querySelector('#portal-chat').requestSubmit()");
    await until("document.querySelector('.chat-preview')?.dataset.turn!=='"+version+"'");
    const state=await ev("document.querySelector('.chat-preview').dataset.state");
    assert.equal(await ev(`[...document.querySelectorAll('#messages .message')].slice(0,${visibleMessages}).some(message => message.classList.contains('is-arriving'))`),false);
    if(state==='completed'){ended=true;break;}
    assert.equal(state,'active');
  }
  assert.equal(ended,true,'All original BAT tools should finish collection');
  const stored=await ev("fetch('/api/me/acompanhamento').then(r=>r.json()).then(d=>d.acompanhamento.avaliacao)");
  assert.equal(stored.itens_respondidos,12);assert.equal(stored.pronta,true);assert.equal(stored.score_geral,3);
  await ev("document.querySelector('.conversation-complete [data-view=mine]').click()");
  await until("document.querySelectorAll('.metric strong')[1]?.textContent.trim()==='12 / 12'");
  assert.equal(await ev("document.querySelector('[data-meter=score]').style.transform"),'scaleX(0.6)');
  assert.equal(await ev("document.querySelector('[data-meter=responses]').style.transform"),'scaleX(1)');
  console.log('PASS original Python collector -> loopback model fixture -> authenticated SQLite -> Acompanhamento, 12 items.');
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth'),true);
  assert.equal(errors.length,0);
  await ev("document.querySelector('[data-view=chat]').click()");await until("!!document.querySelector('[data-portal=chat-reset]')");
  await ev("document.querySelector('[data-portal=chat-reset]').click()");await until("!!document.querySelector('[data-portal=chat-start]')");
  await openTerm();assert.equal(await ev("document.querySelector('#portal-chat-consent [type=submit]').disabled"),true);
  await ev("document.querySelector('.close').click()");await until("!document.querySelector('#modal').open");
  console.log('PASS new conversation returns to Iniciar and requires fresh confirmation; no browser exceptions, no real emails sent.');
}finally{
  if(socket?.readyState===WebSocket.OPEN){try{socket.send(JSON.stringify({id:99998,method:'Runtime.evaluate',params:{expression:"document.querySelector('[data-portal=logout]')?.click()"}}));await delay(150);socket.send(JSON.stringify({id:99999,method:'Browser.close'}));}catch{}}
  socket?.close();
  const browserClosed=new Promise(resolve=>chrome.once('close',resolve));
  await Promise.race([browserClosed,delay(1500)]);if(chrome.exitCode===null){chrome.kill();await browserClosed;}
  const closed=new Promise(resolve=>server.once('close',resolve));server.kill();await closed;
  clearInterval(hold);
  for(const [target,prefix] of [[fixture,'niksen-chat-qa-'],[directory,'niksen-chat-chrome-']]){
    const relative=path.relative(os.tmpdir(),path.resolve(target));
    assert.ok(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative)&&path.basename(target).startsWith(prefix),'Cleanup must stay inside the known temporary test directories.');
    await rm(target,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  }
}
