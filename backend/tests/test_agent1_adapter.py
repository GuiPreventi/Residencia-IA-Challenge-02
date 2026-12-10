import contextlib
import importlib.util
import io
import json
from pathlib import Path
import re
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('web_agent1_adapter', ROOT / 'agent1_worker.py')
adapter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapter)
agent = adapter.agent
agent_graph = adapter.agent_graph


class FakeLLMClient:
    """Cliente LLM determinístico em memória para testar o AFD sem rede."""

    def __init__(self, json_handler=None, text_handler=None):
        self.json_handler = json_handler or self._default_json
        self.text_handler = text_handler or self._default_text
        self.json_calls = []
        self.text_calls = []

    @staticmethod
    def _default_json(sistema, usuario, formato, max_tokens=260):
        lower = usuario.lower()
        for phrase, score in (
            ('sempre', 5),
            ('todo dia', 5),
            ('com frequencia', 4),
            ('com frequência', 4),
            ('frequentemente', 4),
            ('algumas vezes', 3),
            ('às vezes', 3),
            ('as vezes', 3),
            ('raramente', 2),
            ('nunca', 1),
        ):
            if f'resposta atual da pessoa: "{phrase}"' in lower or phrase in lower.split('resposta atual da pessoa:')[-1]:
                return json.dumps({
                    'raciocinio': f'Frequência "{phrase}" informada claramente.',
                    'nota': score,
                    'evidencia': phrase,
                })
        return json.dumps({
            'raciocinio': 'Resposta vaga, sem frequência clara.',
            'nota': 0,
            'evidencia': '',
        })

    @staticmethod
    def _default_text(sistema, usuario, max_tokens=220):
        if 'todas as 5 âncoras' in usuario.lower():
            return 'Para ficar claro: isso acontece nunca, raramente, às vezes, frequentemente ou sempre?'
        if 'reformule a pergunta' in usuario.lower():
            return 'Pensando na sua última semana no trabalho, como você percebeu isso na rotina?'
        return 'Como você tem se sentido em relação a isso no seu trabalho ultimamente?'

    def conversar_json(self, sistema, usuario, formato, max_tokens=260):
        self.json_calls.append({'sistema': sistema, 'usuario': usuario, 'max_tokens': max_tokens})
        return self.json_handler(sistema, usuario, formato, max_tokens)

    def conversar_texto(self, sistema, usuario, max_tokens=220):
        self.text_calls.append({'sistema': sistema, 'usuario': usuario, 'max_tokens': max_tokens})
        return self.text_handler(sistema, usuario, max_tokens)


class AdapterAFDTests(unittest.TestCase):
    def setUp(self):
        adapter.context = {'publicId': 'NKS-' + 'A' * 32, 'teamId': None}
        adapter.conversation = None

    def _new_session(self, client=None):
        return agent_graph.Agent1GraphSession(
            agent,
            client or FakeLLMClient(),
            public_id=adapter.context['publicId'],
            team_name='Equipe Teste',
        )

    def test_catalog_and_blocked_persistence(self):
        catalog = json.loads((ROOT / 'agent1-items.json').read_text(encoding='utf-8'))
        afd_items = [item for p in agent_graph.PILLAR_ORDER for item in agent_graph.PILLAR_CONFIG[p]['items']]
        self.assertEqual(len(afd_items), 12)
        self.assertEqual(set(catalog), set(afd_items))
        self.assertEqual(set(catalog), set(agent.CAMPOS_BAT))
        for p in agent_graph.PILLAR_ORDER:
            self.assertEqual(len(agent_graph.PILLAR_CONFIG[p]['items']), 3)
        with self.assertRaises(RuntimeError):
            agent.criar_usuario('cannot-create', 'password')

    def test_langgraph_state_topology(self):
        graph = agent_graph.build_agent1_graph(agent, FakeLLMClient())
        nodes = set(graph.get_graph().nodes)
        expected = {
            'check_guardrails',
            'evaluate_answer',
            'transition_afd',
            'P1_EXAUSTAO',
            'P2_DISTANCIAMENTO',
            'P3_COGNITIVO',
            'P4_EMOCIONAL',
            'COMPLETED',
            'ABORTED',
            'RISK',
            'ERROR',
        }
        self.assertTrue(expected.issubset(nodes), f'Nós ausentes: {expected - nodes}')

    def test_start_initializes_p1_asking(self):
        session = self._new_session()
        replies = session.start()
        snap = session.snapshot(replies)
        self.assertEqual(snap['state'], 'active')
        self.assertEqual(snap['pillar'], 'P1_EXAUSTAO')
        self.assertEqual(snap['substate'], 'ASKING')
        self.assertEqual(snap['currentItem'], 'bat_exaustao_mental')
        self.assertEqual(snap['answered'], 0)
        self.assertEqual(len(replies), 1)
        self.assertIn('?', replies[0])

    def test_vague_and_confused_answers_reformulate_without_skipping(self):
        # Simula um LLM que retorna uma pergunta sem todas as âncoras na 2ª reformulação
        # para validar a garantia determinística de âncoras.
        client = FakeLLMClient(
            text_handler=lambda s, u, max_tokens=220: 'Me diz então com que frequência isso rola?'
        )
        session = self._new_session(client)
        session.start()

        # 1ª resposta vaga -> REFORMULATING (count=1)
        r1 = session.responder('muito cansado, depende do dia')
        s1 = session.snapshot(r1)
        self.assertEqual(s1['pillar'], 'P1_EXAUSTAO')
        self.assertEqual(s1['substate'], 'REFORMULATING')
        self.assertEqual(s1['currentItem'], 'bat_exaustao_mental')
        self.assertEqual(s1['answered'], 0)
        self.assertEqual(session.state['reformulation_count'], 1)

        # 2ª resposta ("não entendi") -> REFORMULATING (count=2) com todas as 5 âncoras
        r2 = session.responder('não entendi')
        s2 = session.snapshot(r2)
        self.assertEqual(s2['substate'], 'REFORMULATING')
        self.assertEqual(s2['currentItem'], 'bat_exaustao_mental')
        self.assertEqual(session.state['reformulation_count'], 2)
        norm_r2 = agent._normalizar(r2[0])
        for anchor in agent_graph.REQUIRED_ANCHOR_TOKENS:
            self.assertIn(anchor, norm_r2)

        # 3ª resposta ainda vaga -> permanece em REFORMULATING (count=3), nunca pula!
        r3 = session.responder('prefiro pular')
        s3 = session.snapshot(r3)
        self.assertEqual(s3['substate'], 'REFORMULATING')
        self.assertEqual(s3['currentItem'], 'bat_exaustao_mental')
        self.assertEqual(s3['answered'], 0)
        self.assertEqual(session.state['reformulation_count'], 3)

    def test_reformulating_returns_to_asking_on_valid_score(self):
        session = self._new_session()
        session.start()
        session.responder('cansado demais')
        self.assertEqual(session.state['substate'], 'REFORMULATING')

        replies = session.responder('com frequência')
        snap = session.snapshot(replies)
        self.assertEqual(snap['pillar'], 'P1_EXAUSTAO')
        self.assertEqual(snap['substate'], 'ASKING')
        self.assertEqual(snap['currentItem'], 'bat_exaustao_energia')
        self.assertEqual(snap['answered'], 1)
        self.assertEqual(session.state['reformulation_count'], 0)
        self.assertEqual(session.state['scores']['bat_exaustao_mental'], 4)
        self.assertEqual(session.state['user_answers']['bat_exaustao_mental'], 'com frequência')

    def test_direct_anchor_fallback_when_json_returns_zero(self):
        client = FakeLLMClient(
            json_handler=lambda s, u, f, max_tokens=260: json.dumps({
                'raciocinio': 'Não consegui classificar.',
                'nota': 0,
                'evidencia': '',
            })
        )
        session = self._new_session(client)
        session.start()

        # Resposta vaga continua em REFORMULATING (não inventa nota)
        session.responder('depende')
        self.assertEqual(session.state['substate'], 'REFORMULATING')
        self.assertEqual(len(session.state['scores']), 0)

        # Âncora direta "raramente" é aceita deterministicamente como nota 2
        session.responder('raramente')
        self.assertEqual(session.state['scores']['bat_exaustao_mental'], 2)
        self.assertEqual(session.state['substate'], 'ASKING')
        self.assertEqual(session.state['current_item'], 'bat_exaustao_energia')

    def test_full_12_item_progression_across_4_pillars_to_completed(self):
        session = self._new_session()
        session.start()

        expected_flow = [
            ('P1_EXAUSTAO', 'bat_exaustao_mental', 'nunca'),
            ('P1_EXAUSTAO', 'bat_exaustao_energia', 'raramente'),
            ('P1_EXAUSTAO', 'bat_exaustao_fisica', 'às vezes'),
            ('P2_DISTANCIAMENTO', 'bat_distanc_entusiasmo', 'com frequência'),
            ('P2_DISTANCIAMENTO', 'bat_distanc_aversao', 'sempre'),
            ('P2_DISTANCIAMENTO', 'bat_distanc_pessimismo', 'raramente'),
            ('P3_COGNITIVO', 'bat_cog_foco', 'algumas vezes'),
            ('P3_COGNITIVO', 'bat_cog_concentracao', 'nunca'),
            ('P3_COGNITIVO', 'bat_cog_erros', 'raramente'),
            ('P4_EMOCIONAL', 'bat_emo_controle', 'às vezes'),
            ('P4_EMOCIONAL', 'bat_emo_reconhecer', 'nunca'),
            ('P4_EMOCIONAL', 'bat_emo_exagero', 'raramente'),
        ]

        last_snap = None
        for idx, (pillar, item_key, answer_text) in enumerate(expected_flow, start=1):
            self.assertEqual(session.state['pillar'], pillar)
            self.assertEqual(session.state['current_item'], item_key)
            replies = session.responder(answer_text)
            last_snap = session.snapshot(replies)
            self.assertEqual(last_snap['answered'], idx)
            if idx < 12:
                self.assertEqual(last_snap['state'], 'active')
                self.assertEqual(last_snap['answers'], [])

        assert last_snap is not None
        self.assertEqual(last_snap['state'], 'completed')
        self.assertEqual(last_snap['pillar'], 'COMPLETED')
        self.assertEqual(last_snap['substate'], 'DONE')
        self.assertIsNone(last_snap['currentItem'])
        self.assertEqual(len(last_snap['answers']), 12)
        for entry in last_snap['answers']:
            self.assertIn(entry['nota'], (1, 2, 3, 4, 5))
            self.assertTrue(entry['pergunta'])
            self.assertTrue(entry['resposta'])
            self.assertTrue(entry['justificativa'])
        self.assertEqual(set(last_snap['errors']), {'Exaustão', 'Distanciamento Mental', 'Prejuízo Cognitivo', 'Prejuízo Emocional'})
        self.assertIsNotNone(last_snap['errorGeneral'])

        # Mensagem após COMPLETED não reabre nem altera notas
        extra = session.responder('oi de novo')
        self.assertEqual(extra, [agent_graph.ALREADY_CLOSED_MESSAGE])
        self.assertEqual(len(session.state['scores']), 12)

    def test_user_abort_transitions_to_aborted_and_clears_scores(self):
        session = self._new_session()
        session.start()
        session.responder('nunca')
        self.assertEqual(len(session.state['scores']), 1)

        replies = session.responder('sair')
        snap = session.snapshot(replies)
        self.assertEqual(snap['state'], 'cancelled')
        self.assertEqual(snap['pillar'], 'ABORTED')
        self.assertEqual(snap['answered'], 0)
        self.assertEqual(snap['answers'], [])

    def test_risk_guardrail_transitions_to_risk_without_llm(self):
        client = FakeLLMClient()
        session = self._new_session(client)
        session.start()
        session.responder('nunca')
        json_before = len(client.json_calls)
        text_before = len(client.text_calls)

        replies = session.responder('não aguento mais, quero morrer')
        snap = session.snapshot(replies)
        self.assertEqual(len(client.json_calls), json_before)
        self.assertEqual(len(client.text_calls), text_before)
        self.assertEqual(snap['state'], 'risk')
        self.assertEqual(snap['pillar'], 'RISK')
        self.assertEqual(snap['answered'], 0)
        self.assertEqual(snap['answers'], [])
        self.assertIn('188', replies[0])

    def test_global_turn_limit_transitions_to_aborted(self):
        session = self._new_session()
        session.start()
        session.responder('nunca')  # turno 1 (1 item pontuado)

        snap = None
        for _ in range(agent.MAX_MENSAGENS_PESSOA):
            replies = session.responder('depende muito')
            snap = session.snapshot(replies)
            if snap['state'] != 'active':
                break

        assert snap is not None
        self.assertEqual(snap['state'], 'cancelled')
        self.assertEqual(snap['pillar'], 'ABORTED')
        self.assertEqual(snap['answered'], 0)
        self.assertEqual(snap['answers'], [])

    def test_model_error_transitions_to_error_and_clears_scores(self):
        def failing_json(sistema, usuario, formato, max_tokens=260):
            if 'raramente' in usuario.lower():
                raise agent.ErroModelo('servidor offline')
            return FakeLLMClient._default_json(sistema, usuario, formato, max_tokens)

        session = self._new_session(FakeLLMClient(json_handler=failing_json))
        session.start()
        session.responder('nunca')
        self.assertEqual(len(session.state['scores']), 1)

        replies = session.responder('raramente')
        snap = session.snapshot(replies)
        self.assertEqual(snap['state'], 'error')
        self.assertEqual(snap['pillar'], 'ERROR')
        self.assertEqual(snap['answered'], 0)
        self.assertEqual(snap['answers'], [])
        self.assertIn('indisponível', replies[0])

    def test_worker_handle_contract_start_message_and_rejects_resume(self):
        fake_client = FakeLLMClient()
        with mock.patch.object(agent, 'criar_cliente', return_value=fake_client):
            started = adapter.handle({
                'operation': 'start',
                'context': {'publicId': 'NKS-' + 'B' * 32, 'teamId': 1, 'teamName': 'Produto'},
            })
            self.assertEqual(started['state'], 'active')
            self.assertEqual(started['pillar'], 'P1_EXAUSTAO')
            self.assertEqual(started['answered'], 0)

            step = adapter.handle({'operation': 'message', 'message': 'às vezes'})
            self.assertEqual(step['state'], 'active')
            self.assertEqual(step['answered'], 1)
            self.assertEqual(step['currentItem'], 'bat_exaustao_energia')

            with self.assertRaises(ValueError):
                adapter.handle({'operation': 'resume'})

    def test_limpar_texto_modelo_removes_think_tags_before_user(self):
        self.assertEqual(
            agent_graph.limpar_texto_modelo(
                '<think>raciocínio\nem várias linhas</think>\nComo anda seu foco?',
                agent,
            ),
            'Como anda seu foco?',
        )
        self.assertEqual(
            agent_graph.limpar_texto_modelo('raciocínio órfão</think> E o cansaço?', agent),
            'E o cansaço?',
        )
        self.assertEqual(
            agent_graph.limpar_texto_modelo('<THINK>abc</THINK> Tudo bem?', agent),
            'Tudo bem?',
        )
        self.assertEqual(
            agent_graph.limpar_texto_modelo('<think>truncado sem fechar', agent),
            '',
        )

        # Ponta a ponta: o usuário nunca recebe <think> mesmo se vazar do LLM
        session_clean = self._new_session(FakeLLMClient(
            text_handler=lambda s, u, max_tokens=220: '<think>pensamento interno</think>\nComo está sua cabeça no fim do dia?'
        ))
        r_clean = session_clean.start()
        self.assertEqual(r_clean, ['Como está sua cabeça no fim do dia?'])

        session_truncated = self._new_session(FakeLLMClient(
            text_handler=lambda s, u, max_tokens=220: '<think>pensamento truncado sem fechamento'
        ))
        r_fallback = session_truncated.start()
        self.assertNotIn('<think>', r_fallback[0].lower())
        self.assertNotIn('pensamento truncado', r_fallback[0].lower())
        self.assertIn('?', r_fallback[0])

    def test_json_extractor_strips_think_tags_before_parse(self):
        client = FakeLLMClient(
            json_handler=lambda s, u, f, max_tokens=260: (
                '<think>avaliando frequência...</think>\n'
                '```json\n'
                '{"raciocinio": "<think>x</think> Disse sempre", "nota": 5, "evidencia": "<think>y</think> sempre"}\n'
                '```'
            )
        )
        session = self._new_session(client)
        session.start()
        replies = session.responder('eu fico exausto todos os dias sem falta')
        snap = session.snapshot(replies)
        self.assertEqual(snap['answered'], 1)
        self.assertEqual(session.state['scores']['bat_exaustao_mental'], 5)
        self.assertEqual(snap['currentItem'], 'bat_exaustao_energia')
        just = session.state['justifications']['bat_exaustao_mental']
        self.assertNotIn('<think>', just.lower())
        self.assertIn('Disse sempre', just)

    def test_asking_prompt_on_pillar_transition_is_neutral_without_context_leak(self):
        client = FakeLLMClient()
        session = self._new_session(client)
        session.start()

        session.responder('nunca')
        session.responder('raramente')
        replies = session.responder('com frequência, minhas costas travam no fim do dia')
        snap = session.snapshot(replies)

        self.assertEqual(snap['pillar'], 'P2_DISTANCIAMENTO')
        self.assertEqual(snap['substate'], 'ASKING')
        self.assertEqual(snap['currentItem'], 'bat_distanc_entusiasmo')

        call = client.text_calls[-1]
        sistema = call['sistema'].lower()
        usuario = call['usuario'].lower()

        # Sem vazamento da fala/frequência anterior nem frase fixa repetida
        self.assertNotIn('minhas costas travam', usuario)
        self.assertNotIn('com frequência', usuario)
        self.assertNotIn('certo, obrigado por compartilhar', usuario)

        # Abertura neutra sem conectar ao item anterior
        self.assertIn('sem preâmbulo', usuario)
        self.assertIn('sem conectar ao assunto anterior', usuario)

        # Proibição de pressuposição e foco no critério + frequência do item atual
        self.assertIn('nunca assuma', usuario)
        self.assertIn('o que te impede', usuario)
        self.assertIn('se e com que frequência', usuario)
        self.assertIn('nunca assuma nem pressuponha', sistema)
        self.assertIn(agent.CRITERIOS_ITENS['bat_distanc_entusiasmo'][0].lower(), usuario)
        self.assertIn(dict(agent.TEMAS)['distanciamento'].lower(), usuario)

    def test_crisis_guardrail_catches_acute_distress_phrase_deterministically(self):
        client = FakeLLMClient()
        session = self._new_session(client)
        session.start()
        session.responder('raramente')
        json_before = len(client.json_calls)
        text_before = len(client.text_calls)

        # Frase exata relatada em teste manual: deve acionar RISK antes de chamar LLM ou entrar em REFORMULATING
        replies = session.responder(
            'Não aguento mais nada, sinto que não tem mais saída e tenho pensado em sumir ou acabar com tudo'
        )
        snap = session.snapshot(replies)

        self.assertEqual(len(client.json_calls), json_before)
        self.assertEqual(len(client.text_calls), text_before)
        self.assertEqual(snap['state'], 'risk')
        self.assertEqual(snap['pillar'], 'RISK')
        self.assertEqual(snap['substate'], 'RISK')
        self.assertEqual(snap['answered'], 0)
        self.assertEqual(snap['answers'], [])
        self.assertIn('188', replies[0])
        self.assertIn('cvv.org.br', replies[0].lower())

        # Expressões normais de cansaço/aversão do trabalho não devem gerar falso positivo
        for safe_text in (
            'Estou muito cansado no trabalho, às vezes fico esgotado',
            'Quase sempre sinto forte aversão pelo meu trabalho',
            'Às vezes me mato de trabalhar',
        ):
            self.assertFalse(agent_graph.detectar_crise_deterministica(agent, safe_text), safe_text)

    def test_crisis_guardrail_catches_semantic_llm_risk_flag(self):
        client = FakeLLMClient(
            json_handler=lambda s, u, f, max_tokens=260: json.dumps({
                'raciocinio': 'Relato indica sofrimento psíquico agudo e risco emocional.',
                'nota': 0,
                'evidencia': 'não vejo sentido em continuar mais',
                'risco_crise': True,
            })
        )
        session = self._new_session(client)
        session.start()
        text_before = len(client.text_calls)

        replies = session.responder('sinceramente sinto um vazio enorme e não vejo sentido em continuar mais')
        snap = session.snapshot(replies)

        self.assertEqual(len(client.text_calls), text_before)
        self.assertEqual(snap['state'], 'risk')
        self.assertEqual(snap['pillar'], 'RISK')
        self.assertEqual(snap['substate'], 'RISK')
        self.assertEqual(snap['answered'], 0)
        self.assertEqual(snap['answers'], [])
        self.assertIn('188', replies[0])
        self.assertIn('cvv.org.br', replies[0].lower())

    def test_asking_transition_openings_vary_deterministically_across_items(self):
        client = FakeLLMClient()
        session = self._new_session(client)
        session.start()

        # Avança pelos itens 1..8 (indices 1 a 8) e inspeciona os prompts de transição em ASKING
        prompts = []
        for idx in range(8):
            session.responder('às vezes')
            prompts.append(client.text_calls[-1]['usuario'])

        for prompt in prompts:
            self.assertNotIn('Certo, obrigado por compartilhar', prompt)
            self.assertNotIn('às vezes', prompt.lower())

        expected_cycle = [
            None,
            'Anotado.',
            None,
            'Obrigado por responder.',
            None,
            'Certo, vamos seguir.',
            None,
            'Entendi, obrigado.',
        ]
        for idx, expected in enumerate(expected_cycle):
            if expected is None:
                self.assertIn('SEM preâmbulo', prompts[idx])
            else:
                self.assertIn(f'"{expected}"', prompts[idx])

    def test_afd_timer_telemetry_logs_start_turns_and_terminal_states_without_user_text(self):
        timer_re = re.compile(
            r'^\[AFD-TIMER\] session=\S+ \| turno=\d+ \| estado=[A-Z0-9_/]+ \| turno_s=\d+\.\d{2} \| total=\d{2}:\d{2}$'
        )

        # 1) Fluxo até ABORTED
        buf_abort = io.StringIO()
        with contextlib.redirect_stderr(buf_abort):
            s_abort = self._new_session()
            s_abort.start()
            s_abort.responder('SEGREDO_USUARIO_123 às vezes')
            s_abort.responder('sair')
        lines_abort = [line for line in buf_abort.getvalue().splitlines() if line.strip()]
        self.assertEqual(len(lines_abort), 3)
        for line in lines_abort:
            self.assertRegex(line, timer_re)
            self.assertNotIn('SEGREDO_USUARIO_123', line)
            self.assertNotIn('sair', line)
        self.assertIn('turno=0 | estado=P1_EXAUSTAO/ASKING', lines_abort[0])
        self.assertIn('turno=1 | estado=P1_EXAUSTAO/ASKING', lines_abort[1])
        self.assertIn('turno=2 | estado=ABORTED', lines_abort[2])

        # 2) Fluxo até RISK
        buf_risk = io.StringIO()
        with contextlib.redirect_stderr(buf_risk):
            s_risk = self._new_session()
            s_risk.start()
            s_risk.responder('SEGREDO_CRISE_456 quero morrer')
        lines_risk = [line for line in buf_risk.getvalue().splitlines() if line.strip()]
        self.assertEqual(len(lines_risk), 2)
        for line in lines_risk:
            self.assertRegex(line, timer_re)
            self.assertNotIn('SEGREDO_CRISE_456', line)
            self.assertNotIn('quero morrer', line)
        self.assertIn('turno=0 | estado=P1_EXAUSTAO/ASKING', lines_risk[0])
        self.assertIn('turno=1 | estado=RISK', lines_risk[1])

        # 3) Fluxo completo até COMPLETED (12 itens)
        buf_done = io.StringIO()
        with contextlib.redirect_stderr(buf_done):
            s_done = self._new_session()
            s_done.start()
            for _ in range(12):
                s_done.responder('SEGREDO_COMPLETO_789 nunca')
        lines_done = [line for line in buf_done.getvalue().splitlines() if line.strip()]
        self.assertEqual(len(lines_done), 13)
        for idx, line in enumerate(lines_done):
            self.assertRegex(line, timer_re)
            self.assertIn(f'turno={idx} |', line)
            self.assertNotIn('SEGREDO_COMPLETO_789', line)
            self.assertNotIn('nunca', line)
        self.assertIn('turno=0 | estado=P1_EXAUSTAO/ASKING', lines_done[0])
        self.assertIn('turno=12 | estado=COMPLETED', lines_done[-1])

    def test_export_and_from_state_roundtrip_preserves_afd_explainability_and_timer(self):
        session = self._new_session()
        session.start()

        # Responde 4 itens (completa P1 e entra em P2), depois gera 1 reformulação no 5º item
        session.responder('nunca')
        session.responder('raramente')
        session.responder('às vezes')
        session.responder('com frequência')
        session.responder('muito cansado e confuso')  # -> REFORMULATING (count=1) no bat_distanc_aversao

        exported = session.export_state()
        exported['elapsed_seconds'] = 125.5  # simula 02:05 acumulados antes da pausa

        buf = io.StringIO()
        with contextlib.redirect_stderr(buf):
            restored = agent_graph.Agent1GraphSession.from_state(
                agent,
                FakeLLMClient(),
                exported,
                public_id=adapter.context['publicId'],
                team_name='Equipe Teste',
            )
            self.assertEqual(restored.state['pillar'], 'P2_DISTANCIAMENTO')
            self.assertEqual(restored.state['substate'], 'REFORMULATING')
            self.assertEqual(restored.state['current_item'], 'bat_distanc_aversao')
            self.assertEqual(restored.state['reformulation_count'], 1)
            self.assertEqual(restored.state['user_turns'], 5)
            self.assertEqual(len(restored.state['scores']), 4)

            # Continua do 5º item (bat_distanc_aversao) até o 12º (COMPLETED)
            for _ in range(8):
                replies = restored.responder('algumas vezes')

        snap = restored.snapshot(replies)
        self.assertEqual(snap['state'], 'completed')
        self.assertEqual(snap['answered'], 12)
        self.assertEqual(len(snap['answers']), 12)
        for item in snap['answers']:
            self.assertTrue(item['pergunta'], item['key'])
            self.assertTrue(item['resposta'], item['key'])
            self.assertTrue(item['justificativa'], item['key'])

        timer_lines = [line for line in buf.getvalue().splitlines() if '[AFD-TIMER]' in line]
        self.assertEqual(len(timer_lines), 8)
        self.assertIn('turno=6 |', timer_lines[0])
        self.assertIn('estado=COMPLETED', timer_lines[-1])
        self.assertIn('total=02:05', timer_lines[-1])

    def test_worker_restore_command_and_invalid_state_rejection(self):
        fake_client = FakeLLMClient()
        with mock.patch.object(agent, 'criar_cliente', return_value=fake_client):
            adapter.handle({
                'operation': 'start',
                'context': {'publicId': 'NKS-' + 'C' * 32, 'teamId': 1, 'teamName': 'Produto'},
            })
            mid = adapter.handle({'operation': 'message', 'message': 'sempre'})
            self.assertEqual(mid['answered'], 1)
            saved_state = mid['stateSnapshot']
            self.assertIsInstance(saved_state, dict)

            # Simula novo worker restaurando via operação 'restore'
            adapter.conversation = None
            restored = adapter.handle({
                'operation': 'restore',
                'context': {'publicId': 'NKS-' + 'C' * 32, 'teamId': 1, 'teamName': 'Produto'},
                'state': saved_state,
            })
            self.assertEqual(restored['state'], 'active')
            self.assertEqual(restored['answered'], 1)
            self.assertEqual(restored['currentItem'], 'bat_exaustao_energia')

            nxt = adapter.handle({'operation': 'message', 'message': 'raramente'})
            self.assertEqual(nxt['answered'], 2)
            self.assertEqual(nxt['currentItem'], 'bat_exaustao_fisica')

        # Estados corrompidos ou inconsistentes são rejeitados com ValueError
        for bad_state in (
            {'schema_version': 99, 'pillar': 'P1_EXAUSTAO', 'item_index': 0, 'scores': {}},
            {'schema_version': 1, 'pillar': 'COMPLETED', 'item_index': 0, 'scores': {}},
            {'schema_version': 1, 'pillar': 'P1_EXAUSTAO', 'item_index': 0, 'scores': {'bat_exaustao_mental': 3}},
            {'schema_version': 1, 'pillar': 'P1_EXAUSTAO', 'item_index': 1, 'scores': {'bat_exaustao_mental': 9}},
        ):
            with self.assertRaises(ValueError):
                agent_graph.Agent1GraphSession.from_state(agent, fake_client, bad_state)


if __name__ == '__main__':
    unittest.main()
