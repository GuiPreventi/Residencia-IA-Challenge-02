import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { projectRoot, pythonExecutable, runtimeDir } from './config.mjs';
import { openBrowser } from './open-browser.mjs';
import { agent1Runtime } from './agent1-runtime.mjs';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function probe(base, pathname, validate) {
  try {
    const response = await fetch(new URL(pathname, base), { signal: AbortSignal.timeout(1200) });
    return response.ok && validate(await response.json());
  } catch { return false; }
}

function localHost(url) { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname); }

function ollamaCommand() {
  if (process.env.OLLAMA_EXECUTABLE) return process.env.OLLAMA_EXECUTABLE;
  if (process.platform === 'win32') {
    const candidates = [
      path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Ollama', 'ollama.exe'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Ollama', 'ollama.exe'),
    ];
    const installed = candidates.find(candidate => fs.existsSync(candidate));
    if (installed) return installed;
  }
  return 'ollama';
}

export async function runAll(args = process.argv.slice(2)) {
  const children = new Set();
  let stopping = false;
  let app;
  let browserOpened = args.includes('--no-open');
  let finish;
  const finished = new Promise(resolve => { finish = resolve; });

  function launch(name, executable, argv, env = process.env) {
    const child = spawn(executable, argv, { cwd: projectRoot, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    children.add(child);
    child.on('error', error => {
      child.launchFailed = true;
      console.error(`[${name}] Não foi possível iniciar (${error.code || 'erro'}).`);
    });
    const print = chunk => {
      for (const line of String(chunk).split(/\r?\n/).filter(Boolean)) console.log(`[${name}] ${line}`);
      // The development watcher restarts its child, so open the browser here only once.
      const url = name === 'sistema' && String(chunk).match(/Niksen: (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
      if (url && !browserOpened) { browserOpened = true; void openBrowser(url); }
    };
    child.stdout.on('data', print);
    child.stderr.on('data', print);
    child.on('close', code => {
      children.delete(child);
      if (!stopping && child === app) {
        console.error(`[sistema] O servidor foi encerrado${code ? ` com código ${code}` : ''}.`);
        void stop(code || 0);
      }
    });
    return child;
  }

  async function stop(code = 0) {
    if (stopping) return;
    stopping = true;
    console.log('\nEncerrando os serviços iniciados por este comando…');
    await Promise.all([...children].map(child => new Promise(resolve => {
      if (!child.pid || child.exitCode !== null || child.signalCode) { resolve(); return; }
      child.once('close', resolve);
      if (process.platform === 'win32') {
        // Only terminate the process trees owned by this launcher. Reused services remain running.
        const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        const timeout = setTimeout(() => { killer.kill(); child.kill(); }, 2000);
        timeout.unref();
        killer.on('error', () => { clearTimeout(timeout); child.kill(); });
        killer.on('close', code => { clearTimeout(timeout); if (code !== 0) child.kill(); });
      } else {
        child.kill('SIGTERM');
        const timeout = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 4000);
        timeout.unref();
      }
    })));
    process.exitCode = code;
    finish();
  }
  const onSignal = () => { void stop(); };
  const onMessage = message => { if (message?.type === 'shutdown') void stop(); };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  if (process.send) process.on('message', onMessage);

  async function ensure(name, base, pathname, validate, start) {
    if (await probe(base, pathname, validate)) { console.log(`[${name}] Já está disponível em ${base}.`); return true; }
    if (stopping) return false;
    if (!localHost(base)) { console.warn(`[${name}] Serviço externo indisponível: ${base}`); return false; }
    const child = start();
    for (let attempt = 0; attempt < 30 && !stopping; attempt++) {
      if (child.launchFailed || child.exitCode !== null || child.signalCode) break;
      if (await probe(base, pathname, validate)) { console.log(`[${name}] Pronto em ${base}.`); return true; }
      await delay(250);
    }
    if (!stopping) console.warn(`[${name}] Ainda não ficou disponível. O sistema abrirá, mas as funções que dependem desse serviço não estarão prontas.`);
    return false;
  }

  try {
    console.log('Iniciando Niksen: sistema, API de gráficos e serviços de IA. Ctrl+C encerra os serviços deste comando.');
    const graphUrl = process.env.GRAFICOS_API_URL || 'http://127.0.0.1:8000';
    const ollamaHost = process.env.OLLAMA_HOST || 'http://127.0.0.1:11434';
    const ollamaUrl = ollamaHost.includes('://') ? ollamaHost : `http://${ollamaHost}`;
    const cache = path.join(runtimeDir, 'matplotlib');
    fs.mkdirSync(cache, { recursive: true });
    const graphPort = new URL(graphUrl).port || '8000';
    const wantOllama = (process.env.LLM_BACKEND || 'openai').trim().toLowerCase() === 'ollama';
    const [, modelOnline] = await Promise.all([
      ensure('gráficos', graphUrl, '/health', data => data.status === 'ok', () => launch('gráficos', pythonExecutable(), [
        '-m', 'uvicorn', 'api:app', '--app-dir', path.join(projectRoot, 'backend/upstream'), '--host', '127.0.0.1', '--port', graphPort,
      ], { ...process.env, MPLCONFIGDIR: cache })),
      wantOllama
        ? ensure('Ollama', ollamaUrl, '/api/tags', data => Array.isArray(data.models), () => launch('Ollama', ollamaCommand(), ['serve']))
        : Promise.resolve(false),
    ]);
    if (stopping) return;
    if (wantOllama) {
      if (modelOnline) {
        const model = process.env.OLLAMA_MODEL || 'hf.co/bartowski/Qwen_Qwen3-8B-GGUF:Q3_K_M';
        const installed = await probe(ollamaUrl, '/api/tags', data => data.models?.some(item => item.name === model || item.model === model));
        if (!installed) console.warn(`[IA] O modelo ainda precisa ser preparado uma vez: ollama pull ${model}`);
      } else {
        console.warn('[Agente 2] Ollama indisponível para análises textuais. O servidor do Agente 1 é configurado separadamente.');
      }
    }
    const rag = path.resolve(projectRoot, process.env.AGENT_WORKDIR || 'backend/upstream', 'BancoDados', 'chroma.sqlite3');
    if (!fs.existsSync(rag)) console.warn('[RAG] Base ainda não indexada. Execute npm.cmd run index-rag após resolver as dependências locais.');
    if(process.env.AGENT1_AUTO_START!=='0'&&((process.env.LLM_BACKEND||'openai')!=='ollama'||!!process.env.OPENAI_BASE_URL)){
      const runtime=agent1Runtime();
      const online=await probe(runtime.base.href,runtime.base.pathname.replace(/\/$/,'')+'/models',data=>Array.isArray(data.data));
      if(online)console.log('[Agente 1] Servidor compatível com OpenAI já está disponível.');
      else if(runtime.ready){launch('Bonsai',runtime.executable,runtime.args);console.log('[Agente 1] Carregando o Bonsai local. A primeira conversa estará disponível após o carregamento do modelo.');}
      else console.warn('[Agente 1] Configure o servidor local ou execute npm.cmd run install:agent1 para instalar o Bonsai.');
    }
    const development = args.includes('--dev');
    app = launch('sistema', process.execPath, [
      ...(development ? ['--watch', '--watch-preserve-output'] : []),
      path.join(projectRoot, 'frontend/server.mjs'), '--no-open', ...(development ? ['--dev'] : []),
    ]);
    await finished;
  } catch (error) {
    console.error(`Não foi possível iniciar a Niksen: ${error.message}`);
    await stop(1);
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    process.removeListener('message', onMessage);
    if (process.connected) process.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await runAll();
