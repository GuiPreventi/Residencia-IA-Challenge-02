import nodemailer from 'nodemailer';

export class MailDeliveryError extends Error {
  constructor(code, message) { super(message); this.name = 'MailDeliveryError'; this.code = code; }
}

export function mailConfigured() {
  return [process.env.SMTP_USER, process.env.SMTP_PASSWORD, process.env.SMTP_FROM].every(value => value?.trim());
}

export function smtpOptions() {
  if (!mailConfigured()) throw new MailDeliveryError('ECONFIG', 'Preencha SMTP_USER, SMTP_PASSWORD e SMTP_FROM no .env e reinicie o sistema.');
  const host = (process.env.SMTP_HOST || 'smtp.gmail.com').trim().toLowerCase();
  const port = Number(process.env.SMTP_PORT || 465);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) throw new MailDeliveryError('ECONFIG', 'Confira SMTP_HOST e SMTP_PORT no .env e reinicie o sistema.');
  // Google displays app passwords in groups of four. Spaces are presentation only.
  const pass = host === 'smtp.gmail.com' ? process.env.SMTP_PASSWORD.replace(/\s/g, '') : process.env.SMTP_PASSWORD;
  return {
    host, port, secure: port === 465, requireTLS: true,
    auth: { user: process.env.SMTP_USER.trim(), pass },
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000,
  };
}

export function mailFailure(error) {
  if (error instanceof MailDeliveryError) return error;
  switch (error?.code) {
    case 'EAUTH': return new MailDeliveryError('EAUTH', 'O Google recusou a autenticação. Confira o remetente e a senha de aplicativo de 16 caracteres no .env; use a verificação em duas etapas e reinicie o sistema.');
    case 'ETIMEDOUT':
    case 'ECONNECTION':
    case 'ECONNREFUSED':
    case 'ESOCKET': return new MailDeliveryError('ECONNECTION', 'Não foi possível conectar ao servidor de e-mail. Confira a conexão e o acesso SMTP da rede; execute npm.cmd run mail:check no PowerShell para diagnosticar.');
    case 'EDNS': return new MailDeliveryError('EDNS', 'Não foi possível localizar o servidor de e-mail. Confira SMTP_HOST no .env e o DNS da conexão.');
    case 'ETLS':
    case 'EREQUIRETLS': return new MailDeliveryError('ETLS', 'Não foi possível estabelecer uma conexão segura com o servidor de e-mail. Confira a porta SMTP e os certificados da conexão.');
    case 'EENVELOPE': return new MailDeliveryError('EENVELOPE', 'O servidor de e-mail recusou o remetente ou o destinatário. Confira o endereço informado e SMTP_FROM.');
    default: return new MailDeliveryError('ESEND', 'Não foi possível enviar o e-mail. Execute npm.cmd run mail:check no PowerShell para diagnosticar a configuração.');
  }
}

async function withTransport(operation) {
  let transport;
  try {
    transport = nodemailer.createTransport(smtpOptions());
    return await operation(transport);
  } catch (error) { throw mailFailure(error); }
  finally { transport?.close(); }
}

export async function verifyMail() {
  return withTransport(transport => transport.verify());
}

export async function sendCredentials(email, password) {
  return withTransport(async transport => {
    const result = await transport.sendMail({
      from: process.env.SMTP_FROM.trim(), to: email, subject: 'Seu acesso à Niksen',
      text: `Seu acesso à Niksen foi disponibilizado pela administração.\n\nEndereço: ${process.env.APP_URL || 'http://127.0.0.1:5173'}\nE-mail: ${email}\nSenha temporária: ${password}\n\nTroque a senha no primeiro acesso. Não compartilhe estas informações.`,
    });
    if (!result.accepted?.length) throw new MailDeliveryError('EENVELOPE', 'O servidor de e-mail não aceitou o destinatário. Confira o endereço informado.');
  });
}
