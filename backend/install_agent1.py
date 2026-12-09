"""Install the official portable CPU llama.cpp and Bonsai model under .runtime only."""
import hashlib
import os
from pathlib import Path
import subprocess
import time
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parent.parent
RUNTIME = ROOT / '.runtime'
SERVER_URL = 'https://github.com/ggml-org/llama.cpp/releases/download/b12774/llama-b12774-bin-win-cpu-x64.zip'
SERVER_SHA = '44b70b20f3374eec3d16a002beceefef33cc3565678caeb3eea5f6cacba61836'
MODEL_NAME = 'Ternary-Bonsai-2.5-27B-Q2_0.gguf'
MODEL_URL = f'https://huggingface.co/prism-ml/Ternary-Bonsai-2.5-27B-GGUF/resolve/main/{MODEL_NAME}'
MODEL_SHA = '84496171ca79d4d33fb45612a2afd8303ec494baf916281023b7dc9cb3b3b9fa'

def digest(file):
    with file.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()

def download(url, target, expected):
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists() and digest(target) == expected:
        print(f'Verificado: {target.name}', flush=True)
        return
    partial = target.with_suffix(target.suffix + '.partial')
    for attempt in range(3):
        try:
            offset = partial.stat().st_size if partial.exists() else 0
            request = urllib.request.Request(url, headers={'User-Agent':'Niksen-local-installer', **({'Range':f'bytes={offset}-'} if offset else {})})
            with urllib.request.urlopen(request, timeout=60) as response:
                append = offset and response.status == 206
                total = offset if append else 0
                checkpoint = time.monotonic()
                with partial.open('ab' if append else 'wb') as output:
                    while chunk := response.read(1024*1024):
                        output.write(chunk)
                        total += len(chunk)
                        if time.monotonic()-checkpoint >= 20:
                            print(f'{target.name}: {total/1e9:.2f} GB baixados', flush=True)
                            checkpoint = time.monotonic()
            if digest(partial) != expected:
                raise RuntimeError('O SHA-256 não corresponde ao arquivo oficial. O arquivo não será executado.')
            partial.replace(target)
            print(f'Baixado e verificado: {target.name}', flush=True)
            return
        except Exception:
            if attempt == 2:
                raise
            time.sleep(2)

def main():
    if os.name != 'nt':
        raise SystemExit('Este instalador portátil é para Windows x64. Configure LLAMA_SERVER_EXECUTABLE e AGENT1_MODEL_PATH no seu sistema.')
    archive = RUNTIME / 'downloads' / 'llama-b12774-win-cpu-x64.zip'
    download(SERVER_URL, archive, SERVER_SHA)
    destination = RUNTIME / 'llama'
    destination.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(archive) as bundle:
        for entry in bundle.infolist():
            if not (destination / entry.filename).resolve().is_relative_to(destination.resolve()):
                raise RuntimeError('Caminho inválido no pacote.')
        bundle.extractall(destination)
    executable = next(destination.rglob('llama-server.exe'))
    subprocess.run([str(executable),'--version'], check=True, timeout=30, creationflags=subprocess.CREATE_NO_WINDOW)
    download(MODEL_URL, RUNTIME/'models'/MODEL_NAME, MODEL_SHA)
    print('Servidor e modelo instalados em .runtime. Execute npm.cmd run dev.', flush=True)

if __name__ == '__main__':
    main()
