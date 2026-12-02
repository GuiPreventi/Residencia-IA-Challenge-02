import { test, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';
import { sendCredentials, verifyMail, smtpOptions, mailFailure, mailConfigured } from '../mail.mjs';

const original = Object.fromEntries(['SMTP_HOST','SMTP_PORT','SMTP_USER','SMTP_PASSWORD','SMTP_FROM','APP_URL'].map(key => [key,process.env[key]]));
afterEach(() => {
  mock.restoreAll();
  for (const [key,value] of Object.entries(original)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
});
function configure() {
  Object.assign(process.env, {SMTP_HOST:'smtp.gmail.com', SMTP_PORT:'465', SMTP_USER:'sender@example.test', SMTP_FROM:'sender@example.test', SMTP_PASSWORD:'abcd efgh ijkl mnop', APP_URL:'http://127.0.0.1:5173'});
}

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
