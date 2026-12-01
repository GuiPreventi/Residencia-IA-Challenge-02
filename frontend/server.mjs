import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { watch } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createApi } from '../backend/api.mjs';
import { createReports } from '../backend/reports.mjs';

const api = createApi({ reports: createReports() });

const run = promisify(execFile);
const autoOpen = !process.argv.includes('--no-open');
const development = process.argv.includes('--dev');
let port = Number(process.env.PORT) || 5173;
let attempts = 0;

async function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      await run('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        `Start-Process -FilePath '${url}' -ErrorAction Stop`,
      ], { windowsHide: true, timeout: 15000 });
    } else {
      await run(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { timeout: 15000 });
    }
    console.log('Abertura solicitada ao navegador padrão.');
  } catch (error) {
    console.error(`Não foi possível abrir o navegador automaticamente. Acesse ${url}`);
    console.error(error.stderr?.trim() || error.message);
  }
}

const root = path.resolve(fileURLToPath(new URL('.', import.meta.url)));
const reloadClients = new Set();
let changeTimer;
const changedFiles = new Set();

if (development) {
  const watcher = watch(root, { recursive: true }, (_event, filename) => {
    if (!filename || !/\.(html|css|js|png|svg|jpe?g|webp|woff2?)$/i.test(filename)) return;
    if (filename.split(/[\\/]/).some(part => part.startsWith('.') || part === 'node_modules')) return;
    changedFiles.add(filename);
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => {
      const files = [...changedFiles];
      changedFiles.clear();
      const message = `event: change\ndata: ${JSON.stringify({ cssOnly: files.every(file => file.endsWith('.css')) })}\n\n`;
      for (const client of reloadClients) client.write(message);
      console.log(`Atualizando navegador: ${files.join(', ')}`);
    }, 120);
  });
  watcher.on('error', error => console.error(`Erro ao acompanhar arquivos: ${error.message}`));
}

const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png' };
const server = http.createServer(async (req, res) => {
  if (await api.route(req, res)) return;
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (development && pathname === '/__niksen_events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
      });
      res.write(': connected\n\n');
      reloadClients.add(res);
      const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 20000);
      res.on('close', () => { reloadClients.delete(res); clearInterval(heartbeat); });
      return;
    }
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    let body = await readFile(file);
    if (development && path.extname(file) === '.html') {
      body = body.toString('utf8').replace('</body>', '<script type="module" src="/live-reload.js"></script></body>');
    }
    res.writeHead(200, {
      'Content-Type': types[path.extname(file)] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      ...(development ? { 'Cache-Control': 'no-store' } : {}),
    });
    res.end(body);
  } catch { res.writeHead(404).end('Arquivo não encontrado'); }
});
server.on('error', (error) => {
  if (error.code === 'EADDRINUSE' && attempts < 20) {
    console.log(`Porta ${port} ocupada. Tentando ${port + 1}…`);
    port++;
    attempts++;
    server.listen(port, '127.0.0.1');
    return;
  }
  console.error(`Não foi possível iniciar o servidor: ${error.message}`);
  process.exitCode = 1;
});

server.on('listening', () => {
  const url = `http://127.0.0.1:${server.address().port}`;
  if (!process.env.APP_URL) process.env.APP_URL = url;
  console.log(`Niksen: ${url}`);
  if (development) console.log('Recarga automática ativa. Salve os arquivos para atualizar o navegador.');
  if (autoOpen) void openBrowser(url);
});

server.listen(port, '127.0.0.1');
