import { lookup } from 'node:dns/promises';
import { createConnection } from 'node:net';
import { smtpOptions, verifyMail, mailFailure } from './mail.mjs';

export function probeSmtpPort(host, port, timeout = 5000) {
  return new Promise(resolve => {
    const socket = createConnection({ host, port });
    let settled = false;
    const done = result => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeout);
    socket.once('connect', () => done({ ok:true }));
    socket.once('timeout', () => done({ ok:false, code:'ETIMEDOUT' }));
    socket.once('error', error => done({ ok:false, code:mailFailure(error).diagnostics.code || 'ESOCKET' }));
  });
}

export async function diagnoseMail({ resolve = lookup, probe = probeSmtpPort, verify = verifyMail } = {}) {
  const options = smtpOptions();
  const result = { host:options.host, configuredPort:options.port, dns:{ ok:false }, ports:[], healthyPort:null };
  try { await resolve(options.host); result.dns.ok = true; }
  catch (error) {
    result.dns.code = mailFailure(error).diagnostics.code || 'EDNS';
    return result;
  }
  const ports = options.host === 'smtp.gmail.com' ? [...new Set([options.port,465,587])] : [options.port];
  result.ports = await Promise.all(ports.map(async port => ({ port, tcp:await probe(options.host,port) })));
  for (const entry of result.ports.filter(entry => entry.tcp.ok)) {
    try {
      await verify({ port:entry.port });
      entry.smtp = { ok:true };
      result.healthyPort = entry.port;
      break;
    } catch (error) {
      const failure = mailFailure(error);
      entry.smtp = { ok:false, code:failure.code, message:failure.message, diagnostics:failure.diagnostics };
      // A valid connection with bad credentials or certificates needs a correction,
      // rather than another authentication attempt against the same account.
      if (failure.code !== 'ECONNECTION') break;
    }
  }
  return result;
}
