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

`npm.cmd run dev` inicia o sistema, a API de gráficos e o Ollama em um único terminal e abre o navegador. Serviços já disponíveis são reutilizados. Ctrl+C encerra apenas os processos que esse comando iniciou. Também funciona dentro de `frontend`.

O servidor tenta a próxima porta se necessário. No comando `npm.cmd run dev`, alterações na API reiniciam o backend e atualizam a página; mudanças no frontend também atualizam o navegador. O navegador abre somente uma vez, mesmo após reiniciar o backend. Use `-- --no-open` para iniciar sem abrir o navegador. Para iniciar apenas o servidor web, use `npm.cmd run dev:web` (nesse comando isolado, reinicie manualmente após mudar o backend). A API também pode ser iniciada isoladamente com `npm.cmd run graphs`.

O comando não instala programas, baixa modelos ou refaz a base RAG automaticamente. Se faltarem Ollama, modelo ou índice, o terminal informa a pendência e mantém login e administração disponíveis.

Para análises textuais reais, configure Ollama e a base RAG do grupo, conforme [documentação do backend](backend/README.md). Falhas são informadas; não são geradas análises fictícias.

Os sete documentos fornecidos pelo grupo estão em `backend/knowledge`. Para indexá-los com o código de ingestão original:

```powershell
.venv/Scripts/python.exe -m pip install -r backend/requirements-rag.txt
npm.cmd run index-rag
```

## Contas locais de teste

`npm.cmd run seed` cria ADM, RH e usuário padrão com senhas aleatórias. As credenciais ficam em `.runtime/test-logins.txt`, ignorado pelo Git. O seed não envia e-mails, não adiciona avaliações ou equipes e não altera contas já existentes. Se já houver um ADM ativo, a conta administrativa de teste não será criada novamente.

## Perfis

- **ADM:** cadastro de acessos por e-mail, equipes e alocação de membros; sem relatórios coletivos.
- **RH:** equipes, análises por data, geração manual semanal e exportação.
- **Todos:** somente seus próprios relatórios e troca de senha.

Não há cadastro público ou entrada demonstrativa que burle o login. Cadastros administrativos exigem envio SMTP. E-mails são cifrados e senhas usam scrypt. Novos acessos exigem troca de senha no primeiro login, exceto as contas locais de teste.

Nas equipes e nos relatórios, as contas são identificadas por IDs aleatórios persistentes. E-mails e senhas não são devolvidos nos dados de sessão ou na lista de usuários. Cada pessoa pode consultar o próprio e-mail na tela **Perfil**, junto de seu ID, perfil de acesso e equipe, e abrir a opção **Alterar senha**. O RH consulta indicadores agregados, a lista de IDs dos participantes e, no bloco de explicabilidade, a pergunta, a resposta, a nota e a justificativa do Agente 1 de cada participante, identificado apenas pelo ID.

## Painel de análise do usuário

A tela **Acompanhamento** consulta as avaliações do usuário autenticado salvas pelo Agente 1: score geral do BAT, itens respondidos e as quatro dimensões da escuta. Permite selecionar a avaliação e atualiza automaticamente os dados a cada 3 segundos enquanto a aba estiver visível, sem botão de atualização ou números ilustrativos.

O gráfico usa a API Python real, com histórico individual em ordem temporal e apenas avaliações completas até a seleção. Precisa de duas medições. Se houver respostas pendentes, o painel avisa para terminar a conversa e oculta os scores da avaliação incompleta. A geração e a exportação da análise também são bloqueadas no backend. O Agente 1 registra a coleta no banco compartilhado ao finalizar; itens pulados podem ser retomados enquanto a conversa estiver disponível em memória. Detalhes em [backend/AGENTE1.md](backend/AGENTE1.md).

## Branches

Cada etapa de desenvolvimento deve ter sua própria branch, com commits separados por mudanças coerentes. Ajustes da mesma etapa continuam na branch correspondente; ao mudar de etapa, crie outra branch. As instruções para manter esse fluxo estão em [AGENTS.md](AGENTS.md).

- `inicio-front`: interface e apresentação interativa.
- `backend/login-permissoes`: login, sessões, usuários e equipes; baseada no front.
- `backend/relatorios`: análises, API de gráficos e exportação; baseada na branch de login.
- `infra/inicializacao-unificada`: comando único para iniciar o sistema e os serviços.
- `privacy/identificadores-usuarios`: IDs públicos, remoção de credenciais da interface e lista de participantes nos relatórios coletivos.
- `ui/perfil-conta`: informações da própria conta e alteração de senha na tela Perfil.
- `ui/painel-analise-usuario`: modelo visual do painel pessoal; integração dos resultados em uma próxima etapa.

## Verificação

```powershell
npm.cmd run check
npm.cmd test
```

Endpoints, alterações no SQLite, fontes e pré-requisitos: [backend/README.md](backend/README.md).

### Chat com o Agente 1

A opção **Conversa** começa em uma tela centralizada com o símbolo da Niksen e o botão **Iniciar**. O botão abre o termo completo, com confirmações separadas de leitura e aceitação. Somente após as duas confirmações o sistema chama o Agente 1, que envia a primeira mensagem. A tela inicial não tem campo de mensagem nem sugestões. Fechar ou recusar o termo não inicia a coleta; uma nova conversa exige um novo aceite.

O chat usa o coletor BAT-12 da branch `feat/bonsai-e-relatorio-individual`, com envio de mensagens, encerramento e retomada de itens pulados. Usuário e equipe vêm da sessão autenticada. Os resultados são salvos no SQLite e aparecem no Acompanhamento. A transcrição completa fica somente em memória; no banco ficam perguntas BAT canônicas, notas e scores e, para a explicabilidade, a pergunta feita pelo Agente 1, a resposta da pessoa e a justificativa de cada item, criptografadas.

O texto do termo web fica em [frontend/chat-consent.js](frontend/chat-consent.js), baseado no termo original do Agente 1 e adaptado ao acesso autenticado, ao histórico datado e aos relatórios individuais existentes. O documento original do coletor permanece em `backend/agent1_source/agente1.py`.

Para validar esse fluxo no navegador, execute `npm.cmd run test:chat-ui`. É necessário ter Chrome/Chromium e o ambiente Python do Agente 1 instalados. Se o navegador estiver em outro caminho, configure `CHROME_PATH`. O teste usa um banco temporário, o coletor Python original e um modelo controlado local, sem enviar e-mails ou alterar contas reais. Capturas de desktop, celular, termo e início da conversa ficam em `.runtime/chat-*.png`. Essa verificação não valida a qualidade das respostas do Bonsai real.

O modelo padrão é Bonsai 2.5 27B em servidor local compatível com OpenAI. No Windows x64, `npm.cmd run install:agent1` instala os arquivos oficiais em `.runtime` e confere SHA-256. `npm.cmd run dev` inicia o modelo instalado automaticamente; `npm.cmd run agent1` inicia somente o servidor de IA. Não há download automático na inicialização. Em CPU com pouca memória livre, a primeira resposta pode ser muito lenta. Configuração, testes e limitações em [backend/AGENTE1.md](backend/AGENTE1.md).
