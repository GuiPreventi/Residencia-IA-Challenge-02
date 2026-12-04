# Integração do Agente 1

Referência: branch [feat/bonsai-e-relatorio-individual](https://github.com/GuiPreventi/Residencia-IA-Challenge-02/tree/feat/bonsai-e-relatorio-individual), revisão `f731cd2861c42b037a987e78f7c7c1d29b1b39e2`. Os arquivos originais estão em `agent1_source`, com origem documentada em `PROVENANCE.md`.

## Fluxo web

1. O titular faz login e abre Conversa, onde vê apenas o símbolo da Niksen e **Iniciar**. O clique apresenta o termo completo de `frontend/chat-consent.js`. É obrigatório marcar a leitura e a aceitação antes de qualquer chamada do modelo. A transição mostra a preparação da primeira mensagem; o Agente 1 abre a conversa, sem enviar uma mensagem artificial em nome do titular. Recusar ou fechar o termo mantém a tela inicial.
2. O backend inicia um processo Python com `ConversaColeta` e `Sessao` originais, incluindo prompts, avaliador dedicado, ferramentas e travas. O processo não recebe a credencial do usuário, a chave do banco nem o SMTP.
3. A equipe e o ID público são definidos pela sessão. O coletor web não cria usuários anônimos adicionais nem permite criar ou escolher equipes.
4. Ao terminar a coleta, o Python devolve somente os códigos de item e notas validados. O Node valida o catálogo e grava na mesma transação `Avaliacao`, `Respostas` e a associação com a conversa do titular.
5. O Acompanhamento lê a avaliação normalmente. Itens pulados produzem uma avaliação incompleta, com score geral e pilares finais nulos. Retomar itens pendentes atualiza a mesma avaliação ao concluir os 12, sem criar outra avaliação para a retomada.

No banco, a resposta de cada item é a frequência padronizada (Nunca a Sempre), a pergunta é o enunciado BAT canônico e a justificativa identifica o item validado. A transcrição e as citações livres do modelo não são persistidas. Médias e erros padrão seguem a fórmula estatística do coletor original. A data é ISO no fuso de São Paulo para compatibilidade com o histórico e os ciclos semanais do RH.

## Modelo local

Padrão: Bonsai 2.5 27B Q2_0, alias `bonsai`, em `http://127.0.0.1:8080/v1`. O instalador usa os arquivos oficiais do [modelo Prism](https://huggingface.co/prism-ml/Ternary-Bonsai-2.5-27B-GGUF) e do [llama.cpp](https://github.com/ggml-org/llama.cpp/releases/tag/b12774), com SHA-256 fixado no código.

```powershell
npm.cmd run install:agent1
npm.cmd run dev
```

`npm.cmd run agent1` inicia somente o modelo. O comando unificado reutiliza um servidor já disponível e encerra apenas os serviços que iniciou. Os arquivos GGUF e binários ficam em `.runtime`, fora do Git. Não há chave de API OpenAI ou serviço de nuvem necessário para o padrão local.

Variáveis opcionais: `LLM_BACKEND`, `OPENAI_BASE_URL`, `LOCAL_MODEL`, `LLAMA_SERVER_EXECUTABLE`, `AGENT1_MODEL_PATH`, `CONTEXTO_LOCAL`, `AGENT1_AUTO_START` e `AGENT1_TIMEOUT_SECONDS`. O contexto do servidor portátil é 12288 por padrão; ajuste ao hardware e às conversas. O limite por turno é 900 segundos, configurável entre 30 e 3600. O processo é encerrado quando o limite é atingido, sem inventar resposta ou score.

O código original também suporta Ollama, mas a configuração escolhida para este projeto continua sendo Bonsai 27B. Para usar a alternativa explicitamente, configure `LLM_BACKEND=ollama`, `OPENAI_BASE_URL=` vazio, `OLLAMA_URL` e `LOCAL_MODEL` com o modelo instalado. O orquestrador de relatórios do Agente 2 continua separado desta integração.

## Segurança e ciclo de vida

- Nova tabela `ConversaAgente1`: proprietário, equipe no início, estado, versão, avaliação associada e data do consentimento/atualização. Sem transcrição, e-mail ou senha nessa tabela.
- Endpoints autenticados e protegidos por CSRF: `GET /api/me/chat`, `POST /api/me/chat/start`, `POST /api/me/chat/:id/messages`, `POST /api/me/chat/:id/cancel`, `POST /api/me/chat/:id/resume`.
- `consent: true` é obrigatório para iniciar. O POST de mensagem exige `message` (até 800 caracteres) e `turn`, devolvido pela resposta anterior. Repetir o mesmo último turno não aciona o modelo nem duplica a gravação.
- Há apenas um turno em andamento por conversa e uma conversa ativa por usuário. Limite de 10 conversas com processos ativos; o modelo portátil atende um pedido de inferência por vez.
- Cancelamento e encerramento de sessão interrompem o processo. A autenticação é reconferida antes de persistir uma resposta tardia. Dados de outra conta não podem ser acessados pelo ID da conversa.
- Cancelar uma avaliação incompleta em andamento descarta o resultado parcial; avaliações já completas são preservadas. O protocolo de risco original encerra a coleta e não grava novos resultados.
- Conversas sem atividade expiram após 30 minutos; reiniciar o servidor descarta os estados voláteis. Resultados concluídos permanecem no SQLite. A retomada de itens pulados exige o processo original ainda disponível.
- Não há fallback com respostas fixas em produção. Logs do coletor e do servidor portátil não registram conteúdo do chat.

## Validação e limite deste computador

Testes automatizados verificam consentimento, propriedade, CSRF, catálogo original, notas inválidas, idempotência, retomada e cancelamento durante um turno. A verificação no navegador usa o coletor Python real com um servidor de modelo controlado: os 12 itens passam pelas ferramentas originais, são persistidos em uma base isolada e aparecem no Acompanhamento. Esses testes não equivalem à validação da qualidade clínica do modelo.

`npm.cmd run test:chat-ui` reproduz a verificação da entrada e do consentimento no Chrome/Chromium. Cobre os dois aceites obrigatórios, recusa e fechamento, teclado e foco, tamanhos de tela, movimento reduzido, falha no início, envio duplicado, navegação durante o carregamento, primeira fala do agente, conclusão dos 12 itens e nova conversa com novo aceite. O banco e o perfil do navegador são temporários; portas de teste são escolhidas dinamicamente. O teste usa as dependências Python do coletor e não acessa o modelo Bonsai em execução.

Neste computador, o Bonsai padrão foi baixado, conferido por hash, carregado e respondeu aos endpoints de saúde e modelos. A primeira inferência completa do coletor excedeu cinco minutos em CPU com aproximadamente 15 GB de RAM total. A validação de uma conversa completa com Bonsai real permanece pendente por desempenho. O formato compacto PTQ1_0 foi considerado, mas o Windows bloqueou a DLL `ggml-base.dll` do pacote Prism por política de integridade. A proteção não foi alterada e o modelo compacto não foi baixado. A escolha do usuário é manter o Bonsai 27B, sem substituir pelo Qwen.
