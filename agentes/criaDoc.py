import argparse
import json
import os
from pathlib import Path
import sys
import time
import urllib.error
import urllib.request

RAIZ = Path(__file__).resolve().parent.parent
if str(RAIZ) not in sys.path:
    sys.path.insert(0, str(RAIZ))

from graficos.cliente_graficos import gerar_grafico_evolucao
from jinja2 import Environment, Template, select_autoescape
from pydantic import BaseModel, Field
from weasyprint import HTML
from banco.database import (
    buscar_dados_equipe_para_relatorio,
    buscar_dados_usuario_para_relatorio,
    buscar_relatorio_salvo,
    codigo_relatorio,
    init_db,
    listar_equipes,
    listar_relatorios_salvos,
    listar_usuarios,
    salvar_relatorio_agente2,
)
from datetime import date
import re

PASTA_RELATORIOS_PADRAO = Path("relatorios")
PASTA_RELATORIOS_EQUIPES = PASTA_RELATORIOS_PADRAO / "equipes"
PASTA_RELATORIOS_INDIVIDUAIS = PASTA_RELATORIOS_PADRAO / "individual"


# =====================================================================
# 2. SCHEMA DE SAÍDA DO AGENTE 2 (Apenas a parte analítica)
# =====================================================================
class AnaliseAgente2(BaseModel):
    analise_scores_e_historico: str
    pontos_de_atencao: list[str]
    recomendacoes: list[str] = Field(min_length=1, max_length=4)
    diretrizes_nr01: str = Field(min_length=20)
    conclusao_grupo: str


class AnaliseIndividual(BaseModel):
    analise_scores_e_historico: str
    pontos_de_atencao: list[str]
    recomendacoes_praticas: list[str]
    conclusao_individual: str


# =====================================================================
# 4. CHAMADA AO BONSAI 2.5 (AGENTE 2)
# =====================================================================

# Cortes do BAT-12 por pilar (Manual do BAT 2.0, normas de Flandres), conforme os documentos do RAG:
# (início da faixa laranja, início da faixa vermelha)
CORTES_BAT12_PILAR = {
    "Exaustão": (3.17, 3.50),
    "Distanciamento Mental": (2.17, 3.17),
    "Prejuízo Cognitivo": (2.83, 3.17),
    "Prejuízo Emocional": (2.17, 2.83),
}

# Pergunta da busca da NR-01 conforme a faixa mais grave entre os pilares da equipe.
QUERY_NR01_POR_FAIXA = {
    "vermelha": "Plano de ação da NR-01 com medidas de prevenção, cronograma, responsáveis, acompanhamento e aferição de resultados.",
    "laranja": "Avaliação e classificação dos riscos psicossociais na NR-01 e participação dos trabalhadores no gerenciamento de riscos.",
    "verde": "Avaliação contínua dos riscos ocupacionais e acompanhamento preventivo e sistemático da saúde dos trabalhadores na NR-01.",
}


def faixa_do_pilar(pilar: str, score: float | None) -> str | None:
    """Classifica o score de um pilar em verde, laranja ou vermelha pelos cortes do BAT-12."""
    if score is None or pilar not in CORTES_BAT12_PILAR:
        return None
    laranja, vermelha = CORTES_BAT12_PILAR[pilar]
    if score >= vermelha:
        return "vermelha"
    if score >= laranja:
        return "laranja"
    return "verde"


# Cortes do BAT-12 para o score geral (média dos 12 itens), conforme bat_visao_geral_e_limites.md.
CORTES_BAT12_TOTAL = (2.54, 2.96)


def dados_com_faixas(dados_grupo: dict) -> dict:
    """Devolve uma cópia dos dados do grupo com a faixa (BAT-12) de cada pilar e do score geral."""
    copia = json.loads(json.dumps(dados_grupo, ensure_ascii=False))
    for nome, info in (copia.get("pilares") or {}).items():
        if isinstance(info, dict):
            info["faixa_bat12"] = faixa_do_pilar(nome, info.get("score"))
    score = copia.get("score_geral")
    if score is not None:
        laranja, vermelha = CORTES_BAT12_TOTAL
        copia["faixa_score_geral_bat12"] = (
            "vermelha" if score >= vermelha else "laranja" if score >= laranja else "verde"
        )
    return copia


def buscar_contexto_completo_rag(
    dados: dict,
    mostrar_bastidores: bool = True,
) -> tuple[str, list[str]]:
    """Executa buscas separadas por tema no RAG para garantir BAT, Playbook e NR-01 no prompt.
    Aceita tanto o dicionário de grupo quanto o dicionário individual."""
    from rag.rag import buscar_contexto_rag

    alvo = dados["grupo"] if isinstance(dados, dict) and "grupo" in dados else dados
    pilares = alvo.get("pilares", {}) if isinstance(alvo, dict) else {}
    pilares_validos = [
        (nome, info)
        for nome, info in pilares.items()
        if isinstance(info, dict) and info.get("score") is not None
    ]
    if pilares_validos:
        pilar_critico, info = max(
            pilares_validos,
            key=lambda item: item[1]["score"]
        )
        score_critico = info["score"]
        tema_bat = "pilares_bat"
        query_bat = f"Interpretação do pilar {pilar_critico} do BAT com score {score_critico:.2f}, sintomas, pontos de corte e correlações."
        query_intervencoes = f"Intervenções organizacionais recomendadas quando o pilar {pilar_critico} do BAT está elevado ({score_critico:.2f})."
        faixas = [faixa_do_pilar(nome, info["score"]) for nome, info in pilares_validos]
        if "vermelha" in faixas:
            faixa_mais_grave = "vermelha"
        elif "laranja" in faixas:
            faixa_mais_grave = "laranja"
        else:
            faixa_mais_grave = "verde"
        query_nr01 = QUERY_NR01_POR_FAIXA[faixa_mais_grave]
        if mostrar_bastidores:
            print(f"\n[RAG] Faixa mais grave entre os pilares (cortes BAT-12): {faixa_mais_grave} -> busca da NR-01 ajustada")
    else:
        tema_bat = "metodologia_bat"
        query_bat = "Interpretação geral do Burnout Assessment Tool (BAT), pontos de corte e limitações."
        query_intervencoes = "Principais causas organizacionais do burnout e intervenções recomendadas."
        # Sem scores por pilar: mantém a pergunta geral original da NR-01.
        query_nr01 = "Obrigações da NR-01 no Gerenciamento de Riscos Ocupacionais (GRO) para riscos psicossociais e plano de ação."

    buscas = [
        ("REFERÊNCIAS DO BAT", query_bat, tema_bat, 3),
        ("PLAYBOOK DE INTERVENÇÕES ORGANIZACIONAIS", query_intervencoes, "intervencoes", 3),
        ("DIRETRIZES DA NR-01", query_nr01, "nr01", 2),
    ]

    blocos_contexto = []
    fontes_unicas = []

    for titulo, query, tema, n_cand in buscas:
        if mostrar_bastidores:
            print(f"\n--- Buscando tema: {tema} ---")

        contexto, fontes = buscar_contexto_rag(
            pergunta=query,
            n_candidatos=n_cand,
            filtro_tema=tema,
            mostrar_bastidores=mostrar_bastidores,
        )

        if fontes:  # Só adiciona o bloco se encontrou trechos acima do limiar
            blocos_contexto.append(f"### {titulo}\n{contexto}")
            for f in fontes:
                if f not in fontes_unicas:
                    fontes_unicas.append(f)

    if not blocos_contexto:
        return "Nenhum material de referência específico encontrado na base de conhecimento.", []

    return "\n\n".join(blocos_contexto), fontes_unicas



LLM_BACKEND_PADRAO = "openai"
OPENAI_BASE_URL_PADRAO = "http://127.0.0.1:8080/v1"
MODELO_LLM = os.environ.get("LOCAL_MODEL", "bonsai")
MODELO_OLLAMA_PADRAO = "hf.co/bartowski/Qwen_Qwen3-8B-GGUF:Q3_K_M"

TOOLS_AGENTE_2 = [
    {
        "type": "function",
        "function": {
            "name": "solicitar_grafico_evolucao_api",
            "description": (
                "Chama a API externa para gerar o gráfico de evolução temporal do score geral (BAT). "
                "Use esta ferramenta quando houver histórico com 2 ou mais medições para enriquecer o relatório."
            ),
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    }
]


def _resolver_backend_e_modelo() -> tuple[str, str]:
    backend = os.environ.get("LLM_BACKEND", LLM_BACKEND_PADRAO).strip().lower()
    padrao = MODELO_OLLAMA_PADRAO if backend == "ollama" else MODELO_LLM
    modelo = os.environ.get("LOCAL_MODEL", padrao)
    return backend, modelo


def _normalizar_openai_url(url: str | None) -> str:
    url = (url or OPENAI_BASE_URL_PADRAO).strip().rstrip("/")
    return url if url.endswith("/v1") else f"{url}/v1"


def _limpar_think(texto: str) -> str:
    if not texto:
        return ""
    texto = re.sub(r"<think>.*?</think>", "", texto, flags=re.DOTALL)
    if "</think>" in texto:
        texto = texto.rsplit("</think>", 1)[-1]
    return texto.lstrip()


def _limpar_cercas_json(texto: str) -> str:
    texto = _limpar_think(texto).strip()
    if texto.startswith("```"):
        texto = re.sub(r"^```(?:json)?\s*", "", texto)
        texto = re.sub(r"\s*```$", "", texto)
    return texto.strip()


def _post_openai(base_url: str, caminho: str, corpo: dict, tentativas: int = 3) -> dict:
    payload = json.dumps(corpo).encode("utf-8")
    ultimo_erro: Exception | None = None
    for tentativa in range(1, tentativas + 1):
        req = urllib.request.Request(
            base_url + caminho,
            data=payload,
            headers={"Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=600) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as erro:
            try:
                detalhe = erro.read().decode("utf-8")
            except Exception:
                detalhe = erro.reason
            ultimo_erro = RuntimeError(f"Servidor OpenAI-compatible respondeu {erro.code}: {detalhe}")
            if erro.code >= 500 and tentativa < tentativas:
                print(f"   [Aviso] Erro HTTP {erro.code}, tentando novamente ({tentativa}/{tentativas})...")
                time.sleep(5)
                continue
            raise ultimo_erro from erro
        except (urllib.error.URLError, OSError) as erro:
            ultimo_erro = RuntimeError(f"Não consegui falar com {base_url}: {erro}")
            if tentativa < tentativas:
                print(f"   [Aviso] Falha de conexão ({erro}), tentando novamente ({tentativa}/{tentativas})...")
                time.sleep(5)
                continue
            raise ultimo_erro from erro
    raise ultimo_erro or RuntimeError("Falha desconhecida ao chamar servidor OpenAI-compatible.")

    
def executar_agente_2(
    dados_grupo: dict,
    contexto_rag: str,
    max_tentativas: int = 3,
    individual: bool = False,
) -> tuple[AnaliseAgente2 | AnaliseIndividual, str | None]:
    """
    Executa o Agente 2 com suporte a Tool Calling para a API de gráficos.
    Quando individual=True, analisa exclusivamente uma avaliação individual e retorna AnaliseIndividual.
    Retorna: (AnaliseAgente2 | AnaliseIndividual, grafico_b64)
    """
    grafico_capturado: str | None = None
    schema_saida = AnaliseIndividual if individual else AnaliseAgente2

    # --- Definição da Tool que o Agente pode chamar ---
    def solicitar_grafico_evolucao_api() -> str:
        """
        Chama a API externa para gerar o gráfico de evolução temporal do score geral (BAT).
        Use esta ferramenta quando houver histórico com 2 ou mais medições para enriquecer o relatório.
        """
        nonlocal grafico_capturado
        try:
            grafico_capturado = gerar_grafico_evolucao(dados_grupo.get("historico"))
            if grafico_capturado:
                return "Sucesso: o gráfico de evolução temporal foi gerado pela API externa e anexado ao relatório."
            return "Aviso: a API informou que não há medições suficientes para gerar o gráfico."
        except RuntimeError as e:
            grafico_capturado = None
            return f"Aviso: a API externa de gráficos está indisponível ({e}). Prossiga com a análise sem o gráfico."

    if individual:
        prompt = f"""
    Você é o Agente 2, um especialista em bem-estar no trabalho e prevenção de burnout.
    Analise os dados JSON abaixo referentes EXCLUSIVAMENTE a UMA avaliação individual pelo instrumento BAT-12 (escala de 1 a 5).

    Você possui a ferramenta `solicitar_grafico_evolucao_api` para gerar o gráfico via API externa.
    Se o campo "historico" possuir 2 ou mais registros com score válido, chame essa ferramenta antes de redigir sua análise final.

    Use o MATERIAL DE REFERÊNCIA abaixo para embasar sua leitura técnica (pontos de corte do BAT-12,
    significado dos 4 pilares, NR-01 e recomendações práticas).

    === MATERIAL DE REFERÊNCIA (RAG) ===
    {contexto_rag}
    ====================================

    Regras obrigatórias de tom, ética e conteúdo:
    - Escreva em português do Brasil claro, empático, respeitoso e acolhedor, sem linguagem estigmatizante ou alarmista.
    - NUNCA faça diagnósticos clínicos ou afirme que a pessoa "tem burnout". Trate os números estritamente como indicadores exploratórios individuais.
    - Não mencione outros participantes, colegas, gestores específicos nem médias de equipe; foque 100% no perfil individual desta avaliação.
    - Em `analise_scores_e_historico`, comente o score global e os 4 pilares considerando explicitamente a margem de erro individual (SEM do BAT-12 para n=1) e destacando os pilares mais elevados e os mais protegidos (1 parágrafo curto de 3 a 5 frases).
    - Se algum item foi pulado ou algum pilar não tem itens válidos (valor nulo), reconheça isso de forma transparente e nunca invente dados.
    - Em `pontos_de_atencao`, liste de 2 a 4 sinais principais observados nos pilares mais elevados desta pessoa.
    - Em `recomendacoes_praticas`, traga de 3 a 5 recomendações práticas, concretas e acolhedoras alinhadas diretamente aos pilares mais elevados desta avaliação.
    - Em `conclusao_individual`, redija 1 parágrafo acolhedor que INCLUA EXPLICITAMENTE o aviso de que este resultado tem caráter estritamente informativo, exploratório e acadêmico, não constitui diagnóstico e não substitui avaliação clínica ou psicológica por profissional qualificado.

    Dados da Avaliação Individual (JSON):
    {json.dumps(dados_grupo, ensure_ascii=False, indent=2)}
    """
    else:
        prompt = f"""
    Você é o Agente 2, um analista de dados organizacionais focado em bem-estar e prevenção de burnout.
    Analise os dados JSON abaixo referentes ao grupo avaliado pelo instrumento BAT (escala de 1 a 5).

    Você possui a ferramenta `solicitar_grafico_evolucao_api` para gerar o gráfico de evolução temporal
    via API externa. Se o grupo possuir 2 ou mais registros no campo "historico", chame essa ferramenta
    antes de redigir sua análise final.

    Use o MATERIAL DE REFERÊNCIA abaixo para embasar sua interpretação técnica (pontos de corte,
    significado dos pilares, NR-01 e recomendações práticas de intervenção).

    === MATERIAL DE REFERÊNCIA (RAG) ===
    {contexto_rag}
    ====================================

    Regras:
    - Não faça diagnósticos clínicos. Trate os números como indicadores exploratórios.
    - Correlacione os scores atuais do grupo com o histórico temporal e os pilares do BAT.
    - Se algum dado estiver ausente ou nulo, não invente informações.
    - Seja conciso e direto: máximo de 1 parágrafo curto (3 a 4 frases) para a análise, até 5 itens curtos em pontos de atenção e 1 parágrafo curto para a conclusão.
    - As faixas de risco já foram calculadas pelo sistema com os cortes do BAT-12: use os campos "faixa_bat12"
      de cada pilar e "faixa_score_geral_bat12" do grupo. Não calcule faixas e não cite valores de nota de corte.
    - O campo "recomendacoes" é OBRIGATÓRIO: liste de 2 a 4 ações práticas para a equipe e o RH, tiradas do
      bloco "PLAYBOOK DE INTERVENÇÕES ORGANIZACIONAIS" do material de referência e ligadas aos pilares mais altos do grupo.
      Não invente ações que não estejam no material.
    - O campo "diretrizes_nr01" é OBRIGATÓRIO: em 2 a 3 frases, explique o que a NR-01 exige da empresa diante
      desse resultado, usando apenas o bloco "DIRETRIZES DA NR-01" do material de referência.
      Se o material não trouxer esse bloco, escreva exatamente: "Não foram encontrados trechos da NR-01 na base de conhecimento."
    - Escreva em português do Brasil.

    Dados do Grupo:
    {json.dumps(dados_com_faixas(dados_grupo), ensure_ascii=False, indent=2)}
    """

    messages = [{"role": "user", "content": prompt}]

    backend, modelo = _resolver_backend_e_modelo()
    base_url = _normalizar_openai_url(os.environ.get("OPENAI_BASE_URL") or OPENAI_BASE_URL_PADRAO)

    # -----------------------------------------------------------------
    # ETAPA 1: O Agente decide se precisa chamar a Tool da API
    # -----------------------------------------------------------------
    print("   [Agente 2] Avaliando necessidade de chamar ferramentas (Tools)...")
    if backend == "ollama":
        import ollama

        resp_tool = ollama.chat(
            model=modelo,
            messages=messages,
            tools=[solicitar_grafico_evolucao_api],
            think=False,
            keep_alive="5m",
            options={
                "temperature": 0.1,
                "num_ctx": 8192,
            },
        )
        messages.append(resp_tool.message)

        if resp_tool.message.tool_calls:
            for tool_call in resp_tool.message.tool_calls:
                nome_tool = tool_call.function.name
                print(f"   [Agente 2] Decidiu chamar a tool: {nome_tool}")
                if nome_tool == "solicitar_grafico_evolucao_api":
                    resultado_tool = solicitar_grafico_evolucao_api()
                    print(f"   [Tool -> Agente 2] {resultado_tool}")
                    messages.append({
                        "role": "tool",
                        "tool_name": nome_tool,
                        "content": resultado_tool,
                    })
        else:
            print("   [Agente 2] Optou por não chamar nenhuma ferramenta.")
    else:
        resp_tool = _post_openai(
            base_url,
            "/chat/completions",
            {
                "model": modelo,
                "messages": messages,
                "tools": TOOLS_AGENTE_2,
                "temperature": 0.1,
                "max_tokens": 512,
                "chat_template_kwargs": {"enable_thinking": False},
            },
        )
        msg = ((resp_tool.get("choices") or [{}])[0]).get("message") or {}
        texto_tool = _limpar_think(msg.get("content") or "").strip()
        tool_calls = msg.get("tool_calls") or []

        if tool_calls:
            tool_calls_norm = []
            for idx, tc in enumerate(tool_calls, start=1):
                func = tc.get("function") or {}
                args_raw = func.get("arguments")
                if isinstance(args_raw, dict):
                    args_str = json.dumps(args_raw, ensure_ascii=False)
                else:
                    args_str = str(args_raw or "{}")
                tool_calls_norm.append({
                    "id": tc.get("id") or f"call_{idx}",
                    "type": "function",
                    "function": {"name": func.get("name", ""), "arguments": args_str},
                })
            messages.append({
                "role": "assistant",
                "content": texto_tool,
                "tool_calls": tool_calls_norm,
            })
            for tc in tool_calls_norm:
                nome_tool = tc["function"]["name"]
                print(f"   [Agente 2] Decidiu chamar a tool: {nome_tool}")
                if nome_tool == "solicitar_grafico_evolucao_api":
                    resultado_tool = solicitar_grafico_evolucao_api()
                    print(f"   [Tool -> Agente 2] {resultado_tool}")
                    messages.append({
                        "role": "tool",
                        "tool_call_id": tc["id"],
                        "content": resultado_tool,
                    })
        elif "solicitar_grafico_evolucao_api" in texto_tool:
            print("   [Agente 2] Solicitou a tool via texto: solicitar_grafico_evolucao_api")
            resultado_tool = solicitar_grafico_evolucao_api()
            print(f"   [Tool -> Agente 2] {resultado_tool}")
            messages.append({"role": "assistant", "content": texto_tool})
            messages.append({"role": "user", "content": f"Resultado da ferramenta solicitar_grafico_evolucao_api: {resultado_tool}"})
        else:
            print("   [Agente 2] Optou por não chamar nenhuma ferramenta.")
            messages.append({"role": "assistant", "content": texto_tool or "Sem ferramentas necessárias."})

    # -----------------------------------------------------------------
    # ETAPA 2: Geração da análise final em JSON estruturado (Pydantic)
    # -----------------------------------------------------------------
    messages.append({
        "role": "user",
        "content": "Agora gere a análise final estritamente no formato JSON solicitado.",
    })

    ultimo_erro = None
    for tentativa in range(1, max_tentativas + 1):
        if backend == "ollama":
            import ollama

            response = ollama.chat(
                model=modelo,
                messages=messages,
                format=schema_saida.model_json_schema(),
                think=False,
                keep_alive="5m",
                options={
                    "temperature": 0.2,
                    "num_ctx": 8192,
                    "num_predict": 2048,
                    "repeat_penalty": 1.15,
                },
            )
            conteudo = response.message.content or ""
            if "</think>" in conteudo:
                conteudo = conteudo.rsplit("</think>", 1)[-1].lstrip()
        else:
            resp_json = _post_openai(
                base_url,
                "/chat/completions",
                {
                    "model": modelo,
                    "messages": messages,
                    "temperature": 0.2,
                    "max_tokens": 2048,
                    "repeat_penalty": 1.15,
                    "response_format": {
                        "type": "json_schema",
                        "json_schema": {
                            "name": schema_saida.__name__,
                            "strict": True,
                            "schema": schema_saida.model_json_schema(),
                        },
                    },
                    "chat_template_kwargs": {"enable_thinking": False},
                },
            )
            msg_json = ((resp_json.get("choices") or [{}])[0]).get("message") or {}
            conteudo = _limpar_cercas_json(msg_json.get("content") or "")

        try:
            analise = schema_saida.model_validate_json(conteudo)
            return analise, grafico_capturado
        except Exception as e:
            ultimo_erro = e
            print(f"   [Aviso] Tentativa {tentativa}/{max_tentativas} retornou JSON incompleto. Tentando novamente...")

    raise RuntimeError(f"Agente 2 falhou após {max_tentativas} tentativas: {ultimo_erro}")

# =====================================================================
# 5. TEMPLATE HTML COM OS 4 BLOCOS (BLOCO 0 AO BLOCO 3)
# =====================================================================
HTML_TEMPLATE = """
<!DOCTYPE html>
<html lang="pt-BR">
<head>
    <meta charset="utf-8">
    <style>
        @page { size: A4; margin: 18mm; }
        body { font-family: sans-serif; font-size: 11px; line-height: 1.5; color: #2d3748; }
        h1 { color: #1a365d; font-size: 20px; border-bottom: 2px solid #1a365d; padding-bottom: 6px; }
        h2 { color: #2b6cb0; font-size: 15px; margin-top: 20px; border-bottom: 1px solid #cbd5e0; padding-bottom: 4px; }
        h3 { color: #2d3748; font-size: 13px; margin-top: 14px; }
        .bloco-aviso { background: #fff5f5; border-left: 4px solid #c53030; padding: 12px; margin-bottom: 20px; font-size: 10.5px; }
        .aviso-individual { background: #fefcbf; border-left: 4px solid #d69e2e; padding: 10px; margin-bottom: 14px; font-size: 10.5px; }
        .card-score { background: #edf2f7; padding: 12px; border-radius: 6px; margin: 10px 0; }
        .analise-box { background: #f7fafc; border: 1px solid #e2e8f0; padding: 12px; border-radius: 6px; margin-top: 10px; }
        .vazio { color: #718096; font-style: italic; }
        table { width: 100%; border-collapse: collapse; margin: 10px 0; font-size: 10.5px; }
        th, td { border: 1px solid #cbd5e0; padding: 6px 8px; text-align: left; }
        th { background: #edf2f7; color: #1a365d; }
        .grafico { text-align: center; margin: 15px 0; }
        .grafico img { max-width: 100%; border: 1px solid #e2e8f0; border-radius: 4px; }
        .page-break { page-break-before: always; }
        .qa-card { border: 1px solid #e2e8f0; border-left: 3px solid #2b6cb0; padding: 8px 12px; margin-bottom: 10px; background: #ffffff; break-inside: avoid; page-break-inside: avoid; }
        .nota-badge { display: inline-block; background: #2b6cb0; color: white; padding: 2px 6px; border-radius: 4px; font-weight: bold; font-size: 10px; }
    </style>
</head>
<body>

    <h1>Relatório de Monitoramento BAT — {{ grupo.nome or "Grupo não identificado" }}</h1>
    {% if recriado %}
    <p style="font-size: 11px; color: #555; border: 1px dashed #999; padding: 6px 10px;">
        Reprodução do relatório gerado em {{ data_original }} (registro {{ id_relatorio }} do banco de dados).
        Os dados, o texto do Agente 2 e o gráfico mostram apenas o que existia nessa data.
        {% if membros_ausentes %}{{ membros_ausentes }} avaliação(ões) foram excluídas do banco depois e não aparecem nesta reprodução.{% endif %}
        {% if not membros_registrados %}Este relatório foi salvo antes do registro das avaliações dos membros; os blocos individuais não podem ser reproduzidos.{% endif %}
    </p>
    {% endif %}

    <!-- BLOCO 0: AVISOS E LIMITAÇÕES -->
    <div class="bloco-aviso">
        <strong>Bloco 0 — Aviso Experimental e Limitações Metodológicas:</strong><br>
        Este software é um <strong>experimento</strong> e seus resultados devem ser interpretados apenas como um possível indicativo exploratório, <strong>não substituindo</strong> em hipótese alguma o acompanhamento ou avaliação de um profissional de saúde qualificado. Além disso, as notas de corte de referência do BAT (Burnout Assessment Tool) foram estabelecidas com base em grupos populacionais diferentes do Brasil; portanto, os valores apresentados podem não estar 100% condizentes com a realidade local.
    </div>

    <!-- BLOCO 1: FOCO NO GRUPO -->
    <h2>Bloco 1 — Visão Geral do Grupo</h2>

    <div class="card-score">
        <strong>Grupo:</strong> {{ grupo.nome or "Não informado" }}<br>
        <strong>Score Geral do BAT (Grupo):</strong>
        {% if grupo.score_geral is not none %}
            {{ "%.2f"|format(grupo.score_geral) }}
            {% if grupo.margem_erro is not none %}
                &plusmn; {{ "%.2f"|format(grupo.margem_erro) }}
            {% endif %}
        {% else %}
            <span class="vazio">Dados insuficientes para cálculo.</span>
        {% endif %}
    </div>

    <h3>Scores por Pilar (Grupo)</h3>
    {% if grupo.pilares %}
        <table>
            <thead>
                <tr><th>Pilar do BAT</th><th>Score</th><th>Margem de Erro</th></tr>
            </thead>
            <tbody>
                {% for nome_pilar, dados_pilar in grupo.pilares.items() %}
                <tr>
                    <td>{{ nome_pilar }}</td>
                    <td>{{ "%.2f"|format(dados_pilar.score) if dados_pilar.score is not none else "N/A" }}</td>
                    <td>{{ "± %.2f"|format(dados_pilar.margem_erro) if dados_pilar.margem_erro is not none else "N/A" }}</td>
                </tr>
                {% endfor %}
            </tbody>
        </table>
    {% else %}
        <p class="vazio">Scores por pilar não disponíveis para este grupo.</p>
    {% endif %}

    {% if grafico_b64 %}
        <div class="grafico">
            <img src="data:image/png;base64,{{ grafico_b64 }}" alt="Evolução Temporal do Grupo">
        </div>
    {% else %}
        <p class="vazio">Gráfico de evolução temporal indisponível.</p>
    {% endif %}

    
    <h3>Análise e Conclusão do Agente 2</h3>
    {% if analise %}
        <div class="analise-box">
            {% if analise.analise_scores_e_historico %}
                <p><strong>Análise de Scores e Histórico:</strong> {{ analise.analise_scores_e_historico }}</p>
            {% endif %}

            {% if analise.pontos_de_atencao %}
                <p><strong>Pontos de Atenção:</strong></p>
                <ul>
                    {% for ponto in analise.pontos_de_atencao %}
                    <li>{{ ponto }}</li>
                    {% endfor %}
                </ul>
            {% endif %}

            {% if analise.recomendacoes %}
                <p><strong>Recomendações (Playbook de Intervenções):</strong></p>
                <ul>
                    {% for item in analise.recomendacoes %}
                    <li>{{ item }}</li>
                    {% endfor %}
                </ul>
            {% endif %}

            {% if analise.diretrizes_nr01 %}
                <p><strong>Diretrizes da NR-01:</strong> {{ analise.diretrizes_nr01 }}</p>
            {% endif %}

            {% if analise.conclusao_grupo %}
                <p><strong>Conclusão sobre o Grupo:</strong> {{ analise.conclusao_grupo }}</p>
            {% endif %}
        </div>
                
        {% if fontes_rag %}
            <p style="font-size: 10px; color: #555; margin-top: 10px;">
                <strong>Referências consultadas (RAG):</strong> {{ fontes_rag | join('; ') }}
            </p>
        {% endif %}


    {% else %}
        <p class="vazio">Análise do Agente 2 indisponível.</p>
    {% endif %}

    <!-- BLOCO 2: FOCO INDIVIDUAL -->
    <div class="page-break"></div>
    <h2>Bloco 2 — Visão Individual (Indicativo Exploratório)</h2>

    <div class="aviso-individual">
        <strong>Nota sobre o BAT-12:</strong> A versão reduzida (BAT-12) <strong>não é recomendada para uso ou diagnóstico individual</strong>. Os dados abaixo são exibidos estritamente como indicativos exploratórios dentro do contexto do grupo.
    </div>

    {% if membros %}
        {% for membro in membros %}
        <h3>
            {{ membro.identificador or "Membro sem identificação" }} —
            {% if membro.score_geral is not none %}
                Score Geral: {{ "%.2f"|format(membro.score_geral) }}
                {% if membro.margem_erro is not none %}
                    &plusmn; {{ "%.2f"|format(membro.margem_erro) }}
                {% endif %}
            {% else %}
                <span class="vazio">Score indisponível</span>
            {% endif %}
        </h3>

        {% if membro.pilares %}
            <table>
                <thead>
                    <tr><th>Pilar do BAT</th><th>Score Individual</th><th>Margem de Erro</th></tr>
                </thead>
                <tbody>
                    {% for nome_pilar, dados_pilar in membro.pilares.items() %}
                    <tr>
                        <td>{{ nome_pilar }}</td>
                        <td>{{ "%.2f"|format(dados_pilar.score) if dados_pilar.score is not none else "N/A" }}</td>
                        <td>{{ "± %.2f"|format(dados_pilar.margem_erro) if dados_pilar.margem_erro is not none else "N/A" }}</td>
                    </tr>
                    {% endfor %}
                </tbody>
            </table>
        {% else %}
            <p class="vazio">Scores individuais por pilar não disponíveis.</p>
        {% endif %}

        {% if membro.historico %}
            <p><strong>Histórico no grupo:</strong>
                {% for h in membro.historico %}
                    {{ h.data }}: <strong>{{ "%.2f"|format(h.score_geral) if h.score_geral is not none else "N/A" }}</strong>{% if not loop.last %} &rarr; {% endif %}
                {% endfor %}
            </p>
        {% else %}
            <p class="vazio">Sem histórico anterior registrado neste grupo.</p>
        {% endif %}
        {% endfor %}
    {% else %}
        <p class="vazio">Nenhum dado individual disponível para este relatório.</p>
    {% endif %}

    <!-- BLOCO 3: EXPLICABILIDADE -->
    <div class="page-break"></div>
    <h2>Bloco 3 — Explicabilidade (Avaliação do Agente 1)</h2>
    <p>Registro detalhado das perguntas conduzidas pelo Agente 1, respostas coletadas, notas atribuídas e respectivas justificativas.</p>

    {% if membros %}
        {% for membro in membros %}
            <h3>Registros — {{ membro.identificador or "Membro sem identificação" }}</h3>
            {% if membro.interacoes_agente_1 %}
                {% for qa in membro.interacoes_agente_1 %}
                <div class="qa-card">
                    <p><strong>Pergunta (Agente 1):</strong> {{ qa.pergunta or "Não registrada" }}</p>
                    <p><strong>Resposta do Usuário:</strong> "{{ qa.resposta or "Sem resposta" }}"</p>
                    <p>
                        <span class="nota-badge">Nota: {{ qa.nota if qa.nota is not none else "N/A" }} / 5</span>
                        &nbsp; <strong>Justificativa:</strong> {{ qa.justificativa or "Justificativa não fornecida." }}
                    </p>
                </div>
                {% endfor %}
            {% else %}
                <p class="vazio">Nenhuma interação registrada com o Agente 1 para este membro.</p>
            {% endif %}
        {% endfor %}
    {% else %}
        <p class="vazio">Nenhum registro de explicabilidade disponível.</p>
    {% endif %}

</body>
</html>
"""

HTML_TEMPLATE_INDIVIDUAL = """
<!DOCTYPE html>
<html lang="pt-BR">
<head>
    <meta charset="utf-8">
    <style>
        @page { size: A4; margin: 16mm; }
        body { font-family: sans-serif; font-size: 10.5px; line-height: 1.48; color: #2d3748; }
        h1 { color: #1a365d; font-size: 19px; border-bottom: 2px solid #1a365d; padding-bottom: 6px; margin-bottom: 12px; }
        h2 { color: #2b6cb0; font-size: 14.5px; margin-top: 18px; border-bottom: 1px solid #cbd5e0; padding-bottom: 4px; }
        h3 { color: #1a365d; font-size: 12.5px; margin-top: 14px; margin-bottom: 6px; }
        .bloco-aviso { background: #fff5f5; border-left: 4px solid #c53030; padding: 10px 12px; margin-bottom: 10px; font-size: 10px; }
        .aviso-individual { background: #fefcbf; border-left: 4px solid #d69e2e; padding: 9px 12px; margin-bottom: 10px; font-size: 10px; }
        .card-score { background: #edf2f7; padding: 11px 13px; border-radius: 6px; margin: 10px 0; }
        .nota-metodologia { font-size: 9.5px; color: #4a5568; background: #f7fafc; border-left: 3px solid #2b6cb0; padding: 7px 10px; margin: 8px 0 12px 0; }
        .analise-box { background: #f7fafc; border: 1px solid #e2e8f0; padding: 12px; border-radius: 6px; margin-top: 8px; }
        .analise-box ul { margin: 4px 0 10px 18px; padding: 0; }
        .analise-box li { margin-bottom: 4px; }
        .vazio { color: #718096; font-style: italic; }
        table { width: 100%; border-collapse: collapse; margin: 8px 0; font-size: 10px; }
        th, td { border: 1px solid #cbd5e0; padding: 5px 7px; text-align: left; vertical-align: top; }
        th { background: #edf2f7; color: #1a365d; font-weight: bold; }
        tr { break-inside: avoid; page-break-inside: avoid; }
        .grafico { text-align: center; margin: 12px 0; break-inside: avoid; page-break-inside: avoid; }
        .grafico img { width: 100%; max-width: 100%; height: auto; border: 1px solid #e2e8f0; border-radius: 4px; }
        .page-break { page-break-before: always; }
        .nota-badge { display: inline-block; background: #2b6cb0; color: white; padding: 2px 6px; border-radius: 4px; font-weight: bold; font-size: 9.5px; white-space: nowrap; }
        .nota-pulado { display: inline-block; background: #a0aec0; color: white; padding: 2px 6px; border-radius: 4px; font-weight: bold; font-size: 9.5px; white-space: nowrap; }
        .pilar-tag { display: inline-block; background: #edf2f7; color: #1a365d; padding: 2px 5px; border-radius: 3px; font-weight: bold; font-size: 9px; }
        .codigo-item { font-family: monospace; font-size: 9px; color: #4a5568; }
        .trecho-fala { color: #1a202c; margin: 0 0 4px 0; }
        .justificativa-txt { color: #4a5568; font-size: 9.2px; margin: 0; }
        .tabela-explicabilidade { font-size: 9.2px; table-layout: fixed; }
        .tabela-explicabilidade td { word-wrap: break-word; overflow-wrap: break-word; }
    </style>
</head>
<body>

    <h1>Relatório Individual de Bem-Estar no Trabalho (BAT-12) — {{ usuario.identificador }}</h1>

    <!-- BLOCO 0: AVISOS ÉTICOS, PRIVACIDADE E LIMITAÇÕES -->
    <div class="bloco-aviso">
        <strong>Bloco 0 — Caráter Informativo/Acadêmico e Limitações Metodológicas:</strong><br>
        Este relatório é gerado por um sistema experimental com <strong>caráter estritamente informativo, exploratório e acadêmico</strong>. Ele <strong>não constitui diagnóstico médico ou psicológico</strong> e <strong>não substitui avaliação clínica ou acompanhamento por profissional de saúde qualificado</strong>. Os pontos de corte de referência do Burnout Assessment Tool (BAT-12) foram calibrados originalmente fora do Brasil (amostras de Flandres/Holanda) e devem ser lidos com cautela. Nenhum dado pessoal identificável (como nome real, CPF ou e-mail) é incluído neste documento, e nenhum dado de outros participantes ou médias de equipe foi utilizado.
    </div>

    <div class="aviso-individual">
        <strong>Nota sobre o BAT-12 em uso individual:</strong> A versão reduzida (BAT-12) possui subescalas curtas (3 itens por pilar) e <strong>não é recomendada para diagnóstico clínico individual</strong>. Utilize os indicadores abaixo apenas como ponto de partida reflexivo e acolhedor para cuidado com seu bem-estar.
    </div>

    {% if usuario.itens_faltantes %}
    <div class="aviso-individual">
        <strong>Avaliação Parcial:</strong> Foram registrados <strong>{{ usuario.itens_respondidos }}</strong> de 12 itens válidos (<strong>{{ usuario.itens_faltantes }}</strong> item(ns) pulado(s)). Itens pulados são excluídos do denominador das médias e ampliam a margem de erro (SEM).
    </div>
    {% endif %}

    <!-- BLOCO 1: VISÃO GERAL INDIVIDUAL -->
    <h2>Bloco 1 — Perfil Individual e Margem de Erro (SEM)</h2>

    <div class="card-score">
        <strong>Código Anônimo:</strong> {{ usuario.identificador }} &nbsp;|&nbsp;
        <strong>Sessão / Avaliação:</strong> #{{ usuario.id_avaliacao }} &nbsp;|&nbsp;
        <strong>Período:</strong> {{ usuario.periodo or "Não informado" }} &nbsp;|&nbsp;
        <strong>Itens Válidos:</strong> {{ usuario.itens_respondidos }} / 12<br>
        <strong>Score Global BAT-12 (Individual):</strong>
        {% if usuario.score_geral is not none %}
            <strong>{{ "%.2f"|format(usuario.score_geral) }}</strong>
            {% if usuario.margem_erro is not none %}
                <strong>&plusmn; {{ "%.2f"|format(usuario.margem_erro) }}</strong> (SEM individual, n=1)
                &nbsp;&mdash;&nbsp; Faixa indicativa:
                [{{ "%.2f"|format(usuario.intervalo_geral_min) }} a {{ "%.2f"|format(usuario.intervalo_geral_max) }}]
            {% endif %}
        {% else %}
            <span class="vazio">Dados insuficientes para cálculo (nenhum item válido registrado).</span>
        {% endif %}
    </div>

    <h3>Indicadores pelos 4 Pilares do BAT-12</h3>
    {% if usuario.pilares %}
        <table>
            <thead>
                <tr>
                    <th style="width: 30%;">Pilar do BAT-12</th>
                    <th style="width: 14%;">Itens Válidos</th>
                    <th style="width: 18%;">Score Individual</th>
                    <th style="width: 18%;">Margem de Erro (± SEM)</th>
                    <th style="width: 20%;">Faixa Indicativa</th>
                </tr>
            </thead>
            <tbody>
                {% for nome_pilar, dados_pilar in usuario.pilares.items() %}
                <tr>
                    <td><strong>{{ nome_pilar }}</strong></td>
                    <td>{{ dados_pilar.itens_validos }} / {{ dados_pilar.itens_esperados }}</td>
                    <td>
                        {% if dados_pilar.score is not none %}
                            <strong>{{ "%.2f"|format(dados_pilar.score) }}</strong>
                        {% else %}
                            <span class="vazio">Pulado (N/A)</span>
                        {% endif %}
                    </td>
                    <td>
                        {% if dados_pilar.margem_erro is not none %}
                            &plusmn; {{ "%.2f"|format(dados_pilar.margem_erro) }}
                        {% else %}
                            <span class="vazio">N/A</span>
                        {% endif %}
                    </td>
                    <td>
                        {% if dados_pilar.intervalo_min is not none and dados_pilar.intervalo_max is not none %}
                            {{ "%.2f"|format(dados_pilar.intervalo_min) }} – {{ "%.2f"|format(dados_pilar.intervalo_max) }}
                        {% else %}
                            <span class="vazio">N/A</span>
                        {% endif %}
                    </td>
                </tr>
                {% endfor %}
            </tbody>
        </table>
        <div class="nota-metodologia">
            <strong>Nota metodológica (n = 1):</strong> Cada média considera apenas itens válidos na escala Likert (1 a 5), excluindo itens pulados do denominador. A margem de erro individual corresponde ao <strong>Erro Padrão de Medida (SEM)</strong> do BAT-12 (Teoria Clássica dos Testes: <code>SEM = DP_ref × √(1 − α)</code>, com consistência interna α de referência do Manual BAT v2.0 e ajuste proporcional <code>√(k_esperados / k_válidos)</code> quando há itens pulados), limitada à escala [1,00 – 5,00].
        </div>
    {% else %}
        <p class="vazio">Scores individuais por pilar não disponíveis para esta avaliação.</p>
    {% endif %}

    {% if grafico_b64 %}
        <h3>Evolução Temporal Individual (API de Gráficos)</h3>
        <div class="grafico">
            <img src="data:image/png;base64,{{ grafico_b64 }}" alt="Evolução Temporal Individual">
        </div>
    {% endif %}

    <h3>Análise Acolhedora e Recomendações Práticas (Agente 2)</h3>
    {% if analise %}
        <div class="analise-box">
            {% if analise.analise_scores_e_historico %}
                <p><strong>Leitura do Perfil Individual:</strong> {{ analise.analise_scores_e_historico }}</p>
            {% endif %}

            {% if analise.pontos_de_atencao %}
                <p><strong>Pontos de Atenção:</strong></p>
                <ul>
                    {% for ponto in analise.pontos_de_atencao %}
                    <li>{{ ponto }}</li>
                    {% endfor %}
                </ul>
            {% endif %}

            {% if analise.recomendacoes_praticas %}
                <p><strong>Recomendações Práticas Alinhadas ao Seu Perfil:</strong></p>
                <ul>
                    {% for rec in analise.recomendacoes_praticas %}
                    <li>{{ rec }}</li>
                    {% endfor %}
                </ul>
            {% endif %}

            {% if analise.conclusao_individual %}
                <p><strong>Conclusão e Aviso Importante:</strong> {{ analise.conclusao_individual }}</p>
            {% endif %}
        </div>

        {% if fontes_rag %}
            <p style="font-size: 9.5px; color: #555; margin-top: 8px;">
                <strong>Referências técnicas consultadas (RAG):</strong> {{ fontes_rag | join('; ') }}
            </p>
        {% endif %}
    {% else %}
        <p class="vazio">Análise do Agente 2 indisponível.</p>
    {% endif %}

    <!-- BLOCO 2: EXPLICABILIDADE COMPLETA DOS 12 ITENS -->
    <div class="page-break"></div>
    <h2>Bloco 2 — Explicabilidade Completa (12 Itens do BAT-12)</h2>
    <p>Detalhamento transparente de cada um dos 12 itens do instrumento BAT-12 nesta avaliação, apresentando dimensão, tema/pergunta conduzida pelo Agente 1, trecho real da fala, justificativa da pontuação e nota final (1 a 5, ou "Pulado").</p>

    {% if usuario.interacoes_agente_1 %}
        <table class="tabela-explicabilidade">
            <thead>
                <tr>
                    <th style="width: 9%;"># / Cód.</th>
                    <th style="width: 15%;">Dimensão</th>
                    <th style="width: 24%;">Tema e Pergunta (Agente 1)</th>
                    <th style="width: 41%;">Fala Real e Justificativa</th>
                    <th style="width: 11%;">Nota Final</th>
                </tr>
            </thead>
            <tbody>
                {% for qa in usuario.interacoes_agente_1 %}
                <tr>
                    <td>
                        <strong>{{ "%02d"|format(qa.ordem) }}</strong><br>
                        <span class="codigo-item">{{ qa.codigo }}</span>
                    </td>
                    <td><span class="pilar-tag">{{ qa.pilar }}</span></td>
                    <td>
                        <strong>{{ qa.tema }}</strong><br>
                        <span style="color: #4a5568;">{{ qa.pergunta }}</span>
                    </td>
                    <td>
                        {% if qa.status == "respondido" %}
                            <p class="trecho-fala"><strong>Fala:</strong> "{{ qa.resposta or "Sem transcrição registrada" }}"</p>
                            <p class="justificativa-txt"><strong>Justificativa:</strong> {{ qa.justificativa or "Justificativa não fornecida." }}</p>
                        {% else %}
                            <p class="vazio" style="margin: 0;">{{ qa.justificativa }}</p>
                        {% endif %}
                    </td>
                    <td style="text-align: center;">
                        {% if qa.status == "respondido" and qa.nota is not none %}
                            <span class="nota-badge">{{ qa.nota }} / 5</span>
                        {% else %}
                            <span class="nota-pulado">Pulado</span>
                        {% endif %}
                    </td>
                </tr>
                {% endfor %}
            </tbody>
        </table>
    {% else %}
        <p class="vazio">Nenhum item de explicabilidade disponível para esta avaliação.</p>
    {% endif %}

</body>
</html>
"""


def selecionar_modo_menu(entrada=input, saida=print) -> str | None:
    """Exibe um menu inicial para escolher entre relatório de equipe ou individual."""
    saida("\n=== Geração de Relatório BAT (Agente 2) ===")
    saida("  1. Relatório de Equipe")
    saida("  2. Relatório Individual (Usuário)")
    saida("  0. Sair")

    while True:
        try:
            bruto = entrada("\nEscolha o tipo de relatório: ").strip()
        except (KeyboardInterrupt, EOFError):
            saida("")
            return None

        if not bruto:
            continue
        resp = bruto.lower()
        if resp in ("0", "sair", "exit", "quit"):
            return None
        if resp in ("1", "equipe", "grupo"):
            return "equipe"
        if resp in ("2", "usuario", "usuário", "individual"):
            return "usuario"

        saida("Opção inválida. Digite 1 para Equipe, 2 para Usuário (ou 0 para sair).")


def selecionar_equipe_menu(entrada=input, saida=print) -> int | None:
    """Exibe um menu no terminal com as equipes cadastradas no SQLite e retorna o IdEquipe escolhido."""
    init_db()
    equipes = listar_equipes()
    if not equipes:
        saida("Nenhuma equipe encontrada no banco de dados. Execute o Agente 1 ou cadastre uma equipe primeiro.")
        return None

    saida("\n=== Seleção de Equipe para Relatório (Agente 2) ===")
    for idx, eq in enumerate(equipes, start=1):
        membros = eq.get("membros_avaliados", 0)
        avals = eq.get("total_avaliacoes", 0)
        lbl_m = "membro avaliado" if membros == 1 else "membros avaliados"
        lbl_a = "avaliação" if avals == 1 else "avaliações"
        saida(f"  {idx}. {eq['nome']} (ID {eq['id']} | {membros} {lbl_m}, {avals} {lbl_a})")
    saida("  0. Sair")

    while True:
        try:
            bruto = entrada("\nEscolha o número da equipe para gerar o relatório: ").strip()
        except (KeyboardInterrupt, EOFError):
            saida("")
            return None

        if not bruto:
            continue
        resp = bruto.lower()
        if resp in ("0", "sair", "exit", "quit"):
            return None
        if resp.isdigit():
            indice = int(resp)
            if 1 <= indice <= len(equipes):
                escolhida = equipes[indice - 1]
                saida(f"Equipe selecionada: {escolhida['nome']} (ID {escolhida['id']})\n")
                return escolhida["id"]
        else:
            for eq in equipes:
                if eq["nome"].strip().lower() == resp:
                    saida(f"Equipe selecionada: {eq['nome']} (ID {eq['id']})\n")
                    return eq["id"]

        saida(f"Opção inválida. Digite um número de 1 a {len(equipes)} (ou 0 para sair).")


def selecionar_usuario_menu(entrada=input, saida=print) -> int | None:
    """Exibe um menu no terminal com os usuários avaliados no SQLite e retorna o IdUsuario escolhido."""
    init_db()
    usuarios = listar_usuarios(incluir_sem_avaliacao=False)
    if not usuarios:
        saida("Nenhum usuário com avaliação registrada encontrado no banco de dados. Execute o Agente 1 primeiro.")
        return None

    saida("\n=== Seleção de Usuário para Relatório Individual (Agente 2) ===")
    for idx, u in enumerate(usuarios, start=1):
        avals = u.get("total_avaliacoes", 0)
        lbl_a = "avaliação" if avals == 1 else "avaliações"
        equipe = u.get("equipe") or "Sem equipe"
        ultima = u.get("ultima_data") or "N/A"
        saida(f"  {idx}. {u['login']} (ID {u['id']} | Equipe: {equipe} | {avals} {lbl_a} | Última: {ultima})")
    saida("  0. Sair")

    while True:
        try:
            bruto = entrada("\nEscolha o número ou login do usuário para gerar o relatório: ").strip()
        except (KeyboardInterrupt, EOFError):
            saida("")
            return None

        if not bruto:
            continue
        resp = bruto.lower()
        if resp in ("0", "sair", "exit", "quit"):
            return None

        for u in usuarios:
            if u["login"].strip().lower() == resp:
                saida(f"Usuário selecionado: {u['login']} (ID {u['id']})\n")
                return u["id"]

        if resp.isdigit():
            indice = int(resp)
            if 1 <= indice <= len(usuarios):
                escolhido = usuarios[indice - 1]
                saida(f"Usuário selecionado: {escolhido['login']} (ID {escolhido['id']})\n")
                return escolhido["id"]

        saida(f"Opção inválida. Digite um número de 1 a {len(usuarios)}, o login do usuário (ou 0 para sair).")


def gerar_relatorio_equipe(
    id_equipe: int,
    pasta_saida: str | Path = PASTA_RELATORIOS_EQUIPES,
    mostrar_bastidores: bool = True,
) -> str:
    """Busca os dados da equipe no SQLite, consulta o RAG, executa o Agente 2 (grupo)
    e gera o PDF completo de 4 blocos. Retorna o caminho absoluto do arquivo gerado."""
    print(f"0. Buscando dados da equipe {id_equipe} no SQLite...")
    dados = buscar_dados_equipe_para_relatorio(id_equipe=id_equipe)

    print("1. Consultando base de conhecimento (RAG por tema)...")
    contexto_rag, fontes_rag = buscar_contexto_completo_rag(
        dados["grupo"],
        mostrar_bastidores=mostrar_bastidores,
    )

    backend, modelo_ativo = _resolver_backend_e_modelo()
    print(f"2. Chamando {'Ollama' if backend == 'ollama' else 'Bonsai 2.5'} ({modelo_ativo}) (Agente 2) com RAG e Tool da API...")
    analise_agente_2, grafico_b64 = executar_agente_2(
        dados["grupo"],
        contexto_rag,
        individual=False,
    )

    print("3. Renderizando HTML e gerando PDF...")
    html_final = Template(HTML_TEMPLATE).render(
        grupo=dados["grupo"],
        membros=dados["membros"],
        grafico_b64=grafico_b64,
        analise=analise_agente_2,
        fontes_rag=fontes_rag,
    )

    pasta = Path(pasta_saida)
    pasta.mkdir(parents=True, exist_ok=True)
    nome_grupo = dados["grupo"]["nome"] or "grupo_sem_nome"
    data_hoje = date.today().strftime("%Y-%m-%d")
    destino = pasta / f"relatorio_{codigo_relatorio(nome_grupo, data_hoje)}.pdf"

    HTML(string=html_final).write_pdf(destino)
    print(f"Sucesso! Arquivo salvo como: {destino}")

    print("4. Salvando o relatório no banco de dados...")
    grupo = dados["grupo"]
    pilares = grupo.get("pilares") or {}
    id_relatorio = salvar_relatorio_agente2(
        id_equipe=id_equipe,
        data_relatorio=data_hoje,
        score_geral=grupo.get("score_geral"),
        margem_erro_geral=grupo.get("margem_erro"),
        score_pilares={p: info.get("score") for p, info in pilares.items()},
        margem_erro_pilares={p: info.get("margem_erro") for p, info in pilares.items()},
        analise=analise_agente_2.analise_scores_e_historico,
        conclusao=analise_agente_2.conclusao_grupo,
        pontos_de_atencao=analise_agente_2.pontos_de_atencao,
        recomendacoes=analise_agente_2.recomendacoes,
        diretrizes_nr01=analise_agente_2.diretrizes_nr01,
        fontes_rag=fontes_rag,
        avaliacoes=[m["id_avaliacao"] for m in dados["membros"]],
    )
    print(f"   Relatório salvo no banco com o código {codigo_relatorio(nome_grupo, data_hoje)} (IdRelatorio {id_relatorio}).")
    return str(destino.resolve())


def gerar_relatorio_usuario(
    usuario: int | str | None = None,
    pasta_saida: str | Path = PASTA_RELATORIOS_INDIVIDUAIS,
    mostrar_bastidores: bool = True,
    id_avaliacao: int | None = None,
    arquivo_saida: str | Path | None = None,
) -> str:
    """Busca exclusivamente os dados de UMA avaliação individual no SQLite (por padrão a mais
    recente do usuário, ou uma id_avaliacao específica), consulta o RAG, executa o Agente 2 em
    modo individual (com Tool da API de gráficos) e salva o PDF exclusivo do participante.
    Retorna o caminho absoluto do arquivo gerado."""
    alvo_desc = f"avaliação #{id_avaliacao}" if id_avaliacao is not None and usuario is None else f"usuário '{usuario}'"
    print(f"0. Buscando dados isolados ({alvo_desc}) no SQLite...")
    dados = buscar_dados_usuario_para_relatorio(usuario=usuario, id_avaliacao=id_avaliacao)

    historico_avaliacao = (
        [{"data": dados["periodo"], "score_geral": dados["score_geral"]}]
        if dados["score_geral"] is not None
        else []
    )
    dados_llm = {
        "identificador_anonimo": dados["identificador"],
        "id_avaliacao": dados["id_avaliacao"],
        "periodo": dados["periodo"],
        "score_geral": dados["score_geral"],
        "margem_erro_sem_individual": dados["margem_erro"],
        "intervalo_geral_sem": [dados["intervalo_geral_min"], dados["intervalo_geral_max"]],
        "itens_respondidos": dados["itens_respondidos"],
        "itens_faltantes": dados["itens_faltantes"],
        "pilares": dados["pilares"],
        "historico": historico_avaliacao,
        "respostas_resumo": [
            {
                "codigo": r["codigo"],
                "pilar": r["pilar"],
                "tema": r["tema"],
                "nota": r["nota"] if r["status"] == "respondido" else "Pulado",
            }
            for r in dados["interacoes_agente_1"]
        ],
    }

    print("1. Consultando base de conhecimento (RAG por tema)...")
    contexto_rag, fontes_rag = buscar_contexto_completo_rag(
        dados_llm,
        mostrar_bastidores=mostrar_bastidores,
    )

    backend, modelo_ativo = _resolver_backend_e_modelo()
    print(f"2. Chamando {'Ollama' if backend == 'ollama' else 'Bonsai 2.5'} ({modelo_ativo}) (Agente 2 — Individual) com RAG e Tool da API...")
    analise_individual, grafico_b64 = executar_agente_2(
        dados_llm,
        contexto_rag,
        individual=True,
    )

    if not grafico_b64:
        try:
            grafico_b64 = gerar_grafico_evolucao(historico_avaliacao)
            if not grafico_b64:
                print("   [Aviso] API de gráficos informou histórico insuficiente para gerar gráfico individual; PDF será gerado sem imagem.")
        except RuntimeError as erro_api:
            grafico_b64 = None
            print(f"   [Aviso] API externa de gráficos indisponível ({erro_api}); PDF individual será gerado sem imagem.")

    print("3. Renderizando HTML e gerando PDF individual...")
    ambiente = Environment(autoescape=select_autoescape(default_for_string=True))
    html_final = ambiente.from_string(HTML_TEMPLATE_INDIVIDUAL).render(
        usuario=dados,
        grafico_b64=grafico_b64,
        analise=analise_individual,
        fontes_rag=fontes_rag,
    )

    if arquivo_saida is not None:
        destino = Path(arquivo_saida)
        destino.parent.mkdir(parents=True, exist_ok=True)
    else:
        pasta = Path(pasta_saida)
        pasta.mkdir(parents=True, exist_ok=True)
        identificador = dados["identificador"] or f"PART-{dados['id_usuario']:04d}"
        nome_limpo = re.sub(r"[^\w\-]+", "_", identificador).strip("_")
        sufixo_av = f"_av{dados['id_avaliacao']}" if id_avaliacao is not None else ""
        data_hoje = date.today().strftime("%Y-%m-%d")
        destino = pasta / f"relatorio_usuario_{nome_limpo}{sufixo_av}_{data_hoje}.pdf"

    HTML(string=html_final).write_pdf(destino)
    print(f"Sucesso! Arquivo salvo como: {destino}")
    return str(destino.resolve())


# =====================================================================
# 6. EXECUÇÃO DO PIPELINE
# =====================================================================
def recriar_relatorio(id_relatorio: int | str, pasta_saida: str | Path = PASTA_RELATORIOS_EQUIPES) -> str:
    """Gera de novo o PDF de um relatório salvo, sem chamar o modelo nem o RAG,
    com os dados e o histórico da data em que ele foi gerado."""
    salvo = buscar_relatorio_salvo(id_relatorio)
    analise = AnaliseAgente2.model_construct(**salvo["analise"])

    try:
        grafico_b64 = gerar_grafico_evolucao(salvo["grupo"]["historico"])
    except RuntimeError as e:
        print(f"   [Aviso] Gráfico não gerado: {e}")
        grafico_b64 = None

    html_final = Template(HTML_TEMPLATE).render(
        grupo=salvo["grupo"],
        membros=salvo["membros"],
        grafico_b64=grafico_b64,
        analise=analise,
        fontes_rag=salvo["fontes_rag"],
        recriado=True,
        data_original=salvo["data_relatorio"],
        id_relatorio=salvo["id_relatorio"],
        membros_ausentes=salvo["membros_ausentes"],
        membros_registrados=salvo["membros_registrados"],
    )

    pasta = Path(pasta_saida)
    pasta.mkdir(parents=True, exist_ok=True)
    destino = pasta / f"relatorio_{salvo['codigo']}_recriado.pdf"
    HTML(string=html_final).write_pdf(destino)
    print(f"Relatório {salvo['codigo']} recriado em: {destino}")
    return str(destino.resolve())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Gera relatório de monitoramento BAT em PDF via Agente 2.")
    alvo_group = parser.add_mutually_exclusive_group()
    alvo_group.add_argument(
        "--equipe",
        type=int,
        default=None,
        help="ID da equipe no SQLite para geração direta do relatório de equipe.",
    )
    alvo_group.add_argument(
        "--usuario",
        type=str,
        default=None,
        help="ID ou Login do usuário no SQLite para geração direta do relatório individual.",
    )
    parser.add_argument(
        "--avaliacao",
        "--avaliacao-id",
        dest="avaliacao",
        type=int,
        default=None,
        help="ID de uma avaliação específica para relatório individual (pode ser usado sozinho ou com --usuario).",
    )
    parser.add_argument(
        "--relatorios",
        action="store_true",
        help="Lista os relatórios já salvos no banco (com o ID de cada um).",
    )
    parser.add_argument(
        "--recriar",
        type=str,
        default=None,
        help="Código (ex.: Time_Teste_2026-12-02) ou ID de um relatório salvo, para gerar o PDF de novo igual ao da época.",
    )
    parser.add_argument(
        "--saida",
        type=Path,
        default=None,
        help=(
            "Pasta de saída para os PDFs gerados "
            f"(padrão: {PASTA_RELATORIOS_EQUIPES} para equipe ou {PASTA_RELATORIOS_INDIVIDUAIS} para individual)."
        ),
    )
    parser.add_argument(
        "--arquivo-saida",
        type=Path,
        default=None,
        help="Caminho exato do arquivo PDF de saída (opcional; sobrescreve --saida no modo individual).",
    )
    args = parser.parse_args()

    if args.avaliacao is not None and args.equipe is not None:
        parser.error("--avaliacao não pode ser usado em conjunto com --equipe.")

    if args.relatorios:
        init_db()
        salvos = listar_relatorios_salvos(args.equipe)
        if not salvos:
            print("Nenhum relatório salvo.")
        for r in salvos:
            score = f"{r['score_geral']:.2f}" if r["score_geral"] is not None else "N/A"
            print(f"  {r['codigo']}  (ID {r['id']}) | score {score}")
        raise SystemExit(0)

    if args.recriar is not None:
        init_db()
        recriar_relatorio(args.recriar, pasta_saida=args.saida or PASTA_RELATORIOS_EQUIPES)
        raise SystemExit(0)

    try:
        if args.equipe is not None:
            gerar_relatorio_equipe(
                id_equipe=args.equipe,
                pasta_saida=args.saida or PASTA_RELATORIOS_EQUIPES,
            )
        elif args.usuario is not None or args.avaliacao is not None:
            gerar_relatorio_usuario(
                usuario=args.usuario,
                pasta_saida=args.saida or PASTA_RELATORIOS_INDIVIDUAIS,
                id_avaliacao=args.avaliacao,
                arquivo_saida=args.arquivo_saida,
            )
        else:
            modo = selecionar_modo_menu()
            if modo is None:
                print("Operação cancelada.")
                raise SystemExit(0)
            if modo == "equipe":
                id_equipe = selecionar_equipe_menu()
                if id_equipe is None:
                    print("Operação cancelada.")
                    raise SystemExit(0)
                gerar_relatorio_equipe(
                    id_equipe=id_equipe,
                    pasta_saida=args.saida or PASTA_RELATORIOS_EQUIPES,
                )
            else:
                id_usuario = selecionar_usuario_menu()
                if id_usuario is None:
                    print("Operação cancelada.")
                    raise SystemExit(0)
                gerar_relatorio_usuario(
                    usuario=id_usuario,
                    pasta_saida=args.saida or PASTA_RELATORIOS_INDIVIDUAIS,
                    arquivo_saida=args.arquivo_saida,
                )
    except ValueError as erro:
        print(f"Erro: {erro}", file=sys.stderr)
        raise SystemExit(1)