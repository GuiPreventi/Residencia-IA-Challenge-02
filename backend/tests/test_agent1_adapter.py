import contextlib
import importlib.util
import io
import json
from pathlib import Path
import unittest

ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('web_agent1_adapter',ROOT/'agent1_worker.py')
adapter=importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapter)
agent=adapter.agent

class AdapterTests(unittest.TestCase):
    def setUp(self):
        adapter.context={'publicId':'NKS-'+'A'*32,'teamId':None}

    def test_original_catalog_and_public_identifier(self):
        catalog=json.loads((ROOT/'agent1-items.json').read_text(encoding='utf-8'))
        self.assertEqual(set(catalog),set(agent.CAMPOS))
        for key,item in catalog.items():
            self.assertEqual(item['pergunta'],agent.CAMPOS[key]['item_bat'])
        session=agent.Sessao('',None)
        self.assertEqual(session.id,adapter.context['publicId'])

    def test_frequency_validation_and_missing_items(self):
        session=agent.Sessao('',None)
        self.assertEqual(len(session.faltando()),12)
        session.falas_pessoa=['Conversa de teste','Sempre termino o expediente mentalmente exausto']
        session.ultima_fala_assistente='Como anda o cansaço mental no trabalho?'
        with contextlib.redirect_stdout(io.StringIO()):
            session.executar_ferramenta('registrar_campo',{'campo':'bat_exaustao_mental','valor':2,'justificativa':'"Sempre termino o expediente mentalmente exausto"'})
        self.assertEqual(session.valores['bat_exaustao_mental'],5)
        self.assertEqual(len(session.faltando()),11)
        self.assertIn('Ainda não dá',session.executar_ferramenta('finalizar_coleta',{}))
        self.assertFalse(session.concluida)

    def test_adapter_finalization_cannot_write_or_create_users(self):
        session=agent.Sessao('',None)
        session.valores={key:3 for key in agent.CAMPOS}
        with contextlib.redirect_stdout(io.StringIO()):
            session.executar_ferramenta('finalizar_coleta',{})
        self.assertTrue(session.concluida)
        self.assertIsNone(session.id_avaliacao)
        with self.assertRaises(RuntimeError):
            agent.criar_usuario('cannot-create','password')

    def test_snapshot_returns_explainability_for_each_item(self):
        session=agent.Sessao('',None)
        session.valores={key:3 for key in agent.CAMPOS}
        session.perguntas_feitas={key:'Pergunta feita' for key in agent.CAMPOS}
        session.respostas_usuario={key:'Algumas vezes' for key in agent.CAMPOS}
        session.justificativas={key:'"Algumas vezes"' for key in agent.CAMPOS}
        session.concluida=True
        adapter.conversation=type('Conversa',(),{'sessao':session,'encerrada':False})()
        result=adapter.snapshot([])
        self.assertEqual(result['state'],'completed')
        self.assertEqual(len(result['answers']),12)
        first=result['answers'][0]
        self.assertEqual((first['pergunta'],first['resposta'],first['justificativa']),('Pergunta feita','Algumas vezes','"Algumas vezes"'))

    def test_risk_clears_collected_scores(self):
        session=agent.Sessao('',None)
        session.valores={'bat_exaustao_mental':3}
        session.encerrar_por_risco()
        self.assertTrue(session.encerrada_por_risco)
        self.assertEqual(session.valores,{})

if __name__=='__main__':
    unittest.main()
