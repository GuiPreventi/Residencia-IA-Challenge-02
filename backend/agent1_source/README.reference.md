# Niksen BAT — Monitoramento de Bem-Estar no Trabalho com Agentes Inteligentes

Projeto acadêmico (**Challenge 2 — Agente Inteligente, PUC-Campinas**) para coleta anônima e geração de relatórios exploratórios sobre sinais de esgotamento no trabalho com base no questionário **BAT-12** (*Burnout Assessment Tool*).

> **Aviso experimental:** Este software tem caráter exclusivamente acadêmico e exploratório. Os resultados gerados **não constituem diagnóstico clínico** e não substituem a avaliação de um profissional de saúde qualificado.

---

## Estrutura de Pastas

```text
.
├── main.py                      # Ponto de entrada principal (orquestrador LangGraph)
├── agentes/
│   ├── agente1.py               # Agente 1: entrevista conversacional BAT-12 e persistência
│   ├── criaDoc.py               # Agente 2: RAG, análise LLM e geração de PDF (equipe/individual)
│   └── comunicacao_agentes.py   # Grafo LangGraph (Agente 1 -> SQLite -> Agente 2)
├── banco/
│   └── database.py              # Schema SQLite, cálculos de SEM, histórico e consultas
├── rag/
│   ├── ingestao.py              # Indexação dos documentos de ./Documentos no ChromaDB
│   └── rag.py                   # Busca semântica com limiar de similaridade e filtro por tema
├── graficos/
│   ├── api.py                   # API FastAPI independente para geração de gráficos
│   └── cliente_graficos.py      # Cliente HTTP para a API de gráficos
├── testes/
│   └── teste_relatorio.py       # Cria uma equipe fictícia no SQLite para testar o Agente 2
├── Documentos/                  # Base documental em Markdown (BAT-12, intervenções e NR-01)
├── requirements.txt             # Dependências Python do projeto
└── .gitignore
```

---

## Arquitetura do Projeto

O sistema é composto por dois agentes de IA local (suporte a servidor OpenAI-compatible como **Bonsai 2.5 27B** via `llama-server` ou **Ollama**) integrados por um banco **SQLite**, uma base vetorial (**ChromaDB / RAG**) e um orquestrador em **LangGraph**:

1. **Agente 1 — Coletor BAT-12 (`agentes/agente1.py`):** conduz uma conversa livre e anônima no terminal cobrindo os 12 itens do BAT-12 (Exaustão, Distanciamento Mental, Prejuízo Cognitivo e Prejuízo Emocional), aplica travas de validação e protocolo de risco, e salva os registros no SQLite (`burnout_prototype.db`).
2. **Base de Conhecimento / RAG (`rag/ingestao.py` e `rag/rag.py`):** indexa os documentos de referência em `./Documentos` no ChromaDB (`./BancoDados`) usando o modelo de embeddings `intfloat/multilingual-e5-small`.
3. **Agente 2 — Analista e Gerador de Relatório (`agentes/criaDoc.py`):** consulta os dados da equipe ou avaliação individual no SQLite, recupera o contexto técnico via RAG, aciona opcionalmente a API de gráficos (`graficos/cliente_graficos.py`), gera a análise estruturada com Pydantic e exporta o relatório completo em PDF (`Jinja2` + `WeasyPrint`) em `relatorios/`.
4. **Orquestrador (`main.py` / `agentes/comunicacao_agentes.py`):** executa o fluxo ponta a ponta (`Agente 1 -> SQLite -> Agente 2`) usando **LangGraph**.

---

## Pré-requisitos

- **Python 3.10 ou superior**
- **Servidor LLM local:**
  - **OpenAI-compatible (padrão, ex. Bonsai 2.5 27B via `llama-server`):** ativo em `http://127.0.0.1:8080/v1`
  - **Ou Ollama (`LLM_BACKEND=ollama`):** com modelo baixado (ex.: `ollama pull hf.co/bartowski/Qwen_Qwen3-8B-GGUF:Q3_K_M`)
- **Bibliotecas nativas do sistema para o WeasyPrint** (necessárias para gerar PDF):
  - **Linux (Ubuntu/Debian):**
    ```bash
    sudo apt-get update
    sudo apt-get install -y libpango-1.0-0 libpangoft2-1.0-0 libharfbuzz0b libgdk-pixbuf-2.0-0 libffi-dev shared-mime-info
    ```
  - **Windows:** instale o GTK3/Pango seguindo a [documentação oficial do WeasyPrint](https://doc.courtbouillon.org/weasyprint/stable/first_steps.html#windows).
- *(Opcional)* **API de gráficos** rodando em `http://127.0.0.1:8000`:
  ```bash
  uvicorn graficos.api:app --reload
  ```
  Se a API não estiver no ar, o Agente 2 trata a falha automaticamente e gera o PDF normalmente sem a imagem do gráfico.

---

## Instalação

1. **Crie e ative um ambiente virtual Python:**
   - **Linux / macOS:**
     ```bash
     python3 -m venv .venv
     source .venv/bin/activate
     ```
   - **Windows (PowerShell):**
     ```powershell
     python -m venv .venv
     .\.venv\Scripts\Activate.ps1
     ```

2. **Instale as dependências Python:**
   ```bash
   pip install -r requirements.txt
   ```

---

## Preparação Inicial (RAG e Banco de Dados)

### 1. Indexar os documentos do RAG
Execute a ingestão a partir da raiz do projeto para popular `./BancoDados` com os arquivos de `./Documentos`:
```bash
python -m rag.ingestao
```

Para testar a recuperação semântica isoladamente (sem chamar o LLM):
```bash
python -m rag.rag
```

### 2. Inicializar o banco SQLite
O banco `burnout_prototype.db` é criado automaticamente ao rodar os scripts, mas também pode ser inicializado manualmente:
```bash
python -m banco.database
```

---

## Como Executar

### Opção 1: Fluxo Completo com LangGraph (Recomendado)
Executa o **Agente 1** (conversa no terminal) e, ao finalizar a coleta, aciona automaticamente o **Agente 2**:
```bash
python main.py
```

Exemplos de argumentos opcionais:
```bash
# Pula a coleta do Agente 1 e gera direto o PDF da equipe (por nome ou ID)
python main.py --equipe "Equipe Vendas"

# Fluxo completo gerando relatório individual ao final da coleta
python main.py --modo individual

# Gera direto o relatório individual de uma avaliação ou usuário específico
python main.py --modo individual --avaliacao-id 1
python main.py --modo individual --usuario membro_01
```

### Opção 2: Executar os Módulos Separadamente

- **Somente Agente 1 (Coleta BAT-12):**
  ```bash
  python -m agentes.agente1
  ```

- **Somente Agente 2 (Relatórios PDF, listagem e reprodução):**
  ```bash
  # Abre menu interativo (equipe ou individual)
  python -m agentes.criaDoc

  # Relatório de equipe ou individual direto por argumento
  python -m agentes.criaDoc --equipe 1
  python -m agentes.criaDoc --usuario membro_01
  python -m agentes.criaDoc --avaliacao 1

  # Listar e recriar relatórios salvos no banco
  python -m agentes.criaDoc --relatorios
  python -m agentes.criaDoc --recriar Equipe_Vendas_2026-12
  ```

---

## Testes

Para criar uma equipe fictícia no SQLite e testar a geração do relatório pelo Agente 2 sem precisar passar pelo Agente 1:
```bash
python -m testes.teste_relatorio "Equipe Vendas"
python main.py --equipe "Equipe Vendas"
```

---

## Variáveis de Ambiente (Opcionais)

| Variável | Padrão | Descrição |
| :--- | :--- | :--- |
| `LLM_BACKEND` | `openai` | Backend dos agentes: `openai` (OpenAI-compatible) ou `ollama` |
| `OPENAI_BASE_URL` | `http://127.0.0.1:8080/v1` | URL do servidor OpenAI-compatible (ex.: `llama-server`) |
| `LOCAL_MODEL` | `bonsai` (`openai`) / `hf.co/bartowski/Qwen_Qwen3-8B-GGUF:Q3_K_M` (`ollama`) | Nome do modelo utilizado pelos agentes |
| `OLLAMA_URL` | `http://localhost:11434` | Endereço do servidor Ollama (quando `LLM_BACKEND=ollama`) |
| `CONTEXTO_LOCAL` | `24576` | Tamanho da janela de contexto do Agente 1 |
| `PERIODO` | `trimestre` | Formato do período salvo nas avaliações: `trimestre` ou `mes` |
| `GRAFICOS_API_URL` | `http://127.0.0.1:8000` | URL base da API de geração de gráficos |
