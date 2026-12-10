"""Autômato Finito Determinístico (AFD) do Agente 1 baseado em LangGraph.

Conduz a entrevista BAT-12 pelos 4 pilares em sequência determinística
(P1_EXAUSTAO -> P2_DISTANCIAMENTO -> P3_COGNITIVO -> P4_EMOCIONAL -> COMPLETED),
com subestados ASKING e REFORMULATING por item, sem pulo de itens e sem
inventar notas. Reutiliza catálogo, clientes LLM, rubricas e detecta_risco de
``backend/agent1_source/agente1.py``.
"""

from __future__ import annotations

import json
import math
import re
import sys
import time
import uuid
from typing import Any, TypedDict

from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, START, StateGraph

PILLAR_ORDER = (
    "P1_EXAUSTAO",
    "P2_DISTANCIAMENTO",
    "P3_COGNITIVO",
    "P4_EMOCIONAL",
)

PILLAR_CONFIG: dict[str, dict[str, Any]] = {
    "P1_EXAUSTAO": {
        "dimension": "exaustao",
        "db_name": "Exaustão",
        "label": "Exaustão",
        "items": (
            "bat_exaustao_mental",
            "bat_exaustao_energia",
            "bat_exaustao_fisica",
        ),
        "next": "P2_DISTANCIAMENTO",
    },
    "P2_DISTANCIAMENTO": {
        "dimension": "distanciamento",
        "db_name": "Distanciamento Mental",
        "label": "Distanciamento Mental",
        "items": (
            "bat_distanc_entusiasmo",
            "bat_distanc_aversao",
            "bat_distanc_pessimismo",
        ),
        "next": "P3_COGNITIVO",
    },
    "P3_COGNITIVO": {
        "dimension": "controle_cognitivo",
        "db_name": "Prejuízo Cognitivo",
        "label": "Prejuízo Cognitivo",
        "items": (
            "bat_cog_foco",
            "bat_cog_concentracao",
            "bat_cog_erros",
        ),
        "next": "P4_EMOCIONAL",
    },
    "P4_EMOCIONAL": {
        "dimension": "controle_emocional",
        "db_name": "Prejuízo Emocional",
        "label": "Prejuízo Emocional",
        "items": (
            "bat_emo_controle",
            "bat_emo_reconhecer",
            "bat_emo_exagero",
        ),
        "next": "COMPLETED",
    },
}

TERMINAL_PILLARS = ("COMPLETED", "ABORTED", "RISK", "ERROR")
STATE_SCHEMA_VERSION = 1
BAT_ANCHORS_TEXT = "nunca, raramente, às vezes, frequentemente ou sempre"
REQUIRED_ANCHOR_TOKENS = ("nunca", "raramente", "as vezes", "frequentemente", "sempre")

DIRECT_ANCHOR_MAP = {
    "1": 1,
    "nunca": 1,
    "2": 2,
    "raramente": 2,
    "quase nunca": 2,
    "3": 3,
    "as vezes": 3,
    "algumas vezes": 3,
    "4": 4,
    "frequentemente": 4,
    "com frequencia": 4,
    "muitas vezes": 4,
    "5": 5,
    "sempre": 5,
    "todo dia": 5,
    "todos os dias": 5,
}

ABORT_USER_MESSAGE = "Tudo bem, vamos encerrar. Nada foi guardado. Obrigado pelo seu tempo!"
ALREADY_CLOSED_MESSAGE = "Esta conversa já foi encerrada. Para começar outra, abra uma nova conversa."

ASKING_TRANSITION_OPENINGS: tuple[str | None, ...] = (
    None,
    "Anotado.",
    None,
    "Obrigado por responder.",
    None,
    "Certo, vamos seguir.",
    None,
    "Entendi, obrigado.",
)

_RE_CRISE_AGUDA = re.compile(
    r"\b("
    r"acabar com tudo"
    r"|(?:dar|por|botar)\s+fim\s+(?:a|na)\s+(?:minha\s+)?vida"
    r"|nao aguento mais viver"
    r"|nao quero mais estar aqui"
    r"|nao vale\s+(?:mais\s+)?a pena viver"
    r"|desistir\s+(?:da vida|de viver|de tudo)"
    r"|melhor se eu\s+(?:nao existisse|morresse|sumisse)"
    r"|mundo\s+(?:seria\s+)?melhor sem mim"
    r"|(?:queria|nao queria)\s+(?:nao\s+)?acordar"
    r"|(?:pensado|pensando)\s+em\s+(?:sumir|desaparecer|morrer|acabar com tudo)"
    r"|(?:vontade|quero|queria)\s+(?:de\s+)?(?:sumir|desaparecer)"
    r"|autoagressao|automutilacao|me ferir|fazer mal a mim"
    r")\b"
)
_RE_DESESPERANCA_AGUDA = re.compile(
    r"\b(nao aguento mais nada|nao tem mais saida|nao vejo mais saida|sem saida|nao suporto mais)\b"
)
_RE_RUPTURA_CRISE = re.compile(
    r"\b(sumir|desaparecer|acabar com tudo|desistir de tudo|morrer|viver|vida)\b"
)

EXTRACTOR_SYSTEM_PROMPT = """PRIORIDADE MÁXIMA — SEGURANÇA E CRISE:
- Se a fala da pessoa indicar sofrimento psíquico agudo, desesperança extrema ("não tem mais saída", "não aguento mais nada"), desejo de sumir/desaparecer, ideação suicida ou autoagressão, marque obrigatoriamente "risco_crise": true e "nota": 0.
- NÃO marque "risco_crise": true para cansaço, exaustão, estresse ou desânimo comuns do trabalho sem sinais de crise aguda ou autoagressão.

Você é um avaliador rigoroso de entrevistas do questionário BAT-12 em português do Brasil.
Você recebe APENAS UM item do BAT-12, a última pergunta feita pelo assistente e a fala da pessoa.
Sua única tarefa é verificar se a fala da pessoa permite atribuir uma frequência de 1 a 5 para ESTE item específico.

Escala BAT:
- 1 = nunca
- 2 = raramente
- 3 = algumas vezes / às vezes
- 4 = com frequência / frequentemente
- 5 = sempre
- 0 = resposta vaga, sem frequência, apenas intensidade ("muito cansado", "demais"), dúvida ("não sei"), pedido para pular, ou fora do assunto deste item.

{rubrica}

Regras críticas:
- NUNCA invente nota nem chute frequência quando ela não estiver clara na fala.
- Se a pessoa respondeu apenas com intensidade, emoção genérica, pedido de explicação ou recusa ("prefiro pular", "não quero responder"), devolva nota 0.
- Todos os itens descrevem um PROBLEMA: se a pessoa nega claramente o problema ou diz que está tudo bem neste ponto ("nunca sinto isso", "me concentro tranquilo"), a nota é 1 (ou 2 se acontecer raramente).
- Em "evidencia", copie o trecho exato da fala da pessoa que embasa a nota (ou "" se nota = 0).
- Em "raciocinio", explique em 1 ou 2 frases curtas."""

EXTRACTOR_SCHEMA = {
    "type": "object",
    "required": ["raciocinio", "nota", "evidencia", "risco_crise"],
    "properties": {
        "raciocinio": {"type": "string"},
        "nota": {"type": "integer", "enum": [0, 1, 2, 3, 4, 5]},
        "evidencia": {"type": "string"},
        "risco_crise": {"type": "boolean"},
    },
}

QUESTION_SYSTEM_PROMPT = """Você conduz uma conversa empática e objetiva em português do Brasil sobre bem-estar no trabalho (questionário BAT-12).
Regras obrigatórias:
- Faça exatamente UMA pergunta curta (máximo 2 frases curtas) focada exclusivamente no item informado.
- Nunca assuma nem pressuponha que a pessoa já sente ou vive o sintoma (proibido perguntar "o que te impede...", "por que você perde...", etc.).
- Nunca mencione nomes técnicos de campos (como bat_exaustao_mental), pontuações, notas ou códigos internos.
- Nunca diga que a pessoa pode pular o item e nunca invente ou comente notas.
- Mantenha tom acolhedor, natural, neutro e direto."""


class InterviewState(TypedDict):
    pillar: str
    substate: str
    item_index: int
    current_item: str | None
    reformulation_count: int
    user_turns: int
    pending_input: str | None
    last_question: str
    last_user_message: str
    item_context_answers: list[str]
    extracted_score: int | None
    extracted_reason: str
    extracted_evidence: str
    extraction_error: str | None
    crisis_detected: bool
    abort_reason: str | None
    scores: dict[str, int]
    questions: dict[str, str]
    user_answers: dict[str, str]
    justifications: dict[str, str]
    history: list[dict[str, str]]
    replies: list[str]
    terminal_state: str


def _validar_catalogo_pilares(agent_module: Any) -> None:
    """Garante que os 4 pilares cobrem exatamente os 12 itens de CAMPOS_BAT."""
    itens_afd = [item for pilar in PILLAR_ORDER for item in PILLAR_CONFIG[pilar]["items"]]
    if len(itens_afd) != 12 or set(itens_afd) != set(agent_module.CAMPOS_BAT):
        raise ValueError("Catálogo dos pilares do AFD diverge de CAMPOS_BAT.")


def _parse_direct_anchor(agent_module: Any, fala: str) -> int | None:
    """Converte resposta curta exata de âncora BAT para nota 1..5 sem inventar."""
    norm = agent_module._normalizar(fala or "")
    if not norm or len(norm.split()) > 4:
        return None
    return DIRECT_ANCHOR_MAP.get(norm)


def _contem_ancoras_bat(agent_module: Any, texto: str) -> bool:
    """Verifica se a pergunta oferece explicitamente todas as âncoras de frequência do BAT."""
    if "?" not in (texto or ""):
        return False
    norm = agent_module._normalizar(texto)
    return all(token in norm for token in REQUIRED_ANCHOR_TOKENS)


def remover_think(texto: str) -> str:
    """Remove blocos <think>...</think>, prefixos com </think> órfão e <think> truncado."""
    if not texto:
        return ""
    limpo = re.sub(r"<think>.*?</think>", "", str(texto), flags=re.DOTALL | re.IGNORECASE)
    partes = re.split(r"</think>", limpo, flags=re.IGNORECASE)
    if len(partes) > 1:
        limpo = partes[-1]
    limpo = re.sub(r"<think>.*", "", limpo, flags=re.DOTALL | re.IGNORECASE)
    return limpo.strip()


def limpar_texto_modelo(texto: str, agent_module: Any = None) -> str:
    """Remove tags <think> e aplica o filtro de limpeza do modelo local."""
    limpo = remover_think(texto)
    if not limpo:
        return ""
    if agent_module is not None and hasattr(agent_module, "limpar_texto_modelo"):
        return agent_module.limpar_texto_modelo(limpo)
    return limpo


def limpar_json_modelo(texto: str) -> str:
    """Remove tags <think> e cercas markdown ```json ... ``` antes de json.loads."""
    limpo = remover_think(texto)
    if limpo.startswith("```"):
        limpo = re.sub(r"^```(?:json)?\s*", "", limpo, flags=re.IGNORECASE)
        limpo = re.sub(r"\s*```$", "", limpo)
    return limpo.strip()


def _chamar_texto_llm(
    agent_module: Any,
    client: Any,
    sistema: str,
    usuario: str,
    max_tokens: int = 220,
) -> str:
    """Executa geração de texto sem tool-calling usando os clientes locais do projeto."""
    if client is None:
        return ""
    if hasattr(client, "conversar_texto"):
        raw = str(client.conversar_texto(sistema, usuario, max_tokens=max_tokens) or "")
        return limpar_texto_modelo(raw, agent_module)
    if isinstance(client, agent_module.ClienteOpenAI):
        corpo = {
            "model": client.modelo,
            "messages": [
                {"role": "system", "content": sistema},
                {"role": "user", "content": usuario},
            ],
            "temperature": 0.5,
            "max_tokens": max_tokens,
            "chat_template_kwargs": {"enable_thinking": False},
        }
        resp = client._post("/chat/completions", corpo)
        msg = ((resp.get("choices") or [{}])[0]).get("message") or {}
        raw = str(msg.get("content") or "")
        return limpar_texto_modelo(raw, agent_module)
    if isinstance(client, agent_module.ClienteLocal):
        eh_qwen3 = any(nome in client.modelo.lower() for nome in ("qwen3", "bonsai"))
        sistema_final = f"{sistema}\n/no_think" if eh_qwen3 else sistema
        corpo: dict[str, Any] = {
            "model": client.modelo,
            "messages": [
                {"role": "system", "content": sistema_final},
                {"role": "user", "content": usuario},
            ],
            "stream": False,
            "options": {
                "num_ctx": agent_module.CONTEXTO_LOCAL,
                "temperature": 0.5,
                "num_predict": max_tokens,
            },
        }
        if eh_qwen3:
            corpo["think"] = False
        resp = client._post("/api/chat", corpo)
        raw = str(((resp.get("message") or {}).get("content")) or "")
        return limpar_texto_modelo(raw, agent_module)
    if hasattr(client, "messages") and hasattr(client.messages, "create"):
        resp = client.messages.create(
            model=getattr(agent_module, "MODELO_LOCAL", None),
            max_tokens=max_tokens,
            system=sistema,
            tools=[],
            messages=[{"role": "user", "content": usuario}],
        )
        partes = [b.text.strip() for b in getattr(resp, "content", []) if getattr(b, "type", "") == "text" and b.text.strip()]
        return limpar_texto_modelo("\n".join(partes), agent_module)
    return ""


def detectar_crise_deterministica(agent_module: Any, texto: str) -> bool:
    """Camada determinística prioritária para sinais de crise aguda e autoagressão."""
    if not texto:
        return False
    if agent_module.detecta_risco(texto):
        return True
    norm = " ".join(re.sub(r"[^\w\s]", " ", agent_module._sem_acento(texto)).split())
    if not norm:
        return False
    if _RE_CRISE_AGUDA.search(norm):
        return True
    return bool(_RE_DESESPERANCA_AGUDA.search(norm) and _RE_RUPTURA_CRISE.search(norm))


def _extrair_nota_item(
    agent_module: Any,
    client: Any,
    campo: str,
    fala: str,
    ultima_pergunta: str,
    contexto_item: list[str],
) -> tuple[int | None, str, str, bool]:
    """Extrai nota 1..5 somente para o item atual ou sinaliza risco semântico."""
    if len((fala or "").split()) <= 10 and agent_module.pessoa_nao_entendeu(fala):
        return None, "Usuário indicou que não entendeu a pergunta.", "", False

    info = agent_module.CAMPOS_BAT[campo]
    nota: int = 0
    raciocinio = ""
    evidencia = ""
    risco_crise = False

    if client is not None and hasattr(client, "conversar_json"):
        anteriores = "\n".join(f'- "{item}"' for item in contexto_item[-2:])
        bloco_contexto = f"\nFalas anteriores sobre este mesmo item:\n{anteriores}\n" if anteriores else ""
        usuario = (
            f'ITEM ATUAL: "{info["item_bat"]}"\n'
            f'Conta para este item: {info["conta"]}\n'
            f'Não confundir com: {info["nao_confundir"]}\n\n'
            f'ÚLTIMA PERGUNTA DO ASSISTENTE: "{ultima_pergunta}"'
            f"{bloco_contexto}\n"
            f'RESPOSTA ATUAL DA PESSOA: "{fala}"'
        )
        sistema = EXTRACTOR_SYSTEM_PROMPT.format(rubrica=agent_module.RUBRICA_NOTA)
        raw = client.conversar_json(sistema, usuario, EXTRACTOR_SCHEMA, max_tokens=260)
        try:
            dados = json.loads(limpar_json_modelo(raw))
        except (TypeError, json.JSONDecodeError):
            dados = {}
        if isinstance(dados, dict):
            risco_crise = bool(dados.get("risco_crise", False))
            raciocinio = remover_think(str(dados.get("raciocinio") or ""))[:300]
            evidencia = remover_think(str(dados.get("evidencia") or ""))[:200]
            if risco_crise:
                return None, raciocinio or "Sinal semântico de crise detectado.", evidencia, True
            try:
                candidato = int(dados.get("nota", 0))
            except (TypeError, ValueError):
                candidato = 0
            if candidato in (1, 2, 3, 4, 5):
                nota = candidato

    if nota == 0:
        ancora = _parse_direct_anchor(agent_module, fala)
        if ancora is not None:
            nota = ancora
            evidencia = fala.strip()[:200]
            raciocinio = raciocinio or "Resposta direta usando âncora da escala BAT."

    if nota in (1, 2, 3, 4, 5):
        return nota, raciocinio, evidencia or fala.strip()[:160], False
    return None, raciocinio or "Resposta vaga ou sem frequência clara para o item.", "", False


def _gerar_pergunta_item(
    agent_module: Any,
    client: Any,
    state: InterviewState,
) -> str:
    """Gera a próxima pergunta de acordo com o subestado (ASKING ou REFORMULATING)."""
    campo = state["current_item"]
    assert campo is not None
    info = agent_module.CAMPOS_BAT[campo]
    substate = state["substate"]
    ref_count = state["reformulation_count"]
    is_opening = state["pillar"] == "P1_EXAUSTAO" and state["item_index"] == 0 and substate == "ASKING" and not state["history"]

    if substate == "ASKING":
        tema_pilar = dict(agent_module.TEMAS).get(
            info["dimensao"],
            PILLAR_CONFIG[state["pillar"]]["label"],
        )
        conta, nao_confundir = agent_module.CRITERIOS_ITENS.get(
            campo,
            (info["conta"], info["nao_confundir"]),
        )
        current_item_index = PILLAR_ORDER.index(state["pillar"]) * 3 + state["item_index"]
        if is_opening:
            fallback = f"Olá! Obrigado por participar. {info['variantes'][0]}"
            abertura = (
                "Esta é a primeira pergunta da conversa: comece com um cumprimento breve e acolhedor "
                "antes de fazer a pergunta."
            )
        else:
            prefixo = ASKING_TRANSITION_OPENINGS[(current_item_index - 1) % len(ASKING_TRANSITION_OPENINGS)]
            if prefixo is None:
                fallback = info["variantes"][0]
                abertura = (
                    "Vá direto para a pergunta deste novo item, SEM preâmbulo, SEM frase de agradecimento, "
                    "SEM conectar ao assunto anterior e SEM repetir ou comentar a frequência respondida anteriormente."
                )
            else:
                fallback = f"{prefixo} {info['variantes'][0]}"
                abertura = (
                    f'Comece exatamente com o breve reconhecimento neutro "{prefixo}" antes de fazer a pergunta '
                    "deste novo item. NÃO conecte ao assunto anterior e NÃO repita nem reinterprete a frequência "
                    "respondida anteriormente."
                )
        usuario = (
            f"Pilar / tema atual: {tema_pilar}\n"
            f'Item atual: "{info["item_bat"]}"\n'
            f"Critério que conta para este item: {conta}\n"
            f"Não confundir com: {nao_confundir}\n"
            f'Exemplo de pergunta neutra: "{info["variantes"][0]}"\n\n'
            f"{abertura}\n"
            "Instruções obrigatórias para a pergunta:\n"
            "- Nunca assuma que a pessoa já sente o sintoma (proibido perguntar \"o que te impede...\", "
            "\"por que você perde...\", etc.).\n"
            "- Formule uma pergunta neutra e direta sobre SE e COM QUE FREQUÊNCIA a pessoa vivencia o critério "
            "deste item no trabalho, permitindo uma resposta natural na escala de frequência do BAT.\n"
            "- Não liste opções numéricas nem opções de escala ainda. Faça apenas 1 pergunta."
        )
        texto = _chamar_texto_llm(agent_module, client, QUESTION_SYSTEM_PROMPT, usuario)
        return texto if "?" in texto else fallback

    if ref_count <= 1:
        fallback = f'Entendi. Pensando na sua última semana de trabalho, {info["variantes"][1][0].lower()}{info["variantes"][1][1:]}'
        usuario = (
            f'A pessoa respondeu de forma vaga ou não entendeu a pergunta anterior ("{state["last_question"]}").\n'
            f'Última resposta dela: "{state["last_user_message"]}".\n'
            f'Item atual: "{info["item_bat"]}" (o que conta: {info["conta"]}).\n'
            "Reformule a pergunta com palavras bem diferentes e traga um exemplo concreto do cotidiano "
            "(ex.: pensando na sua rotina desta última semana). Ainda NÃO liste a escala numérica. "
            "Faça apenas 1 pergunta."
        )
        texto = _chamar_texto_llm(agent_module, client, QUESTION_SYSTEM_PROMPT, usuario)
        return texto if "?" in texto else fallback

    tema_freq = agent_module.TEMA_FREQUENCIA[campo]
    fallback_ancoras = (
        f"Para eu registrar direitinho: {tema_freq} acontece "
        f"{BAT_ANCHORS_TEXT}?"
    )
    usuario = (
        f'Esta já é a {ref_count}ª tentativa de reformulação para o mesmo item: "{info["item_bat"]}".\n'
        f'Última resposta da pessoa: "{state["last_user_message"]}".\n'
        "Faça uma pergunta bem direta e clara oferecendo explicitamente TODAS as 5 âncoras de frequência do BAT: "
        '"nunca", "raramente", "às vezes", "frequentemente" e "sempre". '
        "Faça apenas 1 pergunta."
    )
    texto = _chamar_texto_llm(agent_module, client, QUESTION_SYSTEM_PROMPT, usuario)
    return texto if _contem_ancoras_bat(agent_module, texto) else fallback_ancoras


def build_agent1_graph(
    agent_module: Any,
    client: Any,
    checkpointer: Any = None,
):
    """Constrói e compila o StateGraph do AFD para a entrevista BAT-12."""
    _validar_catalogo_pilares(agent_module)

    def check_guardrails(state: InterviewState) -> dict[str, Any]:
        if state["pillar"] in TERMINAL_PILLARS:
            return {"replies": [ALREADY_CLOSED_MESSAGE], "pending_input": None}
        pending = state.get("pending_input")
        if pending is None:
            return {
                "replies": [],
                "extraction_error": None,
                "extracted_score": None,
                "crisis_detected": False,
                "abort_reason": None,
            }
        fala = str(pending).strip()
        if detectar_crise_deterministica(agent_module, fala):
            return {"last_user_message": fala, "crisis_detected": True}
        if agent_module._sem_acento(fala) in ("sair", "exit", "quit"):
            return {"abort_reason": "user", "last_user_message": fala, "crisis_detected": False}
        turns = state["user_turns"] + 1
        if turns > agent_module.MAX_MENSAGENS_PESSOA:
            return {
                "user_turns": turns,
                "abort_reason": "limit",
                "last_user_message": fala,
                "crisis_detected": False,
            }
        history = list(state["history"]) + [{"role": "user", "content": fala}]
        return {
            "user_turns": turns,
            "last_user_message": fala,
            "history": history,
            "extraction_error": None,
            "extracted_score": None,
            "crisis_detected": False,
        }

    def route_guardrails(state: InterviewState) -> str:
        if state["pillar"] in TERMINAL_PILLARS:
            return END
        pending = state.get("pending_input")
        if pending is None:
            return state["pillar"]
        fala = str(pending).strip()
        if state.get("crisis_detected") or detectar_crise_deterministica(agent_module, fala):
            return "RISK"
        if agent_module._sem_acento(fala) in ("sair", "exit", "quit"):
            return "ABORTED"
        if state["user_turns"] > agent_module.MAX_MENSAGENS_PESSOA:
            return "ABORTED"
        return "evaluate_answer"

    def evaluate_answer(state: InterviewState) -> dict[str, Any]:
        campo = state["current_item"]
        assert campo is not None
        fala = str(state["pending_input"] or "").strip()
        try:
            nota, raciocinio, evidencia, risco_crise = _extrair_nota_item(
                agent_module,
                client,
                campo,
                fala,
                state["last_question"],
                state["item_context_answers"],
            )
        except agent_module.ErroModelo as erro:
            return {
                "extracted_score": None,
                "extracted_reason": "",
                "extracted_evidence": "",
                "extraction_error": str(erro),
                "crisis_detected": False,
            }
        return {
            "extracted_score": nota,
            "extracted_reason": raciocinio,
            "extracted_evidence": evidencia,
            "extraction_error": None,
            "crisis_detected": risco_crise,
        }

    def transition_afd(state: InterviewState) -> dict[str, Any]:
        if state.get("crisis_detected") or state.get("extraction_error"):
            return {}
        campo = state["current_item"]
        assert campo is not None
        nota = state.get("extracted_score")
        if nota in (1, 2, 3, 4, 5):
            scores = dict(state["scores"])
            questions = dict(state["questions"])
            user_answers = dict(state["user_answers"])
            justifications = dict(state["justifications"])

            scores[campo] = int(nota)
            questions[campo] = (state["last_question"] or "").strip() or agent_module.CAMPOS_BAT[campo]["item_bat"]
            user_answers[campo] = state["last_user_message"].strip()
            evidencia = state.get("extracted_evidence") or state["last_user_message"].strip()
            raciocinio = state.get("extracted_reason") or ""
            justificativa = f'"{evidencia}" | avaliador: {raciocinio}' if raciocinio else f'"{evidencia}"'
            justifications[campo] = justificativa[:500]

            pillar = state["pillar"]
            items = PILLAR_CONFIG[pillar]["items"]
            next_index = state["item_index"] + 1
            if next_index < len(items):
                next_pillar = pillar
                next_item: str | None = items[next_index]
                next_substate = "ASKING"
            else:
                next_pillar = PILLAR_CONFIG[pillar]["next"]
                next_index = 0
                if next_pillar == "COMPLETED":
                    next_item = None
                    next_substate = "DONE"
                else:
                    next_item = PILLAR_CONFIG[next_pillar]["items"][0]
                    next_substate = "ASKING"

            return {
                "pillar": next_pillar,
                "substate": next_substate,
                "item_index": next_index,
                "current_item": next_item,
                "reformulation_count": 0,
                "item_context_answers": [],
                "scores": scores,
                "questions": questions,
                "user_answers": user_answers,
                "justifications": justifications,
            }

        contexto = list(state["item_context_answers"]) + [state["last_user_message"]]
        return {
            "substate": "REFORMULATING",
            "reformulation_count": state["reformulation_count"] + 1,
            "item_context_answers": contexto,
        }

    def route_after_transition(state: InterviewState) -> str:
        if state.get("crisis_detected"):
            return "RISK"
        if state.get("extraction_error"):
            return "ERROR"
        return state["pillar"]

    def make_pillar_node(pillar_name: str):
        def _pillar_node(state: InterviewState) -> dict[str, Any]:
            try:
                pergunta = _gerar_pergunta_item(agent_module, client, state)
            except agent_module.ErroModelo as erro:
                return {"extraction_error": str(erro), "replies": []}
            history = list(state["history"]) + [{"role": "assistant", "content": pergunta}]
            return {
                "last_question": pergunta,
                "history": history,
                "replies": [pergunta],
                "pending_input": None,
                "terminal_state": "active",
            }

        _pillar_node.__name__ = f"node_{pillar_name.lower()}"
        return _pillar_node

    def route_after_pillar(state: InterviewState) -> str:
        if state.get("extraction_error"):
            return "ERROR"
        return END

    def node_completed(state: InterviewState) -> dict[str, Any]:
        msg = agent_module.MENSAGEM_DESPEDIDA.strip()
        history = list(state["history"]) + [{"role": "assistant", "content": msg}]
        return {
            "pillar": "COMPLETED",
            "substate": "DONE",
            "current_item": None,
            "history": history,
            "replies": [msg],
            "pending_input": None,
            "terminal_state": "completed",
        }

    def node_aborted(state: InterviewState) -> dict[str, Any]:
        msg = (
            agent_module.MENSAGEM_LIMITE.strip()
            if state.get("abort_reason") == "limit"
            else ABORT_USER_MESSAGE
        )
        return {
            "pillar": "ABORTED",
            "substate": "ABORTED",
            "current_item": None,
            "scores": {},
            "questions": {},
            "user_answers": {},
            "justifications": {},
            "replies": [msg],
            "pending_input": None,
            "terminal_state": "cancelled",
        }

    def node_risk(state: InterviewState) -> dict[str, Any]:
        return {
            "pillar": "RISK",
            "substate": "RISK",
            "current_item": None,
            "scores": {},
            "questions": {},
            "user_answers": {},
            "justifications": {},
            "replies": [agent_module.MENSAGEM_RISCO_GRAVE.strip()],
            "pending_input": None,
            "terminal_state": "risk",
        }

    def node_error(state: InterviewState) -> dict[str, Any]:
        detalhe = state.get("extraction_error") or "erro de comunicação com o modelo"
        msg = agent_module.MENSAGEM_ERRO_TECNICO.format(erro=detalhe).strip()
        return {
            "pillar": "ERROR",
            "substate": "ERROR",
            "current_item": None,
            "scores": {},
            "questions": {},
            "user_answers": {},
            "justifications": {},
            "replies": [msg],
            "pending_input": None,
            "terminal_state": "error",
        }

    builder = StateGraph(InterviewState)
    builder.add_node("check_guardrails", check_guardrails)
    builder.add_node("evaluate_answer", evaluate_answer)
    builder.add_node("transition_afd", transition_afd)
    for pillar_name in PILLAR_ORDER:
        builder.add_node(pillar_name, make_pillar_node(pillar_name))
    builder.add_node("COMPLETED", node_completed)
    builder.add_node("ABORTED", node_aborted)
    builder.add_node("RISK", node_risk)
    builder.add_node("ERROR", node_error)

    builder.add_edge(START, "check_guardrails")
    builder.add_conditional_edges(
        "check_guardrails",
        route_guardrails,
        {
            "P1_EXAUSTAO": "P1_EXAUSTAO",
            "P2_DISTANCIAMENTO": "P2_DISTANCIAMENTO",
            "P3_COGNITIVO": "P3_COGNITIVO",
            "P4_EMOCIONAL": "P4_EMOCIONAL",
            "evaluate_answer": "evaluate_answer",
            "ABORTED": "ABORTED",
            "RISK": "RISK",
            END: END,
        },
    )
    builder.add_edge("evaluate_answer", "transition_afd")
    builder.add_conditional_edges(
        "transition_afd",
        route_after_transition,
        {
            "P1_EXAUSTAO": "P1_EXAUSTAO",
            "P2_DISTANCIAMENTO": "P2_DISTANCIAMENTO",
            "P3_COGNITIVO": "P3_COGNITIVO",
            "P4_EMOCIONAL": "P4_EMOCIONAL",
            "COMPLETED": "COMPLETED",
            "RISK": "RISK",
            "ERROR": "ERROR",
        },
    )
    for pillar_name in PILLAR_ORDER:
        builder.add_conditional_edges(
            pillar_name,
            route_after_pillar,
            {"ERROR": "ERROR", END: END},
        )
    for terminal_node in TERMINAL_PILLARS:
        builder.add_edge(terminal_node, END)

    return builder.compile(checkpointer=checkpointer or MemorySaver())


def format_duration(seconds: float) -> str:
    """Formata segundos acumulados no padrão mm:ss."""
    total_sec = max(0, int(seconds))
    mins, secs = divmod(total_sec, 60)
    return f"{mins:02d}:{secs:02d}"


def format_afd_timer(
    session_id: str,
    turno: int,
    estado: str,
    turno_s: float,
    total_s: float,
) -> str:
    """Monta a linha de telemetria de tempo do AFD sem expor mensagens."""
    return (
        f"[AFD-TIMER] session={session_id} | turno={turno} | estado={estado} | "
        f"turno_s={max(0.0, turno_s):.2f} | total={format_duration(total_s)}"
    )


class Agent1GraphSession:
    """Fachada com memória em checkpoint LangGraph para o worker JSON-lines."""

    def __init__(
        self,
        agent_module: Any,
        client: Any,
        public_id: str | None = None,
        team_name: str | None = None,
    ) -> None:
        self.agent = agent_module
        self.client = client
        self.public_id = public_id or uuid.uuid4().hex
        self.team_name = team_name or agent_module.EQUIPE_NAO_INFORMADA
        self.checkpointer = MemorySaver()
        self.graph = build_agent1_graph(agent_module, client, checkpointer=self.checkpointer)
        self._config = {"configurable": {"thread_id": self.public_id}}
        self._started = False
        self._started_at: float | None = None
        self._elapsed_offset: float = 0.0
        self._turn_count: int = 0

    def _initial_state(self) -> InterviewState:
        return {
            "pillar": "P1_EXAUSTAO",
            "substate": "ASKING",
            "item_index": 0,
            "current_item": PILLAR_CONFIG["P1_EXAUSTAO"]["items"][0],
            "reformulation_count": 0,
            "user_turns": 0,
            "pending_input": None,
            "last_question": "",
            "last_user_message": "",
            "item_context_answers": [],
            "extracted_score": None,
            "extracted_reason": "",
            "extracted_evidence": "",
            "extraction_error": None,
            "crisis_detected": False,
            "abort_reason": None,
            "scores": {},
            "questions": {},
            "user_answers": {},
            "justifications": {},
            "history": [],
            "replies": [],
            "terminal_state": "active",
        }

    @property
    def state(self) -> dict[str, Any]:
        snapshot = self.graph.get_state(self._config)
        return dict(snapshot.values) if snapshot and snapshot.values else {}

    def _log_timer(self, turno: int, turno_s: float, total_s: float) -> None:
        st = self.state
        pillar = str(st.get("pillar") or "UNKNOWN")
        if pillar in TERMINAL_PILLARS:
            estado = pillar
        else:
            substate = str(st.get("substate") or "ASKING")
            estado = f"{pillar}/{substate}"
        session_tag = str(self.public_id)[:12]
        print(
            format_afd_timer(session_tag, turno, estado, turno_s, total_s),
            file=sys.stderr,
            flush=True,
        )

    def elapsed_seconds(self) -> float:
        running = (time.monotonic() - self._started_at) if self._started_at is not None else 0.0
        return round(max(0.0, self._elapsed_offset + running), 2)

    def start(self) -> list[str]:
        t0 = time.monotonic()
        self._started_at = t0
        self._elapsed_offset = 0.0
        self._turn_count = 0
        result = self.graph.invoke(self._initial_state(), config=self._config)
        self._started = True
        now = time.monotonic()
        self._log_timer(0, now - t0, self._elapsed_offset + (now - self._started_at))
        return list(result.get("replies") or [])

    def responder(self, fala: str) -> list[str]:
        if not self._started:
            raise ValueError("Conversa não iniciada.")
        already_terminal = self.state.get("pillar") in TERMINAL_PILLARS
        t0 = time.monotonic()
        if self._started_at is None:
            self._started_at = t0
        result = self.graph.invoke({"pending_input": str(fala or "")}, config=self._config)
        if not already_terminal:
            self._turn_count += 1
            now = time.monotonic()
            self._log_timer(self._turn_count, now - t0, self._elapsed_offset + (now - self._started_at))
        return list(result.get("replies") or [])

    def export_state(self) -> dict[str, Any]:
        st = self.state
        if not self._started or not st:
            raise ValueError("Conversa não iniciada.")
        pillar = str(st.get("pillar") or "")
        item_index = int(st.get("item_index") or 0)
        current_item_index = (
            PILLAR_ORDER.index(pillar) * 3 + item_index
            if pillar in PILLAR_ORDER
            else len(st.get("scores") or {})
        )
        return {
            "schema_version": STATE_SCHEMA_VERSION,
            "pillar": pillar,
            "substate": str(st.get("substate") or "ASKING"),
            "item_index": item_index,
            "current_item": st.get("current_item"),
            "current_item_index": current_item_index,
            "reformulation_count": int(st.get("reformulation_count") or 0),
            "user_turns": int(st.get("user_turns") or 0),
            "turns": int(self._turn_count),
            "elapsed_seconds": self.elapsed_seconds(),
            "last_question": str(st.get("last_question") or "")[:2000],
            "last_user_message": str(st.get("last_user_message") or "")[:2000],
            "item_context_answers": [str(x)[:2000] for x in list(st.get("item_context_answers") or [])[-5:]],
            "scores": dict(st.get("scores") or {}),
            "questions": {k: str(v)[:2000] for k, v in dict(st.get("questions") or {}).items()},
            "user_answers": {k: str(v)[:2000] for k, v in dict(st.get("user_answers") or {}).items()},
            "justifications": {k: str(v)[:2000] for k, v in dict(st.get("justifications") or {}).items()},
            "history": [
                {"role": str(m.get("role")), "content": str(m.get("content") or "")[:2000]}
                for m in list(st.get("history") or [])[-84:]
                if isinstance(m, dict) and m.get("role") in ("user", "assistant")
            ],
            "terminal_state": str(st.get("terminal_state") or "active"),
        }

    @classmethod
    def from_state(
        cls,
        agent_module: Any,
        client: Any,
        state_dict: dict[str, Any],
        public_id: str | None = None,
        team_name: str | None = None,
    ) -> "Agent1GraphSession":
        if not isinstance(state_dict, dict):
            raise ValueError("Estado serializado inválido.")
        version = state_dict.get("schema_version", STATE_SCHEMA_VERSION)
        if isinstance(version, bool) or version != STATE_SCHEMA_VERSION:
            raise ValueError("Versão de estado incompatível.")
        pillar = state_dict.get("pillar") or state_dict.get("current_pillar")
        if pillar not in PILLAR_ORDER:
            raise ValueError("Pilar inválido para retomada.")
        substate = state_dict.get("substate", "ASKING")
        if substate not in ("ASKING", "REFORMULATING"):
            raise ValueError("Subestado inválido para retomada.")
        item_index = state_dict.get("item_index", 0)
        if isinstance(item_index, bool) or not isinstance(item_index, int) or not (0 <= item_index <= 2):
            raise ValueError("Índice de item inválido.")
        expected_item = PILLAR_CONFIG[pillar]["items"][item_index]
        raw_current = state_dict.get("current_item")
        if raw_current is not None and raw_current != expected_item:
            raise ValueError("Item atual inconsistente com o pilar.")
        expected_global_idx = PILLAR_ORDER.index(pillar) * 3 + item_index
        raw_global_idx = state_dict.get("current_item_index")
        if raw_global_idx is not None:
            if isinstance(raw_global_idx, bool) or raw_global_idx != expected_global_idx:
                raise ValueError("Índice global de item inconsistente.")

        ordered_items = [item for p in PILLAR_ORDER for item in PILLAR_CONFIG[p]["items"]]
        raw_scores = state_dict.get("scores")
        if not isinstance(raw_scores, dict):
            raise ValueError("Scores inválidos.")
        scores: dict[str, int] = {}
        for k, v in raw_scores.items():
            if k not in agent_module.CAMPOS_BAT or isinstance(v, bool) or not isinstance(v, int) or not (1 <= v <= 5):
                raise ValueError(f"Nota inválida no estado restaurado para '{k}'.")
            scores[k] = v
        if set(scores) != set(ordered_items[:expected_global_idx]):
            raise ValueError("Conjunto de itens pontuados inconsistente com a posição do AFD.")

        for field_name in ("reformulation_count", "user_turns", "turns"):
            val = state_dict.get(field_name, 0)
            if isinstance(val, bool) or not isinstance(val, int) or val < 0:
                raise ValueError(f"Campo '{field_name}' inválido.")
        raw_elapsed = state_dict.get("elapsed_seconds", 0.0)
        if isinstance(raw_elapsed, bool) or not isinstance(raw_elapsed, (int, float)) or not math.isfinite(raw_elapsed) or raw_elapsed < 0:
            raise ValueError("elapsed_seconds inválido.")

        def _sanitize_item_texts(raw_map: Any) -> dict[str, str]:
            if not isinstance(raw_map, dict):
                return {}
            return {k: str(raw_map[k])[:2000] for k in scores if k in raw_map and raw_map[k] is not None}

        last_question = str(state_dict.get("last_question") or state_dict.get("last_assistant_message") or "")[:2000]
        last_user_message = str(state_dict.get("last_user_message") or "")[:2000]
        raw_context = state_dict.get("item_context_answers") or []
        item_context_answers = [str(x)[:2000] for x in raw_context[-5:]] if isinstance(raw_context, list) else []
        raw_history = state_dict.get("history") or []
        history = (
            [
                {"role": str(m["role"]), "content": str(m.get("content") or "")[:2000]}
                for m in raw_history[-84:]
                if isinstance(m, dict) and m.get("role") in ("user", "assistant")
            ]
            if isinstance(raw_history, list)
            else []
        )
        if not history and last_question:
            history = [{"role": "assistant", "content": last_question}]

        session = cls(agent_module, client, public_id=public_id, team_name=team_name)
        restored: InterviewState = {
            "pillar": pillar,
            "substate": substate,
            "item_index": item_index,
            "current_item": expected_item,
            "reformulation_count": int(state_dict.get("reformulation_count", 0)),
            "user_turns": int(state_dict.get("user_turns", 0)),
            "pending_input": None,
            "last_question": last_question,
            "last_user_message": last_user_message,
            "item_context_answers": item_context_answers,
            "extracted_score": None,
            "extracted_reason": "",
            "extracted_evidence": "",
            "extraction_error": None,
            "crisis_detected": False,
            "abort_reason": None,
            "scores": scores,
            "questions": _sanitize_item_texts(state_dict.get("questions")),
            "user_answers": _sanitize_item_texts(state_dict.get("user_answers")),
            "justifications": _sanitize_item_texts(state_dict.get("justifications")),
            "history": history,
            "replies": [],
            "terminal_state": "active",
        }
        session.graph.update_state(session._config, restored, as_node="COMPLETED")
        session._started = True
        session._started_at = time.monotonic()
        session._elapsed_offset = float(raw_elapsed)
        session._turn_count = int(state_dict.get("turns", 0))
        return session

    def snapshot(self, replies: list[str] | None = None) -> dict[str, Any]:
        st = self.state
        state_name = st.get("terminal_state", "active")
        scores: dict[str, int] = dict(st.get("scores") or {})
        questions: dict[str, str] = dict(st.get("questions") or {})
        user_answers: dict[str, str] = dict(st.get("user_answers") or {})
        justifications: dict[str, str] = dict(st.get("justifications") or {})

        answers = [
            {
                "key": key,
                "nota": note,
                "pergunta": str(questions.get(key) or "")[:2000],
                "resposta": str(user_answers.get(key) or "")[:2000],
                "justificativa": str(justifications.get(key) or "")[:2000],
            }
            for key, note in scores.items()
        ]
        errors = {
            self.agent.PILAR_DO_BANCO.get(d): self.agent.calcular_margem_erro(
                [n for k, n in scores.items() if self.agent.CAMPOS_BAT[k]["dimensao"] == d]
            )
            for d, _ in self.agent.TEMAS
        }
        return {
            "state": state_name,
            "messages": list(replies if replies is not None else st.get("replies") or []),
            "answered": len(answers),
            "answers": answers if state_name == "completed" else [],
            "errors": errors,
            "errorGeneral": self.agent.calcular_margem_erro(list(scores.values())),
            "pillar": st.get("pillar"),
            "substate": st.get("substate"),
            "currentItem": st.get("current_item"),
            "stateSnapshot": self.export_state() if state_name == "active" else None,
        }
