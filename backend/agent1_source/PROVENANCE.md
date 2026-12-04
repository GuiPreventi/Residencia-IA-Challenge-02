# Origem do Agente 1

Arquivos de referência preservados sem alterações da branch solicitada:

- Repositório: https://github.com/GuiPreventi/Residencia-IA-Challenge-02
- Branch: `feat/bonsai-e-relatorio-individual`
- Commit: `f731cd2861c42b037a987e78f7c7c1d29b1b39e2`

`agente1.py` vem de `agentes/agente1.py`; `database_reference.py` vem de `banco/database.py`; `README.reference.md` vem do README da branch. O catálogo em `../agent1-items.json` foi extraído de `CAMPOS_BAT` e `PILAR_DO_BANCO` desse coletor.

O adaptador `../agent1_worker.py` usa as classes originais `ConversaColeta` e `Sessao`, os prompts, o avaliador, as ferramentas e as travas. As adaptações em tempo de execução restringem a gravação ao backend autenticado, vinculam o ID público e a equipe do aplicativo, desativam logs de conteúdo e substituem mensagens de terminal que não correspondem à interface web. Não há geração de respostas simuladas como alternativa ao modelo real.

O código de terminal permite criar equipe e usuário anônimo e escolhe períodos mensais/trimestrais. O aplicativo usa a conta já autenticada, a equipe atribuída pelo ADM e a data de coleta no fuso de São Paulo. Perguntas canônicas e frequências numéricas são salvas; o histórico textual não é persistido. Médias e erros padrão seguem o cálculo usado pelo coletor original.
