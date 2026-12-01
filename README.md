# Niksen · Front e backend

Login real, administração de usuários/equipes e relatórios protegidos por perfil, usando SQLite e os agentes consultados no GitHub.

## Executar

Requer Node.js 24.13+ e Python 3.10+. O instalador de bibliotecas de PDF no Windows requer Python 3.14+.

```powershell
npm.cmd install
python -m venv .venv
.venv/Scripts/python.exe -m pip install -r backend/requirements.txt
```

Não recrie `.venv` se ela já existe. As dependências básicas e o runtime local de PDF foram instalados no ambiente desta implementação.

Copie `.env.example` para `.env` e configure o remetente Google e os domínios corporativos permitidos. Não versione credenciais.

```powershell
npm.cmd run seed
npm.cmd run dev
```

O navegador abre no endereço do terminal. O servidor tenta a próxima porta se necessário. A recarga automática fica ativa no modo `dev`; use `-- --no-open` para iniciar sem abrir o navegador. `npm.cmd run dev` também funciona dentro de `frontend`.

Em outro terminal, inicie a API de gráficos original:

```powershell
npm.cmd run graphs
```

Para análises textuais reais, configure Ollama e a base RAG do grupo, conforme [documentação do backend](backend/README.md). Falhas são informadas; não são geradas análises fictícias.

Os sete documentos fornecidos pelo grupo estão em `backend/knowledge`. Para indexá-los com o código de ingestão original:

```powershell
.venv/Scripts/python.exe -m pip install -r backend/requirements-rag.txt
npm.cmd run index-rag
```

## Contas locais de teste

`npm.cmd run seed` cria ADM, RH e usuário padrão com senhas aleatórias. As credenciais ficam em `.runtime/test-logins.txt`, ignorado pelo Git. O seed não envia e-mails, não adiciona avaliações ou equipes e não altera contas já existentes.

## Perfis

- **ADM:** cadastro de acessos por e-mail, equipes e alocação de membros; sem relatórios coletivos.
- **RH:** equipes, análises por data, geração manual semanal e exportação.
- **Todos:** somente seus próprios relatórios e troca de senha.

Não há cadastro público ou entrada demonstrativa que burle o login. Cadastros administrativos exigem envio SMTP. E-mails são cifrados e senhas usam scrypt. Novos acessos exigem troca de senha no primeiro login, exceto as contas locais de teste.

## Branches

- `inicio-front`: interface e apresentação interativa.
- `backend/login-permissoes`: login, sessões, usuários e equipes; baseada no front.
- `backend/relatorios`: análises, API de gráficos e exportação; baseada na branch de login.

## Verificação

```powershell
npm.cmd run check
npm.cmd test
```

Endpoints, alterações no SQLite, fontes e pré-requisitos: [backend/README.md](backend/README.md).
