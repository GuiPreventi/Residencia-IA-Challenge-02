import json
import math
import re
import unicodedata
import sqlite3
import statistics
from datetime import date
from pathlib import Path

DB_PATH = Path("burnout_prototype.db")


def _calcular_sem(valores: list[float]) -> float | None:
    """Calcula o Erro Padrão da Média (SEM = desvio_padrao_amostral / sqrt(n))."""
    if len(valores) < 2:
        return None
    return round(statistics.stdev(valores) / math.sqrt(len(valores)), 2)


# =====================================================================
# FUNÇÕES DE ESCRITA (Admin e Agente 1)
# =====================================================================
def _nome_comparavel(nome: str) -> str:
    """Nome sem acentos, sem espaços extras e em minúsculas, para comparar equipes."""
    sem_acento = unicodedata.normalize("NFKD", str(nome)).encode("ascii", "ignore").decode("ascii")
    return " ".join(sem_acento.split()).lower()


def codigo_relatorio(nome_equipe: str, data_relatorio: str) -> str:
    """Código legível do relatório: nome da equipe + mês (AAAA-MM), o mesmo usado no nome do PDF.
    Como cada equipe só tem um relatório por mês, o código não se repete."""
    nome_limpo = re.sub(r"[^\w\-]+", "_", nome_equipe or "grupo").strip("_")
    return f"{nome_limpo}_{str(data_relatorio)[:7]}"


def buscar_equipe_por_nome(nome: str) -> dict | None:
    """Acha a equipe pelo nome (ignora maiúsculas, acentos e espaços extras)."""
    with get_connection() as conn:
        for linha in conn.execute("SELECT IdEquipe, NomeEquipe FROM Equipe"):
            if _nome_comparavel(linha["NomeEquipe"]) == _nome_comparavel(nome):
                return {"id": linha["IdEquipe"], "nome": linha["NomeEquipe"]}
    return None


def buscar_relatorio_do_mes(id_equipe: int, mes: str | None = None) -> dict | None:
    """Devolve o relatório da equipe no mês (AAAA-MM; o mês atual, se não informado), ou None se não existir."""
    mes = mes or date.today().strftime("%Y-%m")
    with get_connection() as conn:
        linha = conn.execute(
            """SELECT CodigoRelatorio, DataRelatorio FROM RelatorioEquipe
               WHERE IdEquipe = ? AND substr(DataRelatorio, 1, 7) = ?""",
            (id_equipe, mes),
        ).fetchone()
    return {"codigo": linha["CodigoRelatorio"], "data": linha["DataRelatorio"]} if linha else None


def criar_equipe(nome: str) -> int:
    """Cria a equipe. Não permite duas equipes com o mesmo nome (ignora maiúsculas, acentos e espaços)."""
    nome_limpo = " ".join(str(nome).split()).strip()
    with get_connection() as conn:
        for linha in conn.execute("SELECT NomeEquipe FROM Equipe"):
            if _nome_comparavel(linha["NomeEquipe"]) == _nome_comparavel(nome_limpo):
                raise ValueError(f'Já existe uma equipe chamada "{linha["NomeEquipe"]}".')
        cur = conn.execute("INSERT INTO Equipe (NomeEquipe) VALUES (?)", (nome_limpo,))
        return cur.lastrowid


def listar_equipes() -> list[dict]:
    """Retorna as equipes cadastradas no banco em ordem de criação, com contagem de avaliações."""
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT
                e.IdEquipe,
                e.NomeEquipe,
                COUNT(DISTINCT CASE WHEN u.IsRH = 0 AND u.IsAdm = 0 AND a.IdAvaliacao IS NOT NULL THEN u.IdUsuario END) AS MembrosAvaliados,
                COUNT(CASE WHEN u.IsRH = 0 AND u.IsAdm = 0 THEN a.IdAvaliacao END) AS TotalAvaliacoes
            FROM Equipe e
            LEFT JOIN Usuario u ON u.IdEquipe = e.IdEquipe
            LEFT JOIN Avaliacao a ON a.IdUsuario = u.IdUsuario
            GROUP BY e.IdEquipe, e.NomeEquipe
            ORDER BY e.IdEquipe ASC
            """
        ).fetchall()
        return [
            {
                "id": r["IdEquipe"],
                "nome": r["NomeEquipe"],
                "membros_avaliados": r["MembrosAvaliados"],
                "total_avaliacoes": r["TotalAvaliacoes"],
            }
            for r in rows
        ]


def criar_usuario(
    login: str, senha: str, id_equipe: int | None = None, is_rh: int = 0, is_adm: int = 0
) -> int:
    with get_connection() as conn:
        cur = conn.execute(
            "INSERT INTO Usuario (Login, Senha, IsRH, IsAdm, IdEquipe) VALUES (?, ?, ?, ?, ?)",
            (login, senha, is_rh, is_adm, id_equipe),
        )
        return cur.lastrowid


def salvar_avaliacao_agente1(
    id_usuario: int,
    data: str,
    score_geral: float | None,
    margem_erro_geral: float | None,
    score_pilares: dict,
    margem_erro_pilares: dict,
    respostas: list[dict],
) -> int:
    """Salva a avaliação individual e todas as respostas do Agente 1 na mesma transação."""
    with get_connection() as conn:
        cur = conn.execute(
            """
            INSERT INTO Avaliacao (
                IdUsuario, Data, ScoreGeral, MargemErroGeral, ScorePilaresJSON, MargemErroPilaresJSON
            ) VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                id_usuario,
                data,
                score_geral,
                margem_erro_geral,
                json.dumps(score_pilares, ensure_ascii=False),
                json.dumps(margem_erro_pilares, ensure_ascii=False),
            ),
        )
        id_avaliacao = cur.lastrowid

        for r in respostas:
            conn.execute(
                """
                INSERT INTO Respostas (
                    IdAvaliacao, Pilar, Pergunta, Resposta, Nota, JustificativaAgente
                ) VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    id_avaliacao,
                    r["pilar"],
                    r["pergunta"],
                    r["resposta"],
                    r["nota"],
                    r["justificativa"],
                ),
            )
        return id_avaliacao


# =====================================================================
# FUNÇÕES DE LEITURA E ESCRITA DO AGENTE 2
# =====================================================================
def buscar_dados_equipe_para_relatorio(id_equipe: int) -> dict:
    """Busca os dados do banco, consolida os scores do grupo e monta o dicionário para o Agente 2 e o PDF."""
    with get_connection() as conn:
        equipe = conn.execute(
            "SELECT * FROM Equipe WHERE IdEquipe = ?", (id_equipe,)
        ).fetchone()
        if not equipe:
            raise ValueError(f"Equipe {id_equipe} não encontrada.")

        # 1. Histórico anterior da equipe (para o gráfico temporal)
        historico_rows = conn.execute(
            "SELECT DataRelatorio, ScoreGeral FROM RelatorioEquipe "
            "WHERE IdEquipe = ? AND substr(DataRelatorio, 1, 7) <> ? ORDER BY DataRelatorio ASC",
            (id_equipe, date.today().strftime("%Y-%m")),
        ).fetchall()
        historico_grupo = [
            {"data": row["DataRelatorio"], "score_geral": row["ScoreGeral"]}
            for row in historico_rows
        ]

        # 2. Membros da equipe (ignora usuários marcados como RH ou ADM)
        usuarios = conn.execute(
            "SELECT IdUsuario, Login FROM Usuario WHERE IdEquipe = ? AND IsRH = 0 AND IsAdm = 0",
            (id_equipe,),
        ).fetchall()

        membros = []
        for idx, user in enumerate(usuarios, start=1):
            avaliacoes = conn.execute(
                "SELECT * FROM Avaliacao WHERE IdUsuario = ? ORDER BY Data ASC",
                (user["IdUsuario"],),
            ).fetchall()

            if not avaliacoes:
                continue

            ultima = avaliacoes[-1]
            scores_p = json.loads(ultima["ScorePilaresJSON"]) if ultima["ScorePilaresJSON"] else {}
            margens_p = json.loads(ultima["MargemErroPilaresJSON"]) if ultima["MargemErroPilaresJSON"] else {}

            pilares_formatados = {
                pilar: {"score": scores_p.get(pilar), "margem_erro": margens_p.get(pilar)}
                for pilar in scores_p
            }

            respostas_rows = conn.execute(
                "SELECT Pergunta, Resposta, Nota, JustificativaAgente FROM Respostas WHERE IdAvaliacao = ?",
                (ultima["IdAvaliacao"],),
            ).fetchall()

            membros.append({
                "id_avaliacao": ultima["IdAvaliacao"],
                "identificador": f"Membro {idx:02d}",
                "score_geral": ultima["ScoreGeral"],
                "margem_erro": ultima["MargemErroGeral"],
                "pilares": pilares_formatados,
                "historico": [
                    {"data": a["Data"], "score_geral": a["ScoreGeral"]}
                    for a in avaliacoes
                ],
                "interacoes_agente_1": [
                    {
                        "pergunta": r["Pergunta"],
                        "resposta": r["Resposta"],
                        "nota": r["Nota"],
                        "justificativa": r["JustificativaAgente"],
                    }
                    for r in respostas_rows
                ],
            })

        # 3. Consolida o score geral e os pilares do grupo a partir da última avaliação de cada membro
        membros_com_score = [m for m in membros if m["score_geral"] is not None]
        scores_validos = [m["score_geral"] for m in membros_com_score]
        score_medio_grupo = sum(scores_validos) / len(scores_validos) if scores_validos else None
        if len(scores_validos) >= 2:
            margem_erro_grupo = _calcular_sem(scores_validos)
        elif len(scores_validos) == 1:
            margem_erro_grupo = membros_com_score[0]["margem_erro"]
        else:
            margem_erro_grupo = None

        pilares_grupo = {}
        nomes_pilares = [
            "Exaustão",
            "Distanciamento Mental",
            "Prejuízo Cognitivo",
            "Prejuízo Emocional",
        ]
        for pilar in nomes_pilares:
            itens_pilar = [
                m["pilares"][pilar]
                for m in membros
                if pilar in m["pilares"] and m["pilares"][pilar]["score"] is not None
            ]
            vals = [item["score"] for item in itens_pilar]
            if vals:
                me_pilar = _calcular_sem(vals) if len(vals) >= 2 else itens_pilar[0].get("margem_erro")
                pilares_grupo[pilar] = {
                    "score": sum(vals) / len(vals),
                    "margem_erro": me_pilar,
                }

        # Adiciona o ponto atual no histórico para o gráfico exibir a tendência até o ciclo presente
        if score_medio_grupo is not None:
            historico_grupo.append({"data": "Atual", "score_geral": round(score_medio_grupo, 2)})

        return {
            "grupo": {
                "nome": equipe["NomeEquipe"],
                "score_geral": score_medio_grupo,
                "margem_erro": margem_erro_grupo,
                "pilares": pilares_grupo,
                "historico": historico_grupo,
            },
            "membros": membros,
        }


def buscar_avaliacao_individual(id_avaliacao: int) -> dict:
    """Busca uma avaliação individual específica no SQLite (sem dados de outros usuários)."""
    with get_connection() as conn:
        row = conn.execute(
            """
            SELECT
                a.IdAvaliacao,
                a.IdUsuario,
                a.Data,
                a.ScoreGeral,
                a.ScorePilaresJSON,
                a.ItensFaltantes,
                u.Login,
                e.NomeEquipe
            FROM Avaliacao a
            JOIN Usuario u ON u.IdUsuario = a.IdUsuario
            LEFT JOIN Equipe e ON e.IdEquipe = u.IdEquipe
            WHERE a.IdAvaliacao = ?
            """,
            (id_avaliacao,),
        ).fetchone()
        if not row:
            raise ValueError(f"Avaliação {id_avaliacao} não encontrada.")

        scores_p = json.loads(row["ScorePilaresJSON"]) if row["ScorePilaresJSON"] else {}
        pilares = {nome_pilar: {"score": valor} for nome_pilar, valor in scores_p.items()}

        historico_rows = conn.execute(
            """
            SELECT Data, ScoreGeral
            FROM Avaliacao
            WHERE IdUsuario = ?
            ORDER BY Data ASC, IdAvaliacao ASC
            """,
            (row["IdUsuario"],),
        ).fetchall()
        historico = [
            {"data": h["Data"], "score_geral": h["ScoreGeral"]}
            for h in historico_rows
        ]

        respostas_rows = conn.execute(
            """
            SELECT Pilar, Pergunta, Nota
            FROM Respostas
            WHERE IdAvaliacao = ?
            ORDER BY IdRespostas ASC
            """,
            (id_avaliacao,),
        ).fetchall()
        respostas = [
            {
                "pilar": r["Pilar"],
                "pergunta": r["Pergunta"],
                "nota": r["Nota"],
            }
            for r in respostas_rows
        ]

        itens_faltantes = row["ItensFaltantes"]
        return {
            "id_avaliacao": row["IdAvaliacao"],
            "identificador": row["Login"],
            "equipe": row["NomeEquipe"],
            "periodo": row["Data"],
            "score_geral": row["ScoreGeral"],
            "itens_faltantes": int(itens_faltantes) if itens_faltantes is not None else 0,
            "pilares": pilares,
            "historico": historico,
            "respostas": respostas,
        }


def salvar_relatorio_agente2(
    id_equipe: int,
    data_relatorio: str,
    score_geral: float | None,
    margem_erro_geral: float | None,
    score_pilares: dict,
    margem_erro_pilares: dict,
    analise: str,
    conclusao: str,
    pontos_de_atencao: list[str] | None = None,
    recomendacoes: list[str] | None = None,
    diretrizes_nr01: str | None = None,
    fontes_rag: list[str] | None = None,
    avaliacoes: list[int] | None = None,
) -> int:
    """Salva o relatório da equipe. Relatório gerado não é substituído nem apagado:
    se a equipe já tiver relatório no mês, gera erro."""
    with get_connection() as conn:
        nome_equipe = conn.execute(
            "SELECT NomeEquipe FROM Equipe WHERE IdEquipe = ?", (id_equipe,)
        ).fetchone()["NomeEquipe"]
        ja_existe = conn.execute(
            "SELECT CodigoRelatorio FROM RelatorioEquipe WHERE IdEquipe = ? AND substr(DataRelatorio, 1, 7) = ?",
            (id_equipe, str(data_relatorio)[:7]),
        ).fetchone()
        if ja_existe:
            raise ValueError(
                f"A equipe já tem o relatório deste mês ({ja_existe['CodigoRelatorio']}). "
                "Um novo relatório só pode ser gerado no próximo mês."
            )
        cur = conn.execute(
            """
            INSERT INTO RelatorioEquipe (
                IdEquipe, DataRelatorio, ScoreGeral, MargemErroGeral,
                ScorePilaresJSON, MargemErroPilaresJSON,
                AnaliseAgente, ConclusaoAgente,
                PontosAtencaoJSON, RecomendacoesJSON, DiretrizesNR01, FontesRAGJSON, AvaliacoesJSON,
                CodigoRelatorio
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                id_equipe,
                data_relatorio,
                score_geral,
                margem_erro_geral,
                json.dumps(score_pilares, ensure_ascii=False),
                json.dumps(margem_erro_pilares, ensure_ascii=False),
                analise,
                conclusao,
                json.dumps(pontos_de_atencao or [], ensure_ascii=False),
                json.dumps(recomendacoes or [], ensure_ascii=False),
                diretrizes_nr01,
                json.dumps(fontes_rag or [], ensure_ascii=False),
                json.dumps(avaliacoes or []),
                codigo_relatorio(nome_equipe, data_relatorio),
            ),
        )
        return cur.lastrowid


def listar_relatorios_salvos(id_equipe: int | None = None) -> list[dict]:
    """Lista os relatórios salvos (mais recentes primeiro), opcionalmente de uma equipe só."""
    sql = """
        SELECT r.IdRelatorio, r.CodigoRelatorio, r.IdEquipe, e.NomeEquipe, r.DataRelatorio, r.ScoreGeral
        FROM RelatorioEquipe r JOIN Equipe e ON e.IdEquipe = r.IdEquipe
        WHERE r.AnaliseAgente IS NOT NULL {filtro}
        ORDER BY r.DataRelatorio DESC, r.IdRelatorio DESC
    """
    with get_connection() as conn:
        if id_equipe is None:
            rows = conn.execute(sql.format(filtro="")).fetchall()
        else:
            rows = conn.execute(sql.format(filtro="AND r.IdEquipe = ?"), (id_equipe,)).fetchall()
    return [
        {"id": r["IdRelatorio"], "codigo": r["CodigoRelatorio"],
         "id_equipe": r["IdEquipe"], "equipe": r["NomeEquipe"],
         "data": r["DataRelatorio"], "score_geral": r["ScoreGeral"]}
        for r in rows
    ]


def buscar_relatorio_salvo(id_relatorio: int | str) -> dict:
    """Remonta um relatório salvo exatamente com os dados da época em que foi gerado.

    - Grupo: scores, pilares e textos do Agente 2 gravados no relatório.
    - Gráfico: só o histórico com data anterior ao relatório, mais o ponto do próprio relatório.
    - Membros: as mesmas avaliações usadas na época (AvaliacoesJSON).
    """
    with get_connection() as conn:
        if isinstance(id_relatorio, str) and not id_relatorio.isdigit():
            filtro, valor = "r.CodigoRelatorio = ?", id_relatorio  # código, ex.: Time_Teste_2026-12-02
        else:
            filtro, valor = "r.IdRelatorio = ?", int(id_relatorio)
        rel = conn.execute(
            f"""SELECT r.*, e.NomeEquipe FROM RelatorioEquipe r
               JOIN Equipe e ON e.IdEquipe = r.IdEquipe WHERE {filtro}""",
            (valor,),
        ).fetchone()
        if not rel:
            raise ValueError(f"Relatório {id_relatorio} não encontrado.")

        def carregar(coluna, padrao):
            valor = rel[coluna]
            return json.loads(valor) if valor else padrao

        scores_p = carregar("ScorePilaresJSON", {})
        margens_p = carregar("MargemErroPilaresJSON", {})

        anteriores = conn.execute(
            """SELECT DataRelatorio, ScoreGeral FROM RelatorioEquipe
               WHERE IdEquipe = ? AND substr(DataRelatorio, 1, 7) < ? ORDER BY DataRelatorio ASC""",
            (rel["IdEquipe"], str(rel["DataRelatorio"])[:7]),
        ).fetchall()
        historico = [{"data": h["DataRelatorio"], "score_geral": h["ScoreGeral"]} for h in anteriores]
        historico.append({"data": rel["DataRelatorio"], "score_geral": rel["ScoreGeral"]})

        ids_avaliacoes = carregar("AvaliacoesJSON", [])
        membros = []
        ausentes = 0
        for id_av in ids_avaliacoes:
            av = conn.execute("SELECT * FROM Avaliacao WHERE IdAvaliacao = ?", (id_av,)).fetchone()
            if not av:  # avaliação apagada depois (ex.: pedido de exclusão pela LGPD)
                ausentes += 1
                continue
            sp = json.loads(av["ScorePilaresJSON"]) if av["ScorePilaresJSON"] else {}
            mp = json.loads(av["MargemErroPilaresJSON"]) if av["MargemErroPilaresJSON"] else {}
            historico_membro = conn.execute(
                """SELECT Data, ScoreGeral FROM Avaliacao
                   WHERE IdUsuario = ? AND IdAvaliacao <= ? ORDER BY Data ASC""",
                (av["IdUsuario"], id_av),
            ).fetchall()
            respostas = conn.execute(
                "SELECT Pergunta, Resposta, Nota, JustificativaAgente FROM Respostas WHERE IdAvaliacao = ?",
                (id_av,),
            ).fetchall()
            membros.append({
                "id_avaliacao": id_av,
                "identificador": f"Membro {len(membros) + 1:02d}",
                "score_geral": av["ScoreGeral"],
                "margem_erro": av["MargemErroGeral"],
                "pilares": {p: {"score": sp.get(p), "margem_erro": mp.get(p)} for p in sp},
                "historico": [{"data": a["Data"], "score_geral": a["ScoreGeral"]} for a in historico_membro],
                "interacoes_agente_1": [
                    {"pergunta": r["Pergunta"], "resposta": r["Resposta"],
                     "nota": r["Nota"], "justificativa": r["JustificativaAgente"]}
                    for r in respostas
                ],
            })

        return {
            "id_relatorio": rel["IdRelatorio"],
            "codigo": rel["CodigoRelatorio"],
            "data_relatorio": rel["DataRelatorio"],
            "grupo": {
                "nome": rel["NomeEquipe"],
                "score_geral": rel["ScoreGeral"],
                "margem_erro": rel["MargemErroGeral"],
                "pilares": {p: {"score": scores_p.get(p), "margem_erro": margens_p.get(p)} for p in scores_p},
                "historico": historico,
            },
            "membros": membros,
            "membros_ausentes": ausentes,
            "membros_registrados": bool(ids_avaliacoes),
            "analise": {
                "analise_scores_e_historico": rel["AnaliseAgente"] or "",
                "pontos_de_atencao": carregar("PontosAtencaoJSON", []),
                "recomendacoes": carregar("RecomendacoesJSON", []),
                "diretrizes_nr01": rel["DiretrizesNR01"] or "",
                "conclusao_grupo": rel["ConclusaoAgente"] or "",
            },
            "fontes_rag": carregar("FontesRAGJSON", []),
        }


# =====================================================================
# EXCLUSÃO EM CASCATA (LGPD)
# =====================================================================
def deletar_usuario(id_usuario: int) -> None:
    """Apaga o usuário e, automaticamente, todas as suas avaliações e respostas."""
    with get_connection() as conn:
        conn.execute("DELETE FROM Usuario WHERE IdUsuario = ?", (id_usuario,))


def get_connection() -> sqlite3.Connection:
    """Abre uma conexão configurada com o SQLite."""
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row  # Permite acessar colunas pelo nome: row["NomeEquipe"]
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    return conn


def init_db() -> None:
    """Cria as tabelas do banco caso ainda não existam."""
    schema_sql = """
    CREATE TABLE IF NOT EXISTS Equipe (
        IdEquipe INTEGER PRIMARY KEY AUTOINCREMENT,
        NomeEquipe TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Usuario (
        IdUsuario INTEGER PRIMARY KEY AUTOINCREMENT,
        Login TEXT NOT NULL UNIQUE,
        Senha TEXT NOT NULL,
        IsRH INTEGER NOT NULL DEFAULT 0, -- 0 = Colaborador, 1 = RH
        IsAdm INTEGER NOT NULL DEFAULT 0, -- 0 = Não, 1 = Administrador do sistema
        IdEquipe INTEGER,
        FOREIGN KEY (IdEquipe) REFERENCES Equipe(IdEquipe) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS Avaliacao (
        IdAvaliacao INTEGER PRIMARY KEY AUTOINCREMENT,
        IdUsuario INTEGER NOT NULL,
        Data TEXT NOT NULL, -- Formato recomendado: YYYY-MM-DD
        ScoreGeral REAL,
        MargemErroGeral REAL,
        ScorePilaresJSON TEXT,      -- Ex: {"Exaustão": 3.8, "Distanciamento Mental": 3.1, ...}
        MargemErroPilaresJSON TEXT, -- Ex: {"Exaustão": 0.4, "Distanciamento Mental": 0.3, ...}
        FOREIGN KEY (IdUsuario) REFERENCES Usuario(IdUsuario) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS Respostas (
        IdRespostas INTEGER PRIMARY KEY AUTOINCREMENT,
        IdAvaliacao INTEGER NOT NULL,
        Pilar TEXT NOT NULL,
        Pergunta TEXT NOT NULL,
        Resposta TEXT NOT NULL,
        Nota INTEGER NOT NULL,
        JustificativaAgente TEXT NOT NULL,
        FOREIGN KEY (IdAvaliacao) REFERENCES Avaliacao(IdAvaliacao) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS RelatorioEquipe (
        IdRelatorio INTEGER PRIMARY KEY AUTOINCREMENT,
        IdEquipe INTEGER NOT NULL,
        DataRelatorio TEXT NOT NULL, -- Formato recomendado: YYYY-MM ou YYYY-MM-DD
        ScoreGeral REAL,
        MargemErroGeral REAL,
        ScorePilaresJSON TEXT,
        MargemErroPilaresJSON TEXT,
        AnaliseAgente TEXT,
        ConclusaoAgente TEXT,
        PontosAtencaoJSON TEXT,  -- Lista de pontos de atenção do Agente 2
        RecomendacoesJSON TEXT,  -- Lista de recomendações (playbook de intervenções)
        DiretrizesNR01 TEXT,     -- Texto das diretrizes da NR-01
        FontesRAGJSON TEXT,      -- Referências (documentos do RAG) usadas no relatório
        AvaliacoesJSON TEXT,     -- IDs das avaliações dos membros usadas no relatório
        CodigoRelatorio TEXT,    -- Código legível: NomeDaEquipe_AAAA-MM-DD (igual ao nome do PDF)
        FOREIGN KEY (IdEquipe) REFERENCES Equipe(IdEquipe) ON DELETE CASCADE
    );
    """

    with get_connection() as conn:
        conn.executescript(schema_sql)
        colunas = [c["name"] for c in conn.execute("PRAGMA table_info(Avaliacao)")]
        if "ItensFaltantes" not in colunas:
            conn.execute("ALTER TABLE Avaliacao ADD COLUMN ItensFaltantes INTEGER DEFAULT 0")

        # Atualiza bancos criados antes destas colunas existirem
        colunas_usuario = [c["name"] for c in conn.execute("PRAGMA table_info(Usuario)")]
        if "IsAdm" not in colunas_usuario:
            conn.execute("ALTER TABLE Usuario ADD COLUMN IsAdm INTEGER NOT NULL DEFAULT 0")

        colunas_relatorio = [c["name"] for c in conn.execute("PRAGMA table_info(RelatorioEquipe)")]
        for coluna in ("PontosAtencaoJSON", "RecomendacoesJSON", "DiretrizesNR01", "FontesRAGJSON",
                       "AvaliacoesJSON", "CodigoRelatorio"):
            if coluna not in colunas_relatorio:
                conn.execute(f"ALTER TABLE RelatorioEquipe ADD COLUMN {coluna} TEXT")

        # Mantém o código de todos os relatórios no formato atual (nome da equipe + mês)
        for linha in conn.execute(
            """SELECT r.IdRelatorio, r.DataRelatorio, e.NomeEquipe FROM RelatorioEquipe r
               JOIN Equipe e ON e.IdEquipe = r.IdEquipe"""
        ).fetchall():
            conn.execute(
                "UPDATE RelatorioEquipe SET CodigoRelatorio = ? WHERE IdRelatorio = ?",
                (codigo_relatorio(linha["NomeEquipe"], linha["DataRelatorio"]), linha["IdRelatorio"]),
            )


if __name__ == "__main__":
    init_db()
    print(f"Banco de dados criado/verificado com sucesso em: {DB_PATH.resolve()}")