"""Orquestrador em LangGraph: Agente 1 (coleta) -> SQLite -> Agente 2 (PDF de equipe ou individual)."""

import argparse
from pathlib import Path
import sys
from typing_extensions import TypedDict

from langgraph.graph import END, START, StateGraph

RAIZ = Path(__file__).resolve().parent.parent
if str(RAIZ) not in sys.path:
    sys.path.insert(0, str(RAIZ))

from agentes import agente1, criaDoc
from banco import database


class Estado(TypedDict, total=False):
    modo: str
    id_equipe: int
    id_avaliacao: int
    usuario: str
    arquivo_saida: str
    status: str
    erro: str
    pdf: str
    codigo: str
    data: str


def criar_fluxo(*, pasta_saida: str | Path | None = None, entrada=input, saida=print):
    """Monta o grafo LangGraph: START -> agente_1 -> agente_2 -> END.

    O estado compartilhado trafega apenas os IDs salvos (id_equipe, id_avaliacao e modo),
    nunca o texto livre da conversa.
    """
    def executar_agente_1(estado: Estado) -> Estado:
        saida("[LangGraph] agente_1: iniciando coleta")
        sessao = agente1.conversar(
            agente1.criar_cliente(),
            entrada=entrada,
            saida=saida,
        )
        if (
            sessao is None
            or not sessao.concluida
            or sessao.id_avaliacao is None
            or sessao.id_equipe is None
        ):
            return {"status": "coleta_nao_salva"}

        saida(
            f"[LangGraph] coleta salva: avaliação {sessao.id_avaliacao} "
            f"(equipe ID {sessao.id_equipe} — {sessao.equipe})"
        )
        return {
            "id_avaliacao": sessao.id_avaliacao,
            "id_equipe": sessao.id_equipe,
            "status": "coleta_salva",
        }

    def executar_agente_2(estado: Estado) -> Estado:
        modo = estado.get("modo") or "equipe"
        if modo == "individual":
            pasta = pasta_saida if pasta_saida is not None else criaDoc.PASTA_RELATORIOS_INDIVIDUAIS
            alvo = (
                f"avaliação {estado['id_avaliacao']}"
                if estado.get("id_avaliacao") is not None
                else f"usuário {estado.get('usuario')}"
            )
            saida(f"[LangGraph] agente_2: gerando relatório individual ({alvo})")
            pdf = criaDoc.gerar_relatorio_usuario(
                usuario=estado.get("usuario"),
                id_avaliacao=estado.get("id_avaliacao"),
                pasta_saida=pasta,
                arquivo_saida=estado.get("arquivo_saida"),
            )
            saida(f"[LangGraph] PDF individual gerado: {pdf}")
            return {"pdf": pdf, "status": "concluido"}

        id_equipe = estado["id_equipe"]
        existente = database.buscar_relatorio_do_mes(id_equipe)
        if existente:
            # Um relatório por equipe por mês: não gera outro, nem depois de uma conversa nova.
            return {"status": "relatorio_ja_existe", "codigo": existente["codigo"], "data": existente["data"]}
        pasta = pasta_saida if pasta_saida is not None else criaDoc.PASTA_RELATORIOS_EQUIPES
        saida(f"[LangGraph] agente_2: gerando relatório geral da equipe {id_equipe}")
        pdf = criaDoc.gerar_relatorio_equipe(id_equipe=id_equipe, pasta_saida=pasta)
        saida(f"[LangGraph] PDF geral da equipe gerado: {pdf}")
        return {"pdf": pdf, "status": "concluido"}

    def proteger(funcao):
        def executar(estado: Estado) -> Estado:
            try:
                return funcao(estado)
            except Exception as erro:
                return {"status": "falha", "erro": f"{type(erro).__name__}: {erro}"}
        return executar

    def rotear_inicio(estado: Estado) -> str:
        modo = estado.get("modo") or "equipe"
        if modo == "individual" and (
            estado.get("id_avaliacao") is not None or estado.get("usuario") is not None
        ):
            return "agente_2"
        if modo == "equipe" and estado.get("id_equipe") is not None:
            return "agente_2"
        return "agente_1"

    grafo = StateGraph(Estado)
    grafo.add_node("agente_1", proteger(executar_agente_1))
    grafo.add_node("agente_2", proteger(executar_agente_2))

    grafo.add_conditional_edges(START, rotear_inicio)
    grafo.add_conditional_edges(
        "agente_1",
        lambda e: "agente_2" if e.get("status") == "coleta_salva" else END,
    )
    grafo.add_edge("agente_2", END)
    return grafo.compile()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--modo",
        choices=("equipe", "individual"),
        default=None,
        help="Modo de geração do relatório no Agente 2: 'equipe' (padrão) ou 'individual'.",
    )
    parser.add_argument(
        "--equipe",
        type=str,
        default=None,
        help='Nome (ex.: "Equipe Vendas") ou ID da equipe para pular o Agente 1 e gerar direto o relatório.',
    )
    parser.add_argument(
        "--avaliacao-id",
        "--avaliacao",
        dest="avaliacao_id",
        type=int,
        default=None,
        help="ID da avaliação para pular o Agente 1 e gerar direto o relatório individual no Agente 2.",
    )
    parser.add_argument(
        "--usuario",
        type=str,
        default=None,
        help="ID ou Login do usuário para pular o Agente 1 e gerar direto o relatório individual no Agente 2.",
    )
    parser.add_argument("--banco", type=Path, help="Caminho do banco SQLite.")
    parser.add_argument(
        "--saida",
        type=Path,
        default=None,
        help="Pasta de saída para o PDF (padrão: relatorios/equipes ou relatorios/individual).",
    )
    parser.add_argument(
        "--arquivo-saida",
        type=Path,
        default=None,
        help="Caminho exato do arquivo PDF de saída no modo individual (opcional).",
    )
    args = parser.parse_args()

    if args.equipe is not None and (args.avaliacao_id is not None or args.usuario is not None):
        parser.error("--equipe não pode ser combinado com --avaliacao-id ou --usuario.")

    if args.modo is None:
        modo = "individual" if (args.avaliacao_id is not None or args.usuario is not None) else "equipe"
    else:
        modo = args.modo

    if modo == "equipe" and (args.avaliacao_id is not None or args.usuario is not None):
        parser.error("--avaliacao-id e --usuario exigem --modo individual.")
    if modo == "individual" and args.equipe is not None:
        parser.error("--equipe não pode ser usado com --modo individual.")

    if args.banco:
        database.DB_PATH = args.banco
    database.DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    database.init_db()

    estado_inicial: Estado = {"modo": modo}
    if args.equipe is not None:
        if args.equipe.isdigit():
            equipe = next((e for e in database.listar_equipes() if e["id"] == int(args.equipe)), None)
            equipe = {"id": equipe["id"], "nome": equipe["nome"]} if equipe else None
        else:
            equipe = database.buscar_equipe_por_nome(args.equipe)
        if equipe is None:
            print(f'Equipe "{args.equipe}" não encontrada. Equipes cadastradas:')
            for e in database.listar_equipes():
                print(f'  - {e["nome"]} (ID {e["id"]})')
            return 1

        estado_inicial["id_equipe"] = equipe["id"]
    if args.avaliacao_id is not None:
        estado_inicial["id_avaliacao"] = args.avaliacao_id
    if args.usuario is not None:
        estado_inicial["usuario"] = args.usuario
    if args.arquivo_saida is not None:
        estado_inicial["arquivo_saida"] = str(args.arquivo_saida)

    try:
        resultado = criar_fluxo(pasta_saida=args.saida).invoke(estado_inicial)
    except (KeyboardInterrupt, EOFError):
        print("Execução interrompida.")
        return 1

    if resultado.get("status") == "falha":
        print("Falha no fluxo:", resultado.get("erro"), file=sys.stderr)
        if modo == "individual" and resultado.get("id_avaliacao"):
            print(
                f"A coleta permanece salva na avaliação {resultado['id_avaliacao']}. "
                f"Use --modo individual --avaliacao-id {resultado['id_avaliacao']} para gerar o relatório novamente."
            )
        elif resultado.get("id_equipe"):
            print(
                f"A coleta permanece salva na equipe {resultado['id_equipe']}. "
                f"Use --equipe {resultado['id_equipe']} para gerar o relatório novamente."
            )
        return 1

    if resultado.get("status") == "coleta_nao_salva":
        print("Coleta não salva; o Agente 2 não foi acionado.")

    if resultado.get("status") == "relatorio_ja_existe":
        codigo = resultado["codigo"]
        if resultado.get("id_avaliacao"):
            print("Suas respostas foram salvas e vão entrar no relatório do próximo mês.")
        print(f"Esta equipe já tem o relatório deste mês: {codigo} (gerado em {resultado['data']}).")
        print("Um novo relatório desta equipe só pode ser gerado no próximo mês.")
        print(f"Para ver o relatório deste mês: python -m agentes.criaDoc --recriar {codigo}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
