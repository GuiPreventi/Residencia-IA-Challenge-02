# Niksen — Agente Inteligente para Bem-Estar no Trabalho

Projeto do **Challenge 2 – Bem-estar** da Residência em IA (PUC-Campinas + Instituto Eldorado), desenvolvido pelo **Grupo Niksen**.

O sistema usa dois agentes de IA, rodando localmente, para identificar sinais de risco de burnout em equipes de trabalho. O **Agente 1** conversa com o colaborador e coleta as respostas do questionário **BAT-12** (*Burnout Assessment Tool*). O **Agente 2** analisa os resultados da equipe com apoio de uma base de conhecimento (RAG) e gera um relatório em PDF para o gestor e o RH.

> **Aviso:** projeto acadêmico e experimental. Os resultados são indicativos exploratórios, **não constituem diagnóstico clínico** e não substituem a avaliação de um profissional de saúde. As notas de corte do BAT foram estabelecidas com populações de outros países.

---

## Sumário

- [Problema](#problema)
- [Como funciona](#como-funciona)
- [Arquitetura](#arquitetura)
- [Tecnologias](#tecnologias)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Como executar](#como-executar)
- [Variáveis de ambiente](#variáveis-de-ambiente)
- [Limitações conhecidas](#limitações-conhecidas)
- [Próximos passos](#próximos-passos)
- [Equipe e contribuições](#equipe-e-contribuições)

---

## Problema

Sinais de esgotamento costumam passar despercebidos nas empresas até virarem afastamentos, queda de desempenho ou rotatividade. Os métodos tradicionais, como pesquisas de clima e formulários, têm dificuldade em captar esses sinais porque muitos colaboradores não se sentem seguros para relatar o próprio nível de exaustão.

A proposta do grupo é aplicar um instrumento validado (o BAT-12) por meio de uma **conversa natural**, em vez de um formulário, e transformar os resultados em um **relatório para a equipe**, com recomendações fundamentadas em fontes verificadas.

---

## Como funciona

1. **Termo de uso:** o colaborador lê e aceita o termo de consentimento. Se não aceitar, nada é gravado.
2. **Equipe:** ele escolhe sua equipe numa lista ou cria uma nova.
3. **Conversa (Agente 1):** o agente conduz uma conversa aberta sobre os 12 itens do BAT-12, um assunto por vez, sem ler as frases do questionário.
   - Um **avaliador** (chamada separada ao modelo, com temperatura 0) dá a nota de cada item com base na fala da pessoa.
   - O **código confere travas** antes de registrar a nota: se a pergunta era sobre aquele item e se a citação usada existe na fala.
   - Itens sem resposta clara, ou que a pessoa não quer responder, são **pulados**.
4. **Encerramento sem gravar:** sinais de sofrimento grave (com indicação do CVV 188 e do SAMU 192), o comando "sair" ou desvios repetidos do tema encerram a conversa sem gravar nada.
5. **Gravação:** com todos os itens respondidos ou pulados, o código grava no SQLite as perguntas, as respostas, as notas, as justificativas, os scores e a margem de erro.
6. **Orquestração (LangGraph):** com a coleta salva, o LangGraph passa o ID da equipe para o Agente 2.
7. **Análise (Agente 2):**
   - busca os dados da equipe no banco;
   - consulta o RAG (interpretação do pilar mais alto do BAT, intervenções recomendadas e NR-01);
   - pede o gráfico de evolução à API de gráficos quando há histórico;
   - gera a análise em JSON validado.
8. **Relatório:** PDF com quatro blocos:

   | Bloco | Conteúdo |
   | :--- | :--- |
   | 0 | Aviso e limitações |
   | 1 | Visão geral do grupo: scores, gráfico, análise e conclusão do Agente 2, fontes do RAG |
   | 2 | Visão individual anônima ("Membro 01", "Membro 02"...) |
   | 3 | Explicabilidade: pergunta, resposta, nota e justificativa de cada item |

### Cálculo do score

Escala de 1 a 5. O score de cada pilar é a média dos seus 3 itens, e o score geral é a média dos 12 itens. Itens pulados ficam fora das médias, e o campo `ItensFaltantes` registra quantos faltaram. A margem de erro é o erro padrão da média (desvio padrão amostral ÷ √n).

| Pilar | Itens |
| :--- | :--- |
| Exaustão | cansaço mental, cansaço físico, recuperação da energia |
| Distanciamento Mental | entusiasmo, aversão ao trabalho, cinismo |
| Prejuízo Cognitivo | foco, concentração, erros por distração |
| Prejuízo Emocional | controle das emoções, não se reconhecer nas reações, reações exageradas |

---

## Arquitetura

```mermaid
flowchart LR
    C([Colaborador]) <--> I[Chat]
    I <--> A1[Agente 1<br/>agente1.py]
    A1 <--> L[Qwen3-8B<br/>Ollama local]
    A1 --> DB[(SQLite<br/>burnout_prototype.db)]
    A1 -->|LangGraph: ID da equipe| A2[Agente 2<br/>criaDoc.py]
    DB --> A2
    A2 <--> L
    A2 <--> R[(RAG<br/>ChromaDB + e5-small)]
    A2 <--> API[API de gráficos<br/>FastAPI]
    A2 --> PDF[Relatório PDF]
    PDF --> G([Gestor e RH])
```

| Componente | Arquivo | Função |
| :--- | :--- | :--- |
| Orquestrador | `comunicacao_agentes.py` | Grafo LangGraph `agente_1 → agente_2`. Passa só o ID da equipe, nunca o texto da conversa. |
| Agente 1 – Conversador | `agente1.py` | Conversa, avaliador de notas, travas e gravação. Ferramentas: `registrar_campo`, `pular_campo`, `status_coleta`, `finalizar_coleta`, `sinalizar_risco_grave`, `marcar_fora_do_escopo`. |
| Agente 2 – Analítico | `criaDoc.py` | RAG, análise em JSON validado (Pydantic) e PDF (Jinja2 + WeasyPrint). Ferramenta: `solicitar_grafico_evolucao_api`. |
| LLM | — | Qwen3-8B quantizado (`hf.co/bartowski/Qwen_Qwen3-8B-GGUF:Q3_K_M`) via Ollama, nos dois agentes. |
| Banco de dados | `database.py` | SQLite com as tabelas `Equipe`, `Usuario`, `Avaliacao`, `Respostas` e `RelatorioEquipe`. |
| RAG | `rag.py`, `ingestao.py` | ChromaDB (`./BancoDados`, coleção `documentos_rag`) com embeddings `intfloat/multilingual-e5-small`. Trechos de até 500 caracteres com 100 de sobreposição, limiar de similaridade 0,65 e três buscas por tema (`pilares_bat`, `intervencoes`, `nr01`). |
| API de gráficos | `api.py`, `cliente_graficos.py` | `POST /graficos/evolucao-score`: recebe o histórico (data e score) e devolve um PNG em Base64. |

---

## Tecnologias

- **Linguagem:** Python 3.10+
- **LLM local:** Ollama + Qwen3-8B (GGUF Q3_K_M)
- **Orquestração:** LangGraph
- **RAG:** ChromaDB + sentence-transformers (`multilingual-e5-small`)
- **Banco de dados:** SQLite
- **API:** FastAPI
- **Validação:** Pydantic
- **Relatório:** Jinja2 + WeasyPrint
- **Testes:** unittest + GitHub Actions

---

## Estrutura do repositório

O código está nos branches. O `main` contém apenas este README.

| Branch | Conteúdo |
| :--- | :--- |
| `Integração-Dois-Agentes` | Versão mais recente: os dois agentes conectados pelo LangGraph, com o relatório geral da equipe. |
| `comunicação-agentes` | Integração com LangGraph, relatório individual, modo simulado e testes automatizados. |
| `api-externa-agente2` | API de gráficos (FastAPI) e sua integração com o relatório. |
| `backup/main-2026-11-25` | Versões anteriores: RAG inicial e rede neural (retirada do projeto). |

| Arquivo / pasta | Descrição |
| :--- | :--- |
| `comunicacao_agentes.py` | Orquestrador LangGraph |
| `agente1.py` | Agente 1: conversa BAT-12, avaliador, travas e gravação |
| `criaDoc.py` | Agente 2: RAG, análise e PDF da equipe |
| `database.py` | Schema e operações do SQLite |
| `ingestao.py` | Indexa os documentos de `Documentos/` no ChromaDB |
| `rag.py` | Busca semântica com limiar e filtro por tema |
| `api.py` | API de gráficos (FastAPI) |
| `cliente_graficos.py` | Cliente HTTP da API de gráficos |
| `Documentos/` | Base de conhecimento: BAT, playbook de intervenções e NR-01 |
| `BancoDados/` | ChromaDB gerado pelo `ingestao.py` |
| `tests/` | Testes automatizados da API e da comunicação |

---

## Como executar

### 1. Pré-requisitos

- Python 3.10 ou superior
- [Ollama](https://ollama.com/) instalado
- Bibliotecas nativas do WeasyPrint (Pango). Veja a [documentação do WeasyPrint](https://doc.courtbouillon.org/weasyprint/stable/first_steps.html).

### 2. Ambiente virtual

```bash
python3 -m venv .venv
```

```bash
source .venv/bin/activate
```

No Windows (PowerShell):

```powershell
.\.venv\Scripts\Activate.ps1
```

### 3. Dependências

```bash
pip install -r requirements.txt
```

### 4. Modelo de linguagem

```bash
ollama serve
```

Em outro terminal:

```bash
ollama pull hf.co/bartowski/Qwen_Qwen3-8B-GGUF:Q3_K_M
```

### 5. Base de conhecimento (RAG)

Indexa os documentos de `Documentos/` no ChromaDB:

```bash
python ingestao.py
```

Teste da busca, sem chamar o LLM:

```bash
python rag.py
```

> Ao editar ou apagar documentos, apague a pasta `BancoDados/` antes de rodar a ingestão de novo, para não ficarem trechos antigos.

### 6. API de gráficos (opcional)

```bash
uvicorn api:app --host 127.0.0.1 --port 8000
```

Sem a API, o Agente 2 gera o PDF normalmente, só que sem o gráfico de evolução.

### 7. Fluxo completo

Conversa com o Agente 1 e, ao final, geração automática do relatório pelo Agente 2:

```bash
python comunicacao_agentes.py
```

Gerar direto o relatório de uma equipe já cadastrada, sem nova coleta:

```bash
python comunicacao_agentes.py --equipe 1
```

Definir o banco e a pasta de saída:

```bash
python comunicacao_agentes.py --banco ./burnout_prototype.db --saida ./relatorios
```

### 8. Agentes separados

Só o Agente 1:

```bash
python agente1.py
```

Só o Agente 2 (com menu de equipes):

```bash
python criaDoc.py
```

O PDF é salvo como `relatorio_<Equipe>_<AAAA-MM-DD>.pdf`.

---

## Variáveis de ambiente

| Variável | Padrão | Descrição |
| :--- | :--- | :--- |
| `LOCAL_MODEL` | `hf.co/bartowski/Qwen_Qwen3-8B-GGUF:Q3_K_M` | Modelo do Agente 1 |
| `OLLAMA_URL` | `http://localhost:11434` | Endereço do Ollama (Agente 1) |
| `PERIODO` | `trimestre` | Formato do período salvo: `trimestre` (ex.: `2026-T4`) ou `mes` (ex.: `2026-11`) |
| `GRAFICOS_API_URL` | `http://127.0.0.1:8000` | Endereço da API de gráficos |

---

## Limitações conhecidas

- **Notas invertidas:** o modelo local às vezes dá nota alta a falas positivas. Por exemplo, "sempre consigo recarregar" recebeu 5 num item que descreve um problema. No teste de ponta a ponta, 10 das 12 notas bateram com as falas.
- **Busca do RAG centrada em um pilar:** as buscas do BAT e das intervenções usam só o pilar com o score mais alto, e a busca da NR-01 usa sempre a mesma pergunta.
- **Uso do material não é garantido:** o modelo pode não usar todos os trechos recuperados. A lista de referências do relatório mostra o que foi buscado, não o que foi usado.
- **Sem mínimo de respondentes:** o relatório é gerado com qualquer número de pessoas. Com um membro só, a visão do grupo é igual à do Membro 01.
- **Sem mínimo de itens respondidos:** uma avaliação com muitos itens pulados é gravada mesmo assim.
- **Histórico de relatórios não é salvo:** o gráfico de evolução depende de haver mais de uma avaliação no histórico da equipe.

---

## Próximos passos

- Passar a inversão da escala para o código: o avaliador diz se a pessoa tem o problema e com que frequência, e o código calcula a nota.
- Buscar no RAG todos os pilares acima de 2,54 e personalizar as buscas de intervenções e NR-01.
- Criar um campo próprio para a NR-01 na resposta do Agente 2.
- Permitir que a pessoa use sempre o mesmo login.
- Criar um relatório individual para quem respondeu.
- Exigir um mínimo de respondentes por equipe e de itens respondidos por avaliação.

---

## Equipe e contribuições

**Grupo Niksen:** Belkiss Lino, Bruno Landim, Camila Santana, Guilherme Preventi, Lucas Anand e Lucas Marassi.

| Integrante | Contribuições |
| :--- | :--- |
| **Guilherme Preventi** | Criação do repositório; API de gráficos em FastAPI (`api.py`) e cliente (`cliente_graficos.py`), com testes automatizados e GitHub Actions; integração dos agentes com LangGraph (`comunicacao_agentes.py`), relatório individual experimental e modo simulado para testes. |
| **Lucas Anand** | Desenvolvimento do Agente 2 (`criaDoc.py`): análise da equipe, integração com o RAG e geração do relatório em PDF. Criação do banco de dados SQLite (`database.py`). Código do RAG: banco vetorial ChromaDB, ingestão (`ingestao.py`) e busca (`rag.py`), com melhorias e a integração ao Agente 2. Apoio no desenvolvimento do Agente 1. Rede neural de triagem em PyTorch (depois retirada do projeto). Implementação e teste dos agentes conectados e correções no relatório final (branch `Integração-Dois-Agentes`). Fluxograma original da solução. |
| **Lucas Marassi** | Desenvolvimento e revisão completa do Agente 1: conversa aberta no lugar do questionário, critério de nota e justificativa, avaliador dedicado e travas no código, testes com casos fixos e personas, gravação no SQLite. Redação da base de conhecimento do RAG (textos curtos, um assunto por arquivo). Essential Question e hipótese. Documentação da solução, fluxograma corrigido e diagrama de arquitetura. Todas as apresentações do grupo. |
