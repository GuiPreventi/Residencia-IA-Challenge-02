import './config.mjs';
import { verifyMail, mailFailure } from './mail.mjs';

console.log('Verificando conexão segura e autenticação SMTP. Nenhum e-mail será enviado.');
try {
  await verifyMail();
  console.log('SMTP OK: conexão segura e autenticação confirmadas. Tente cadastrar o usuário novamente.');
} catch (error) {
  const failure = mailFailure(error);
  console.error(`SMTP ${failure.code}: ${failure.message}`);
  console.error('O teste não altera contas nem envia mensagens. Não compartilhe a senha do .env.');
  process.exitCode = 1;
}
