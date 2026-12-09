import sys
from pathlib import Path
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from anonimizar import anonimizar


class AnonimizarTests(unittest.TestCase):
    def test_nomes_e_apelidos_viram_marcador(self):
        casos = {
            'Kleber me ajuda bastante': '[pessoa] me ajuda bastante',
            'joana me ajuda bastante': '[pessoa] me ajuda bastante',
            'Meu chefe Carlos me cobra muito': 'Meu chefe [pessoa] me cobra muito',
            'O Juninho sempre me cobra': 'O [pessoa] sempre me cobra',
            'Trabalho com a Maria Clara e o Pedro Henrique': 'Trabalho com a [pessoa] e o [pessoa]',
        }
        self.assertEqual(anonimizar(list(casos)), list(casos.values()))

    def test_textos_sem_nomes_nao_mudam(self):
        textos = ['Algumas vezes fico exausto no trabalho', 'No pilar Exaustão o Agente perguntou de novo',
                  'O pessoal do RH some', 'Sinto forte aversão pelo meu trabalho', None, '']
        self.assertEqual(anonimizar(textos), textos)


if __name__ == '__main__':
    unittest.main()
