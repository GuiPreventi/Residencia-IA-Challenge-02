import './config.mjs';
import { mailFailure } from './mail.mjs';
import { diagnoseMail } from './mail-diagnostics.mjs';

console.log('Verificando conexão segura e autenticação SMTP. Nenhum e-mail será enviado.');
try {
  const result = await diagnoseMail();
  console.log(`Servidor: ${result.host}; porta configurada: ${result.configuredPort}.`);
  console.log(`DNS: ${result.dns.ok ? 'OK' : result.dns.code}.`);
  for (const entry of result.ports) {
    console.log(`TCP ${entry.port}: ${entry.tcp.ok ? 'OK' : entry.tcp.code}.`);
    if (entry.smtp?.ok) console.log(`SMTP ${entry.port}: TLS e autenticação OK.`);
    else if (entry.smtp) {
      console.error(`SMTP ${entry.port}: ${entry.smtp.code}. ${entry.smtp.message}`);
      console.error(`Detalhes seguros: ${JSON.stringify(entry.smtp.diagnostics)}`);
    }
  }
  if (result.healthyPort) {
    console.log('SMTP OK: conexão segura e autenticação confirmadas.');
    if (result.healthyPort !== result.configuredPort) console.log(`Use SMTP_PORT=${result.healthyPort} no .env e reinicie o sistema antes de cadastrar novamente.`);
    else console.log('Tente cadastrar o usuário novamente.');
  } else {
    process.exitCode = 1;
    if (result.dns.ok && result.ports.every(entry => !entry.tcp.ok)) console.error('Nenhuma porta SMTP respondeu. Teste o mesmo comando em outra rede, como o hotspot do celular, para distinguir uma restrição de rede de uma restrição neste computador.');
    else if (!result.dns.ok) console.error('A resolução DNS falhou. Confira SMTP_HOST e a conexão antes de testar a autenticação.');
    console.error('O envio ainda não foi validado. Nenhuma conta foi criada.');
  }
} catch (error) {
  const failure = mailFailure(error);
  console.error(`SMTP ${failure.code}: ${failure.message}`);
  process.exitCode = 1;
}
console.log('O teste não envia mensagens nem altera contas ou o .env. Não compartilhe credenciais.');
