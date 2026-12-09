# Backend Niksen

## Acompanhamento individual

`GET /api/me/acompanhamento` lê somente `Avaliacao` e `Respostas` do usuário da sessão. Sem parâmetro, seleciona a avaliação mais recente por `Data, IdAvaliacao`. `?evaluation=ID` seleciona outro registro do mesmo usuário; IDs de terceiros retornam 404. A resposta contém scores gravados, contagem, opções de seleção e histórico, sem textos das respostas ou credenciais.

O BAT-12 usa três itens por dimensão: Exaustão, Distanciamento Mental, Prejuízo Cognitivo e Prejuízo Emocional, conforme os nomes do módulo fornecido. Para contar um item, é necessário haver pergunta distinta dentro da dimensão, resposta não vazia e nota inteira de 1 a 5. Duplicatas não completam a conversa. O campo `ItensFaltantes` também é respeitado: enquanto sinalizar pendências, a avaliação não é concluída. Scores parciais não são exibidos como resultados finais. Os scores completos são lidos do banco, sem recalcular ou inventar notas.

A API de gráficos recebe somente o histórico do titular, cronologicamente ordenado, até a avaliação selecionada, filtrando avaliações incompletas ou sem todos os scores. O envio usa `escopo=individual`. Com menos de duas medições, não chama o serviço e informa histórico insuficiente. Se a API falhar, o painel mantém os dados do banco e informa a indisponibilidade do gráfico. O gráfico individual usa a identidade verde e não inclui as faixas de referência coletiva. O fluxo de RH permanece separado.

Geração e exportação de análise individual exigem todos os itens e scores gravados. Avaliações incompletas retornam 409 antes de chamar o gráfico ou o Agente 2. Não há migração de schema nesta etapa.

O módulo Python `upstream/database.py` resolve `NIKSEN_DB_PATH` em relação à raiz do projeto, com padrão `.runtime/burnout_prototype.db`, igual ao backend web. Bancos antigos não são movidos automaticamente. Na integração web do Agente 1, o Node grava a avaliação autenticada nesse banco compartilhado. O acompanhamento verifica mudanças automaticamente enquanto estiver aberto. Consulte [AGENTE1.md](AGENTE1.md) para o fluxo do chat e a configuração do modelo.

A atualização usa `GET /api/me/acompanhamento/version`, autenticado e limitado aos dados do próprio titular, a cada 3 segundos. Dados iguais não causam redesenho. A consulta pausa quando a aba fica oculta e verifica novamente ao voltar. Ao sair do painel ou encerrar a sessão, o acompanhamento das mudanças é interrompido. A seleção explícita da avaliação é preservada; o seletor em uso não é substituído durante a interação. Falhas de conexão mantêm os dados visíveis e geram novas tentativas; erros de sessão encerram a atualização. Falhas no gráfico são reavaliadas a cada 30 segundos.

O backend reaproveita o gráfico por usuário e histórico idêntico durante 5 minutos, com limite de 100 entradas em memória. Requisições simultâneas reaproveitam a mesma geração. Alterações no histórico produzem outra chave e um gráfico novo. Falhas da API não são armazenadas no cache. Não há nova tabela ou migração do SQLite nesta melhoria.

Node serve a API e o front no mesmo endereço. O banco é SQLite com o schema fornecido em `database (2).py`, preservado em `upstream/database.py`. Requer Node 24.13+.

## Permissões

| Perfil | Acesso |
| --- | --- |
| Usuário | Somente suas avaliações e seu relatório individual |
| RH | Seu relatório e relatórios das equipes por data |
| ADM | Seu relatório, cadastro de usuários, equipes e alocação de membros; sem relatórios coletivos |

Não há cadastro público. ADM e RH são perfis separados. As permissões são verificadas no servidor, inclusive nos downloads. O último ADM ativo não pode ser desativado. Equipes excluídas são arquivadas e os membros ficam sem equipe; relatórios históricos são preservados. Usuários excluídos pela administração são desativados e suas sessões revogadas.

### Identificação por ID público

Nas equipes e nos relatórios, todas as contas aparecem somente pelo `PublicId`, como `NKS-` seguido de 32 caracteres hexadecimais. É um identificador aleatório e permanente, sem derivação do e-mail ou do número sequencial interno. Contas já existentes recebem um ID automaticamente na migração. As contas novas o recebem no cadastro; a alocação em equipes e a edição administrativa usam esse ID. O próprio e-mail pode ser consultado na tela Perfil, exclusivamente pelo titular.

Login, sessão e listagem administrativa não devolvem e-mail, senha, hash ou ID sequencial de usuário. O e-mail é digitado no login e no formulário de criação de acesso e pode ser consultado pelo próprio titular na tela Perfil. A senha aleatória fica no servidor e é enviada ao destinatário; o ADM recebe apenas a confirmação de geração, sem visualizar a senha. Os dados do formulário são limpos após o cadastro concluído.

`GET /api/me/profile` retorna somente o perfil da sessão autenticada, com seu e-mail decifrado, ID público, função de acesso e nome da equipe. Não aceita um usuário-alvo nem devolve senhas ou hashes. Essa é a única resposta que permite o e-mail em claro; o banco continua cifrado. A tela Perfil mostra essas informações e contém a opção Alterar senha. Novas contas com senha temporária abrem o Perfil com o formulário de troca já expandido, sem liberar os demais recursos antes da troca.

O próprio usuário vê seu ID no perfil e no relatório individual. O RH vê uma lista de IDs de quem participou do ciclo, junto dos indicadores agregados, sem associação entre um ID e scores ou análises individuais. Essa lista é congelada no snapshot, inclusive nas exportações HTML/PDF. Relatórios anteriores sem essa lista informam a ausência; os IDs atuais da equipe não são usados para reconstruir participantes históricos.

O ID é um pseudônimo. A associação com a credencial continua no banco protegido por acesso e criptografia; não se trata de anonimização irreversível. Textos de relatórios antigos também passam por projeção dos campos permitidos e ocultação de e-mails antes de serem enviados à interface ou exportados.

## Proteção de acesso

- Senha aleatória com 18 bytes de aleatoriedade criptográfica. O rascunho é vinculado ao ADM e ao e-mail, expira em cinco minutos e não aceita senha arbitrária enviada pelo cliente.
- Senhas no banco: scrypt com salt aleatório, N=131072, r=8, p=1. Não são criptografia reversível.
- E-mails: AES-256-GCM e índice HMAC-SHA256 para busca. Snapshots completos dos relatórios também são cifrados.
- Chave: `NIKSEN_MASTER_KEY` ou `.runtime/key.hex`, fora do Git. Preserve essa chave nos backups; perdê-la impede decifrar e-mails e snapshots. Em produção, forneça a chave por um gerenciador de segredos.
- O SQLite inteiro não é criptografado. Os campos das tabelas clínicas originais mantêm o formato do schema fornecido. Proteja o volume e os backups e restrinja o acesso ao arquivo.
- Sessões: tokens aleatórios, apenas SHA-256 no banco, expiração de 8 horas, cookies HttpOnly/SameSite=Strict, proteção CSRF e conferência da origem. Use HTTPS e `COOKIE_SECURE=1` em produção. Login tem limitação de tentativas por IP.
- Cadastro reserva uma conta inativa, envia o e-mail e ativa após aceitação SMTP. Falha remove a reserva e retorna erro. Aceitação SMTP não garante entrega na caixa de entrada; uma interrupção entre envio e ativação pode exigir intervenção do ADM.
- Novas contas devem trocar a senha no primeiro acesso. As três contas locais de teste não exigem essa troca e o seed não envia e-mails.

## Google

### Recuperação de senha

No login, **Esqueci minha senha** solicita o e-mail de acesso. `POST /api/password/recover` retorna a mesma mensagem para contas ativas, desativadas ou inexistentes. O envio é processado em segundo plano; erros SMTP aparecem no terminal apenas como códigos seguros. A mensagem da tela não garante entrega. Falhas de envio removem o link pendente e preservam a senha atual.

O e-mail contém um link de confirmação, válido por 30 minutos. A pessoa abre o link e informa e confirma uma nova senha de 12 a 256 caracteres. `POST /api/password/reset` exige esse token e a confirmação correspondente. A troca consome todos os links da conta, encerra todas as sessões e exige um novo login. Uma troca de senha por outro fluxo também invalida os links anteriores pela versão da senha. Não há login automático.

A migração automática acrescenta `RecuperacaoSenha`, para guardar apenas o hash do token, validade, estado e versão da senha, e `LimiteRecuperacao`, para persistir limites por IP e e-mail com chaves HMAC. São permitidas até 5 solicitações por IP e 3 por endereço a cada 15 minutos, e 10 tentativas de confirmação por IP nesse intervalo. Não são armazenados e-mails ou tokens em claro nessas tabelas.

Configure `APP_URL` com a URL pela qual o destinatário acessa o sistema. No servidor local, se estiver vazia, a porta efetivamente utilizada é preenchida em memória na inicialização. Links para `127.0.0.1` devem ser abertos no mesmo computador que executa o projeto. Em hospedagem, use a URL HTTPS pública e a configuração SMTP já existente. O link não é derivado do cabeçalho Host. O token viaja no fragmento da URL, é removido da barra de endereço após a leitura e não fica no armazenamento do navegador.

Referência: [recuperação de senha da OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html).

Copie `.env.example` para `.env` na raiz. Preencha `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `CORPORATE_DOMAINS` e `APP_URL`. Padrão: `smtp.gmail.com:465`, TLS. Use uma senha de aplicativo autorizada pela política da conta, não a senha normal. Se a organização exigir OAuth/relay, esse mecanismo precisa ser configurado antes do envio.

Fontes: [SMTP do Gmail](https://developers.google.com/workspace/gmail/imap/imap-smtp), [senhas de aplicativo](https://support.google.com/accounts/answer/185833).

A senha de aplicativo do Gmail pode ser colada com os espaços entre os grupos; o envio remove esses separadores automaticamente, sem alterar o `.env`. Senhas de outros provedores são preservadas. Reinicie o comando `npm.cmd run dev` depois de editar o `.env`.

Para testar a conexão TLS e a autenticação sem enviar mensagens nem criar usuários, execute `npm.cmd run mail:check` em um PowerShell normal na raiz do projeto. O resultado diferencia configuração ausente, autenticação recusada, DNS e falha de conexão sem exibir senhas. Se falhar apenas no ambiente Codex, repita no terminal normal antes de concluir que há bloqueio na rede. O teste não confirma entrega na caixa de entrada; o Gmail ainda precisa aceitar a mensagem no cadastro.

O diagnóstico testa DNS e acesso TCP às portas 465 (TLS direto) e 587 (STARTTLS) do Gmail. Somente portas acessíveis passam pelo teste de TLS e autenticação, sempre com validação de certificado. Se a porta alternativa funcionar, o comando indica o valor de `SMTP_PORT` a ajustar; não altera o `.env` nem tenta reenviar mensagens automaticamente. Erros de certificado são identificados como TLS, com códigos seguros, sem exibir respostas SMTP ou dados de autenticação. Se nenhuma porta responder também no terminal normal, repita o teste em outra rede para distinguir uma restrição da rede de uma restrição no computador.

Durante o cadastro, o formulário mostra que está enviando. Em caso de falha, o aviso aparece junto aos botões com o motivo e a conta inativa é removida. Gere outra senha antes de repetir. Sucesso limpa o formulário somente depois da aceitação pelo servidor SMTP.

## Mudanças no SQLite

As migrações aditivas são executadas na inicialização:

- `Usuario.IsADM`: separa administração de RH.
- `Usuario.LoginHash`: permite buscar o e-mail cifrado.
- `Usuario.PublicId`, índice único e triggers: identificador público persistente para cada conta, incluindo as legadas, sem revelar e-mail ou chave sequencial. O trigger de imutabilidade impede alterações após a atribuição.
- `Usuario.Ativo` e `TrocarSenha`: desativação e troca da senha temporária.
- `Equipe.Ativa`: arquivamento sem apagar o histórico.
- `Avaliacao.ItensFaltantes`: garante a coluna já prevista pelo módulo fornecido.
- `Avaliacao.IdEquipeColeta` e trigger: preservam a equipe da avaliação após transferências. Avaliações antigas recebem a equipe atual na primeira migração, pois o schema antigo não registra transferências históricas.
- `SessaoWeb`: sessões e expiração.
- `RelatorioSnapshot`: snapshot cifrado, período semanal, gráfico e fontes; também vincula análise individual à avaliação.
- `WebMigracao` e índices: controle de migração e busca.

Logins e senhas em texto claro do protótipo são convertidos na inicialização, preservando o acesso e exigindo troca da senha. Antes de usar um banco existente, mantenha backup e preserve a chave. O Agente 1 deve apontar para o mesmo arquivo de `NIKSEN_DB_PATH`; novos usuários devem ser cadastrados pela API, pois `criar_usuario` no módulo legado não aplica a proteção web.

## Análises e exportação

RH navega por equipe → datas → análise. A geração é manual; nenhum agendamento foi criado. A data escolhida define a semana de segunda-feira a domingo. Entram apenas avaliações com data completa (`AAAA-MM-DD`, opcionalmente com horário). Valores mensais ou trimestrais não são convertidos em semanas. Cada colaborador entra uma vez, pela última avaliação da semana; RH e ADM não entram na média coletiva. São necessários cinco participantes com score. Médias e erro padrão seguem o módulo fornecido.

O backend chama a API real `POST /graficos/evolucao-score` antes do Agente 2. O gráfico é salvo no snapshot; menos de duas medições resulta em ausência de gráfico. Falhas não geram dados ou análises fictícias.

`bridge.py` usa o Agente 2 e o RAG consultados no GitHub. É necessário Ollama, o modelo do projeto e a base `BancoDados` indexada. `AGENT_WORKDIR` aponta para a pasta que contém essa base. Instale as dependências do RAG com `.venv/Scripts/python.exe -m pip install -r backend/requirements-rag.txt`. Sem referências relevantes, a geração retorna erro explícito.

PDF e HTML usam os templates originais Jinja2/WeasyPrint. O RH recebe somente os blocos 0 e 1, acrescidos da lista de IDs, sem os blocos individuais. O usuário recebe o modelo individual apenas com seus dados e ID público. Relatórios legados sem snapshot não são expostos como relatórios semanais seguros; a interface informa a limitação.

No Windows, as DLLs do PDF podem ser instaladas com `.venv/Scripts/python.exe backend/upstream/instalar_bibliotecas_pdf.py`, o instalador existente no repositório. Os arquivos ficam no diretório local ignorado pelo Git. Não é necessária instalação global.

O chat do Agente 1 foi integrado ao login e ao banco compartilhado. A implementação, os testes e as limitações da inferência local estão documentados em [AGENTE1.md](AGENTE1.md).

### Verificação neste computador

Os testes de permissões, login, troca de senha, CRUD e snapshots passaram. A API real devolveu um PNG válido; os dois templates originais geraram PDFs válidos. ADM, RH e usuário foram testados em navegador, incluindo layout móvel e logout.

Os sete documentos de `C:\Users\guipr\Downloads\aqui` foram preservados em `backend/knowledge`, junto ao código de ingestão fornecido. Execute `npm.cmd run index-rag` para montar `backend/upstream/BancoDados`.

A indexação foi tentada, mas o Controle de Aplicativos do Windows bloqueou uma DLL do NumPy (`_sfc64`). Não foi alterada nenhuma política de segurança. A base permanece pendente de indexação em um ambiente autorizado. Ollama também não estava disponível. Por isso, não houve validação de análise textual real; os testes de geração usam respostas isoladas de teste e nenhum dado de saúde fictício foi colocado no banco da aplicação.

O envio real pelo Google depende do remetente, domínio e credencial no `.env`; foram testados o contrato de envio e a falha segura, sem enviar mensagens externas nesta implementação.

## Endpoints

| Rota | Acesso |
| --- | --- |
| `POST /api/login`, `GET /api/session`, `POST /api/logout` | Sessão |
| `POST /api/password` | Próprio usuário |
| `GET /api/me/profile` | Somente o titular da sessão; inclui o próprio e-mail |
| `GET/POST /api/admin/teams`, `PUT/DELETE /api/admin/teams/:id` | ADM |
| `GET/POST /api/admin/users`, `PUT/DELETE /api/admin/users/:id` | ADM |
| `POST /api/admin/password` | ADM; geração de rascunho de senha |
| `GET /api/rh/teams`, `GET/POST /api/rh/teams/:id/reports` | RH |
| `GET /api/rh/reports/:id`, `/:id/pdf`, `/:id/html` | RH |
| `GET /api/me/evaluations`, `GET /api/me/evaluations/:id` | Dono dos dados |
| `POST /api/me/evaluations/:id/generate`, `GET .../:id/pdf`, `GET .../:id/html` | Dono dos dados |

## Fontes do repositório

O `main` contém documentação; a implementação estava nos branches. As cópias de referência ficam em `backend/upstream`, com prompts preservados.

- [README](https://github.com/GuiPreventi/Residencia-IA-Challenge-02/blob/94daf168145eec128a38a816bd1c41cdf3be2dbe/README.md).
- Branch `comunicação-agentes`, commit `9bd8e3763647215dce6175a93e2e52084ce49c13`: [Agente 2/template coletivo](https://github.com/GuiPreventi/Residencia-IA-Challenge-02/blob/9bd8e3763647215dce6175a93e2e52084ce49c13/criaDoc.py), [template individual](https://github.com/GuiPreventi/Residencia-IA-Challenge-02/blob/9bd8e3763647215dce6175a93e2e52084ce49c13/relatorio_individual.py), API, cliente e instalador de PDF.
- [RAG](https://github.com/GuiPreventi/Residencia-IA-Challenge-02/blob/88a4068abfbfa4227dae5ec31f5cbe9c00db5de3/rag.py), branch `Integração-Dois-Agentes`.
- Schema: arquivo `database (2).py` anexado pelo usuário.
