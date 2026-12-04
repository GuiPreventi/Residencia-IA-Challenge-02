import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, unlink, rmdir, stat, utimes } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { projectRoot } from '../config.mjs';

async function serve(handler) {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

test('Comando único recarrega o backend, reutiliza serviços e encerra apenas os processos próprios', { timeout: 30000 }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'niksen-launcher-'));
  const graph = await serve((_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end('{"status":"ok"}'); });
  const ollama = await serve((_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end('{"models":[{"name":"fixture-model"}]}'); });
  const freePort = await serve((_req, res) => res.end());
  const port = new URL(freePort.url).port;
  await new Promise(resolve => freePort.server.close(resolve));
  let output = '';
  const child = spawn(process.execPath, ['backend/run-all.mjs', '--dev', '--no-open'], {
    cwd: projectRoot, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, AGENT1_AUTO_START:'0', PORT: port, GRAFICOS_API_URL: graph.url, OLLAMA_HOST: ollama.url, OLLAMA_MODEL: 'fixture-model',
      PYTHON_EXECUTABLE: 'must-not-be-started', OLLAMA_EXECUTABLE: 'must-not-be-started', NIKSEN_DB_PATH: path.join(directory, 'test.db') },
  });
  const exited = new Promise(resolve => child.once('exit', resolve));
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  try {
    const deadline = Date.now() + 10000;
    while (!/Niksen: http:\/\//.test(output) && Date.now() < deadline && child.exitCode === null) await new Promise(resolve => setTimeout(resolve, 100));
    assert.match(output, /Niksen: http:\/\//, output);
    const appUrl = output.match(/Niksen: (http:\/\/[^\s]+)/)[1];
    const response = await fetch(appUrl);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /live-reload.js/);
    assert.equal(output.includes('must-not-be-started'), false);
    // Trigger an imported backend change without changing the source contents.
    const source = path.join(projectRoot, 'backend/api.mjs');
    const timestamps = await stat(source);
    const countStarts = () => (output.match(/Niksen: http:\/\//g) || []).length;
    const initialStarts = countStarts();
    try {
      const changed = new Date(timestamps.mtimeMs + 1000);
      await utimes(source, timestamps.atime, changed);
      const restartDeadline = Date.now() + 10000;
      while (countStarts() === initialStarts && Date.now() < restartDeadline && child.exitCode === null) await new Promise(resolve => setTimeout(resolve, 100));
      assert.ok(countStarts() > initialStarts, `O backend não reiniciou após salvar: ${output}`);
      assert.equal((await fetch(appUrl)).status, 200);
      assert.equal(output.includes('Abertura solicitada ao navegador'), false);
    } finally {
      // Shut down before restoring timestamps, which also emits a watch event.
      if (child.connected) child.send({ type: 'shutdown' });
      await exited;
      await utimes(source, timestamps.atime, timestamps.mtime);
    }
    assert.equal(await exited, 0);
    await assert.rejects(fetch(appUrl, { signal: AbortSignal.timeout(1000) }));
    assert.equal((await fetch(graph.url)).status, 200);
    assert.equal((await fetch(ollama.url)).status, 200);
  } finally {
    if (child.exitCode === null && !child.signalCode) { if (child.connected) child.send({ type: 'shutdown' }); else child.kill('SIGTERM'); await exited; }
    await Promise.all([new Promise(resolve => graph.server.close(resolve)), new Promise(resolve => ollama.server.close(resolve))]);
    for (const filename of ['test.db', 'test.db-wal', 'test.db-shm']) await unlink(path.join(directory, filename)).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await rmdir(directory);
  }
});
