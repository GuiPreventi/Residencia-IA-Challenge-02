import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

export async function openBrowser(url) {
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
