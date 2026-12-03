import { test, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';
import net from 'node:net';
import { sendCredentials, sendRecovery, verifyMail, smtpOptions, mailFailure, mailConfigured } from '../mail.mjs';
import { diagnoseMail, probeSmtpPort } from '../mail-diagnostics.mjs';

const original = Object.fromEntries(['SMTP_HOST','SMTP_PORT','SMTP_USER','SMTP_PASSWORD','SMTP_FROM','APP_URL'].map(key => [key,process.env[key]]));
afterEach(() => {
  mock.restoreAll();
  for (const [key,value] of Object.entries(original)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
});
function configure() {
  Object.assign(process.env, {SMTP_HOST:'smtp.gmail.com', SMTP_PORT:'465', SMTP_USER:'sender@example.test', SMTP_FROM:'sender@example.test', SMTP_PASSWORD:'abcd efgh ijkl mnop', APP_URL:'http://127.0.0.1:5173'});
}

test('E-mail de recuperação contém o link de confirmação e validade, sem enviar uma senha', async () => {
  configure();let message;
  mock.method(nodemailer,'createTransport',() => ({sendMail:async data=>{message=data;return {accepted:['person@example.test']};},close:()=>{}}));
  const link='http://127.0.0.1:5173/#redefinir-senha=fixture-token';
  await sendRecovery('person@example.test',link);
  assert.equal(message.to,'person@example.test');assert.ok(message.text.includes(link));assert.match(message.text,/30 minutos/);
  assert.ok(!message.text.includes(process.env.SMTP_PASSWORD));assert.ok(!message.text.includes('Senha temporária:'));
});

test('Gmail remove separadores da senha de aplicativo; outros provedores preservam espaços', () => {
  configure();
  assert.equal(smtpOptions().auth.pass, 'abcdefghijklmnop');
  assert.equal(smtpOptions().secure, true);
  assert.equal(smtpOptions().requireTLS, true);
  process.env.SMTP_PORT = ' 587 ';
  assert.equal(smtpOptions().secure, false);
  assert.equal(smtpOptions().requireTLS, true);
  process.env.SMTP_HOST = 'smtp.example.test';
  assert.equal(smtpOptions().auth.pass, 'abcd efgh ijkl mnop');
  process.env.SMTP_PASSWORD = '   ';
  assert.equal(mailConfigured(), false);
  assert.throws(smtpOptions, error => error.code === 'ECONFIG');
});

test('Envio usa destinatário e senha temporária corretos, e fecha o transporte', async () => {
  configure();
  let message, options, closed = false;
  mock.method(nodemailer, 'createTransport', config => {
    options = config;
    return { sendMail:async data => { message = data; return {accepted:['person@example.test']}; }, close:() => {closed = true;} };
  });
  await sendCredentials('person@example.test', 'temporary-fixture-password');
  assert.equal(options.auth.pass, 'abcdefghijklmnop');
  assert.equal(message.from, 'sender@example.test');
  assert.equal(message.to, 'person@example.test');
  assert.match(message.text, /temporary-fixture-password/);
  assert.match(message.text, /http:\/\/127\.0\.0\.1:5173/);
  assert.equal(closed, true);
});

test('Diagnóstico autentica sem enviar mensagem; rejeição do destinatário nunca retorna sucesso', async () => {
  configure();
  let checked = 0, sent = 0, closed = 0;
  mock.method(nodemailer, 'createTransport', () => ({
    verify:async () => {checked++; return true;},
    sendMail:async () => {sent++; return {accepted:[], rejected:['person@example.test']};},
    close:() => {closed++;},
  }));
  assert.equal(await verifyMail(), true);
  assert.equal(checked, 1);
  assert.equal(sent, 0);
  await assert.rejects(sendCredentials('person@example.test', 'secret'), error => error.code === 'EENVELOPE');
  assert.equal(closed, 2);
});

test('Erros SMTP distinguem conexão e autenticação sem vazar respostas ou credenciais', async () => {
  configure();
  let closed = false;
  const sensitive = 'AUTH response sender@example.test private-password';
  mock.method(nodemailer, 'createTransport', () => ({
    sendMail:async () => {throw Object.assign(new Error(sensitive), {code:'EAUTH',response:sensitive});},
    close:() => {closed = true;},
  }));
  await assert.rejects(sendCredentials('person@example.test', 'secret'), error => {
    assert.equal(error.code, 'EAUTH');
    assert.match(error.message, /senha de aplicativo/);
    assert.equal(error.message.includes(sensitive), false);
    return true;
  });
  assert.equal(closed, true);
  for (const code of ['ETIMEDOUT','ECONNECTION','ESOCKET','EDNS','ETLS','EENVELOPE','UNKNOWN']) {
    const failure = mailFailure({code,message:sensitive,response:sensitive});
    assert.ok(!failure.message.includes('@') && !failure.message.includes('private-password'));
    if (code === 'ETIMEDOUT') assert.equal(failure.code, 'ECONNECTION');
  }
});

test('Falha de certificado preserva o motivo seguro e não é confundida com bloqueio TCP', () => {
  const failure = mailFailure({code:'ESOCKET',originalCode:'SELF_SIGNED_CERT_IN_CHAIN',command:'CONN',message:'secret@example.test private-password'});
  assert.equal(failure.code, 'ETLS');
  assert.deepEqual(failure.diagnostics, {code:'ESOCKET',originalCode:'SELF_SIGNED_CERT_IN_CHAIN',stage:'CONN'});
  const auth = mailFailure({code:'EAUTH',command:'AUTH secret@example.test private-password',responseCode:535, response:'private-password'});
  assert.deepEqual(auth.diagnostics,{code:'EAUTH',stage:'AUTH',responseCode:535});
  assert.ok(!JSON.stringify(auth).includes('private-password'));
});

test('Diagnóstico reconhece TCP disponível ou recusado sem transmitir credenciais', async () => {
  const server = net.createServer(socket => socket.end());
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try { assert.deepEqual(await probeSmtpPort('127.0.0.1',port), {ok:true}); }
  finally { await new Promise(resolve => server.close(resolve)); }
  assert.deepEqual(await probeSmtpPort('127.0.0.1',port), {ok:false,code:'ECONNREFUSED'});
});

test('Diagnóstico compara as portas Gmail e só autentica a porta disponível com TLS obrigatório', async () => {
  configure();
  const probed = [], verified = [];
  let transportOptions;
  mock.method(nodemailer,'createTransport',options => {
    transportOptions=options;
    return {verify:async () => true,close:() => {}};
  });
  const result = await diagnoseMail({
    resolve:async () => ({address:'127.0.0.1'}),
    probe:async (host,port) => {probed.push([host,port]);return {ok:port===587,code:port===465?'ETIMEDOUT':undefined};},
    verify:async ({port}) => {verified.push(port);await verifyMail({port});},
  });
  assert.equal(result.configuredPort,465);
  assert.equal(result.healthyPort,587);
  assert.deepEqual(probed,[['smtp.gmail.com',465],['smtp.gmail.com',587]]);
  assert.deepEqual(verified,[587]);
  assert.equal(transportOptions.port,587);
  assert.equal(transportOptions.secure,false);
  assert.equal(transportOptions.requireTLS,true);
});

test('Autenticação recusada encerra o diagnóstico sem repetir a senha na porta alternativa', async () => {
  configure();
  let attempts=0;
  const report=await diagnoseMail({
    resolve:async () => ({}),probe:async () => ({ok:true}),
    verify:async () => {attempts++;throw Object.assign(Error('private-password'),{code:'EAUTH',command:'AUTH PLAIN',responseCode:535});},
  });
  assert.equal(attempts,1);
  assert.equal(report.healthyPort,null);
  assert.equal(report.ports[0].smtp.code,'EAUTH');
  assert.equal(report.ports[1].smtp,undefined);
  assert.equal(JSON.stringify(report).includes('private-password'),false);
});

test('Diagnóstico encerra na falha de DNS ou TCP, sem tentar autenticar nem revelar credenciais', async () => {
  configure();
  let probes=0, verifications=0;
  const verify=async () => {verifications++;};
  const probe=async () => {probes++;return {ok:false,code:'ETIMEDOUT'};};
  const dnsFailure=await diagnoseMail({resolve:async () => {throw Object.assign(Error('private-password'),{code:'ENOTFOUND'});},probe,verify});
  assert.equal(dnsFailure.dns.code,'ENOTFOUND');
  assert.equal(probes,0);
  const blocked=await diagnoseMail({resolve:async () => ({}),probe,verify});
  assert.equal(probes,2);
  assert.equal(verifications,0);
  assert.equal(blocked.healthyPort,null);
  assert.equal(JSON.stringify(blocked).includes(process.env.SMTP_PASSWORD),false);
  assert.equal(JSON.stringify(blocked).includes(process.env.SMTP_USER),false);
});
