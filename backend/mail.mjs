import nodemailer from 'nodemailer';

export class MailDeliveryError extends Error {
  constructor(code, message, diagnostics = {}) { super(message); this.name = 'MailDeliveryError'; this.code = code; this.diagnostics = diagnostics; }
}

const certificateCodes = new Set(['CERT_HAS_EXPIRED','CERT_NOT_YET_VALID','CERT_REVOKED','DEPTH_ZERO_SELF_SIGNED_CERT','SELF_SIGNED_CERT_IN_CHAIN','UNABLE_TO_GET_ISSUER_CERT','UNABLE_TO_GET_ISSUER_CERT_LOCALLY','UNABLE_TO_VERIFY_LEAF_SIGNATURE','ERR_TLS_CERT_ALTNAME_INVALID']);
const diagnosticCodes = new Set([...certificateCodes,'ECONNREFUSED','ECONNRESET','ECONNECTION','ETIMEDOUT','ENETUNREACH','EHOSTUNREACH','ENOTFOUND','EAI_AGAIN','EACCES','EPERM','EDNS','ESOCKET','EAUTH','ETLS','EREQUIRETLS','EENVELOPE','ERR_ACCESS_DENIED']);
function safeDiagnostics(error) {
  const details = {};
  if (diagnosticCodes.has(error?.code)) details.code = error.code;
  if (diagnosticCodes.has(error?.originalCode)) details.originalCode = error.originalCode;
  if (['CONNECT_TIMEOUT','GREETING_TIMEOUT','UPGRADE_TIMEOUT','SOCKET_TIMEOUT','DNS_TIMEOUT'].includes(error?.timeoutType)) details.timeoutType = error.timeoutType;
  const command = typeof error?.command === 'string' ? error.command.split(' ')[0] : '';
  if (['CONN','EHLO','HELO','STARTTLS','AUTH','MAIL','RCPT','DATA','API'].includes(command)) details.stage = command;
  if (Number.isInteger(error?.responseCode) && error.responseCode >= 100 && error.responseCode <= 599) details.responseCode = error.responseCode;
  return details;
}

export function mailConfigured() {
  return [process.env.SMTP_USER, process.env.SMTP_PASSWORD, process.env.SMTP_FROM].every(value => value?.trim());
}

export function smtpOptions(portOverride) {
  if (!mailConfigured()) throw new MailDeliveryError('ECONFIG', 'Preencha SMTP_USER, SMTP_PASSWORD e SMTP_FROM no .env e reinicie o sistema.');
  const host = (process.env.SMTP_HOST || 'smtp.gmail.com').trim().toLowerCase();
  const port = Number(portOverride ?? (process.env.SMTP_PORT || 465));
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
  const failure = (code, message) => new MailDeliveryError(code, message, safeDiagnostics(error));
  if (certificateCodes.has(error?.code) || certificateCodes.has(error?.originalCode)) return failure('ETLS', 'O certificado da conexão SMTP não passou na verificação de segurança. Confira os certificados do sistema e se há inspeção TLS na rede.');
  switch (error?.code) {
    case 'EAUTH': return failure('EAUTH', 'O Google recusou a autenticação. Confira o remetente e a senha de aplicativo de 16 caracteres no .env; use a verificação em duas etapas e reinicie o sistema.');
    case 'ETIMEDOUT':
    case 'ECONNECTION':
    case 'ECONNREFUSED':
    case 'ESOCKET': return failure('ECONNECTION', 'Não foi possível conectar ao servidor de e-mail. Confira a conexão e o acesso SMTP da rede; execute npm.cmd run mail:check no PowerShell para diagnosticar.');
    case 'EDNS': return failure('EDNS', 'Não foi possível localizar o servidor de e-mail. Confira SMTP_HOST no .env e o DNS da conexão.');
    case 'ETLS':
    case 'EREQUIRETLS': return failure('ETLS', 'Não foi possível estabelecer uma conexão segura com o servidor de e-mail. Confira a porta SMTP e os certificados da conexão.');
    case 'EENVELOPE': return failure('EENVELOPE', 'O servidor de e-mail recusou o remetente ou o destinatário. Confira o endereço informado e SMTP_FROM.');
    default: return failure('ESEND', 'Não foi possível enviar o e-mail. Execute npm.cmd run mail:check no PowerShell para diagnosticar a configuração.');
  }
}

async function withTransport(operation, port) {
  let transport;
  try {
    transport = nodemailer.createTransport(smtpOptions(port));
    return await operation(transport);
  } catch (error) { throw mailFailure(error); }
  finally { transport?.close(); }
}

export async function verifyMail({ port } = {}) {
  return withTransport(transport => transport.verify(), port);
}

export async function sendRecovery(email, link) {
  return withTransport(async transport => {
    const result = await transport.sendMail({
      from:process.env.SMTP_FROM.trim(),to:email,subject:'Confirme a recuperação da sua senha · Niksen',
      text:`Recebemos uma solicitação para redefinir sua senha na Niksen.\n\nConfirme a solicitação abrindo este link e escolha uma nova senha:\n${link}\n\nO link vale por 30 minutos e pode ser usado uma única vez. Sua senha atual continua válida até a confirmação. Se você não solicitou a alteração, ignore esta mensagem.`,
    });
    if (!result.accepted?.length) throw new MailDeliveryError('EENVELOPE','O servidor de e-mail não aceitou o destinatário.');
  });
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
