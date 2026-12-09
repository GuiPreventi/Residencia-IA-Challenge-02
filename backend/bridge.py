"""Adapter for the project's existing agent and report templates, using JSON stdin/stdout."""
import contextlib
import io
import json
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "upstream"))


def run(payload):
    if payload["operation"] == "analyze":
        workdir = Path(os.environ.get("AGENT_WORKDIR", str(ROOT / "upstream"))).resolve()
        if not (workdir / "BancoDados").is_dir():
            raise RuntimeError("Base RAG BancoDados não encontrada. Configure AGENT_WORKDIR com a base indexada do projeto.")
        os.chdir(workdir)
        import criaDoc
        import rag
        if not rag.collection.count():
            raise RuntimeError("A base RAG está vazia. Indexe os documentos reais do projeto antes de gerar análises.")
        context, sources = criaDoc.buscar_contexto_completo_rag(payload["dados"], mostrar_bastidores=False)
        if not sources:
            raise RuntimeError("Nenhuma referência relevante foi recuperada do RAG. A análise não será inventada.")
        # The web backend has already called the real chart API before requesting analysis.
        # If the agent invokes its tool, reuse that same response rather than making another chart.
        criaDoc.gerar_grafico_evolucao = lambda *args, **kwargs: payload.get("grafico_b64")
        analysis, _ = criaDoc.executar_agente_2(payload["dados"], context, individual=payload.get("individual", False))
        return {"analise": analysis.model_dump(), "fontes": sources}

    if payload["operation"] == "anonymize":
        # Nomes e apelidos viram [pessoa] com o spaCy. Pronomes e cargos ficam com a lista do Node.
        from anonimizar import anonimizar
        return {"textos": anonimizar(payload["textos"])}

    if payload["operation"] == "render":
        from jinja2 import Environment, select_autoescape
        snapshot = payload["snapshot"]
        individual = payload["individual"]
        template = (ROOT / "templates" / ("individual.html" if individual else "equipe.html")).read_text(encoding="utf-8")
        if not individual:
            # RH receives only the aggregate blocks. Individual records never cross this boundary.
            template = template.split("<!-- BLOCO 2:")[0] + "</body></html>"
        env = Environment(autoescape=select_autoescape(default_for_string=True))
        analysis = snapshot.get("analise") or {}
        return {"html": env.from_string(template).render(
            grupo=snapshot.get("grupo"), membros=[], dados=snapshot.get("dados"),
            analise=analysis, grafico_b64=snapshot.get("grafico_b64"),
            fontes=snapshot.get("fontes", []), fontes_rag=snapshot.get("fontes", []),
            medicoes_validas=sum(h.get("score_geral") is not None for h in snapshot.get("dados", {}).get("historico", [])),
            simulado=False,
        )}
    if payload["operation"] == "pdf":
        from ambiente_pdf import configurar_bibliotecas_pdf
        configurar_bibliotecas_pdf()
        from weasyprint import HTML
        import base64
        return {"pdf": base64.b64encode(HTML(string=payload["html"]).write_pdf()).decode("ascii")}
    raise ValueError("Operação desconhecida")


if __name__ == "__main__":
    try:
        request = json.load(sys.stdin)
        with contextlib.redirect_stdout(io.StringIO()):
            result = run(request)
        json.dump(result, sys.stdout, ensure_ascii=False, allow_nan=False)
    except Exception as error:
        json.dump({"error": f"{type(error).__name__}: {error}"}, sys.stdout, ensure_ascii=False)
        sys.exit(1)
