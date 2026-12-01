import nodemailer from 'nodemailer';

export function mailConfigured() {
  return Boolean(process.env.SMTP_USER && process.env.SMTP_PASSWORD && process.env.SMTP_FROM);
}
export async function sendCredentials(email, password) {
  if (!mailConfigured()) throw new Error('Configure SMTP_USER, SMTP_PASSWORD e SMTP_FROM no .env para enviar pelo Google.');
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com', port: Number(process.env.SMTP_PORT || 465),
    secure: String(process.env.SMTP_PORT || 465) === '465', requireTLS: true,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000,
  });
  const result = await transport.sendMail({
    from: process.env.SMTP_FROM, to: email, subject: 'Seu acesso à Niksen',
    text: `Seu acesso à Niksen foi disponibilizado pela administração.\n\nEndereço: ${process.env.APP_URL || 'http://127.0.0.1:5173'}\nE-mail: ${email}\nSenha temporária: ${password}\n\nTroque a senha no primeiro acesso. Não compartilhe estas informações.`,
  });
  if (!result.accepted?.length) throw new Error('O servidor de e-mail não aceitou o destinatário.');
}
