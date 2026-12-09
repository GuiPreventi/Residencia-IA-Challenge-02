"""Anonimização de nomes e apelidos com spaCy (modelo pt_core_news_md).

Usado na explicabilidade do relatório de equipe: troca por "[pessoa]" os trechos que o
reconhecedor de entidades marca como pessoa. Pronomes e cargos ("ela", "meu chefe") não são
nomes e são tratados depois, pela lista em backend/anonymize.mjs.
"""

MARCADOR = "[pessoa]"
MODELO = "pt_core_news_md"

# Palavras do projeto que o modelo às vezes marca como entidade e não são pessoas.
PERMITIDAS = {
    "niksen", "agente", "bat", "bat-12", "rh", "ti", "nr", "nr-01", "exaustão", "distanciamento", "mental",
    "prejuízo", "cognitivo", "emocional", "burnout", "você", "sobre", "pergunta", "resposta", "nota",
}

_nlp = None


def _modelo():
    global _nlp
    if _nlp is None:
        import spacy
        try:
            _nlp = spacy.load(MODELO, disable=["parser", "lemmatizer"])
        except OSError as erro:
            raise RuntimeError(
                f"Modelo {MODELO} do spaCy não instalado. Rode: .venv/bin/python -m pip install -r backend/requirements.txt"
            ) from erro
    return _nlp


def _e_pessoa(entidade) -> bool:
    palavras = [tok for tok in entidade if tok.is_alpha]
    if not palavras or all(tok.text.lower() in PERMITIDAS for tok in palavras):
        return False
    if entidade.label_ == "PER":
        return True
    # Apelidos às vezes saem como MISC ("Juninho", "Bia"). Só conta se todas as palavras
    # começarem com maiúscula e nenhuma for do vocabulário do projeto.
    if entidade.label_ == "MISC":
        return all(tok.text[:1].isupper() for tok in palavras) and not any(tok.text.lower() in PERMITIDAS for tok in palavras)
    return False


def anonimizar(textos: list) -> list:
    validos = [t if isinstance(t, str) else "" for t in textos]
    saida = []
    for original, doc in zip(textos, _modelo().pipe(validos)):
        if not isinstance(original, str) or not original:
            saida.append(original)
            continue
        partes, posicao = [], 0
        for entidade in doc.ents:
            if _e_pessoa(entidade):
                partes.append(original[posicao:entidade.start_char])
                partes.append(MARCADOR)
                posicao = entidade.end_char
        partes.append(original[posicao:])
        saida.append("".join(partes))
    return saida
