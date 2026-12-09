import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
try { process.loadEnvFile(path.join(projectRoot, '.env')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
export const runtimeDir = path.join(projectRoot, '.runtime');
fs.mkdirSync(runtimeDir, { recursive: true, mode: 0o700 });
export const dbPath = path.resolve(projectRoot, process.env.NIKSEN_DB_PATH || '.runtime/burnout_prototype.db');
export function pythonExecutable() {
  if (process.env.PYTHON_EXECUTABLE) return process.env.PYTHON_EXECUTABLE;
  const local = path.join(projectRoot, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  if (fs.existsSync(local)) return local;
  return process.platform === 'win32' ? 'py' : 'python3';
}
