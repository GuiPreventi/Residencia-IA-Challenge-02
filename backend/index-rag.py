"""Indexes the team's supplied documents with its existing ingestion implementation."""
import os
from pathlib import Path
import sys

root = Path(__file__).resolve().parent
sys.path.insert(0, str(root / "upstream"))
workdir = Path(sys.argv[1]).resolve()
workdir.mkdir(parents=True, exist_ok=True)
os.chdir(workdir)
# Import directly so native-library errors are not disguised as a missing
# package by ChromaDB's embedding adapter.
import sentence_transformers
from ingestao import executar_ingestao
executar_ingestao(str(root / "knowledge"))
