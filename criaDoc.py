import argparse
import json
from pathlib import Path
from cliente_graficos import gerar_grafico_evolucao
import ollama
from jinja2 import Template
from pydantic import BaseModel, Field
from weasyprint import HTML
from database import (
    buscar_dados_equipe_para_relatorio,
    buscar_relatorio_salvo,
    codigo_relatorio,
    init_db,
    listar_equipes,
    listar_relatorios_salvos,
    salvar_relatorio_agente2,
)
from datetime import date
import re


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
    conclusao_individual: str


# =====================================================================
# 4. CHAMADA AO QWEN 3 8B (AGENTE 2)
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
    from rag import buscar_contexto_rag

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



MODELO_LLM = "hf.co/bartowski/Qwen_Qwen3-8B-GGUF:Q3_K_M"

    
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
    Você é o Agente 2, um analista de dados focado em bem-estar no trabalho e prevenção de burnout.
    Analise os dados JSON abaixo referentes EXCLUSIVAMENTE a uma avaliação individual pelo instrumento BAT-12 (escala de 1 a 5).

    Você possui a ferramenta `solicitar_grafico_evolucao_api` para gerar o gráfico de evolução temporal individual
    via API externa. Se o campo "historico" possuir 2 ou mais registros com score válido, chame essa ferramenta
    antes de redigir sua análise final.

    Use o MATERIAL DE REFERÊNCIA abaixo para embasar sua interpretação técnica (pontos de corte,
    significado dos pilares, NR-01 e recomendações práticas).

    === MATERIAL DE REFERÊNCIA (RAG) ===
    {contexto_rag}
    ====================================

    Regras:
    - Não faça diagnósticos clínicos. Trate os números estritamente como indicadores exploratórios individuais.
    - Não mencione outros membros, médias de equipe nem compare com outras pessoas.
    - Correlacione os scores atuais desta avaliação com o histórico individual (se houver) e os pilares do BAT.
    - Se algum dado estiver ausente ou nulo (ou se houver itens faltantes), não invente informações.
    - Seja conciso e direto: máximo de 1 parágrafo curto (3 a 4 frases) para a análise, até 5 itens curtos em pontos de atenção e 1 parágrafo curto para a conclusão individual.
    - Escreva em português do Brasil.

    Dados da Avaliação Individual:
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

    # -----------------------------------------------------------------
    # ETAPA 1: O Agente decide se precisa chamar a Tool da API
    # -----------------------------------------------------------------
    print("   [Agente 2] Avaliando necessidade de chamar ferramentas (Tools)...")
    resp_tool = ollama.chat(
        model=MODELO_LLM,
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

    # -----------------------------------------------------------------
    # ETAPA 2: Geração da análise final em JSON estruturado (Pydantic)
    # -----------------------------------------------------------------
    messages.append({
        "role": "user",
        "content": "Agora gere a análise final estritamente no formato JSON solicitado.",
    })

    ultimo_erro = None
    for tentativa in range(1, max_tentativas + 1):
        response = ollama.chat(
            model=MODELO_LLM,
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
        try:
            conteudo = response.message.content or ""
            if "</think>" in conteudo:
                conteudo = conteudo.rsplit("</think>", 1)[-1].lstrip()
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


def gerar_relatorio_equipe(
    id_equipe: int,
    pasta_saida: str | Path = ".",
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

    print("2. Chamando Qwen 3 8B (Agente 2) com RAG e Tool da API...")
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


# =====================================================================
# 6. EXECUÇÃO DO PIPELINE
# =====================================================================
def recriar_relatorio(id_relatorio: int | str, pasta_saida: str | Path = ".") -> str:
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
    parser.add_argument(
        "--equipe",
        type=int,
        default=None,
        help="ID da equipe no SQLite para geração direta do relatório (se omitido, abre o menu no terminal).",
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
    args = parser.parse_args()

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
        recriar_relatorio(args.recriar)
        raise SystemExit(0)

    id_equipe = args.equipe
    if id_equipe is None:
        id_equipe = selecionar_equipe_menu()
        if id_equipe is None:
            print("Operação cancelada.")
            raise SystemExit(0)

    gerar_relatorio_equipe(id_equipe=id_equipe)