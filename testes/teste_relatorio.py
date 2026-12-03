"""Cria uma equipe com dados FICTÍCIOS no banco para testar o Agente 2 sem precisar conversar com o Agente 1.

Uso (você escolhe o nome da equipe):
    python -m testes.teste_relatorio "Equipe Vendas"
Depois gere o relatório pelo nome:
    python main.py --equipe "Equipe Vendas"

Não apaga nada do banco: só acrescenta a equipe de teste.
"""

from pathlib import Path
import statistics
import sys

RAIZ = Path(__file__).resolve().parent.parent
if str(RAIZ) not in sys.path:
    sys.path.insert(0, str(RAIZ))

from banco.database import (
    _calcular_sem,
    criar_equipe,
    criar_usuario,
    init_db,
    salvar_avaliacao_agente1,
    salvar_relatorio_agente2,
)

ITENS = [
    ("Exaustão", "Cansaço mental no trabalho"),
    ("Exaustão", "Dificuldade de recuperar a energia depois do trabalho"),
    ("Exaustão", "Cansaço físico no trabalho"),
    ("Distanciamento Mental", "Dificuldade de encontrar entusiasmo pelo trabalho"),
    ("Distanciamento Mental", "Aversão ao trabalho"),
    ("Distanciamento Mental", "Cinismo sobre o significado do trabalho"),
    ("Prejuízo Cognitivo", "Dificuldade de manter o foco"),
    ("Prejuízo Cognitivo", "Dificuldade de concentração"),
    ("Prejuízo Cognitivo", "Erros por estar com a cabeça em outra coisa"),
    ("Prejuízo Emocional", "Dificuldade de controlar as emoções"),
    ("Prejuízo Emocional", "Não se reconhecer nas reações emocionais"),
    ("Prejuízo Emocional", "Reações exageradas sem querer"),
]

# Notas de 1 a 5 de cada membro fictício, na mesma ordem dos ITENS.
MEMBROS = {
    "teste_membro_01": [4, 4, 3, 3, 2, 2, 4, 3, 3, 2, 1, 2],
    "teste_membro_02": [3, 4, 4, 2, 2, 1, 3, 3, 2, 2, 2, 1],
    "teste_membro_03": [4, 3, 3, 3, 3, 2, 3, 4, 3, 1, 1, 2],
}

PERIODO = "2026-12"


def main() -> None:
    init_db()
    nome = " ".join(sys.argv[1:]).strip() or input("Nome da equipe de teste: ").strip()
    if not nome:
        print("Informe o nome da equipe.")
        return
    try:
        id_equipe = criar_equipe(nome)
    except ValueError as erro:
        print(f"{erro} Escolha outro nome ou use a equipe que já existe.")
        return

    # Dois relatórios anteriores fictícios, só para a API conseguir desenhar o gráfico de evolução.
    for data, score in [("2026-10-01", 2.30), ("2026-11-01", 2.55)]:
        salvar_relatorio_agente2(
            id_equipe=id_equipe, data_relatorio=data, score_geral=score, margem_erro_geral=None,
            score_pilares={}, margem_erro_pilares={},
            analise="Dados fictícios de teste.", conclusao="Dados fictícios de teste.",
        )

    for login, notas in MEMBROS.items():
        id_usuario = criar_usuario(f"equipe{id_equipe}_{login}", "-", id_equipe)  # login único por equipe
        pilares: dict[str, list[int]] = {}
        respostas = []
        for (pilar, item), nota in zip(ITENS, notas):
            pilares.setdefault(pilar, []).append(nota)
            respostas.append({
                "pilar": pilar,
                "pergunta": item,
                "resposta": "(resposta fictícia de teste)",
                "nota": nota,
                "justificativa": "Dado fictício criado pelo teste_relatorio.py.",
            })
        salvar_avaliacao_agente1(
            id_usuario=id_usuario,
            data=PERIODO,
            score_geral=round(statistics.mean(notas), 2),
            margem_erro_geral=_calcular_sem(notas),
            score_pilares={p: round(statistics.mean(v), 2) for p, v in pilares.items()},
            margem_erro_pilares={p: _calcular_sem(v) for p, v in pilares.items()},
            respostas=respostas,
        )

    print(f'Equipe "{nome}" criada com dados fictícios (ID {id_equipe}).')
    print(f'Agora rode: python main.py --equipe "{nome}"')


if __name__ == "__main__":
    main()
