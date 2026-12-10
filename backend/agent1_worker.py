"""JSON-lines web adapter for the deterministic LangGraph AFD collector.

The LangGraph AFD (``agent1_graph.py``) owns questioning/scoring across the
4 BAT pillars while reusing catalog, LLM clients, rubrics and risk guardrails
from ``agent1_source/agente1.py``. Node owns authentication and all SQLite writes.
"""
import contextlib
import importlib.util
import json
import os
from pathlib import Path
import queue
import sys
import threading
import types

HERE = Path(__file__).resolve().parent


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, file)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


reference = load('agent1_database_reference', HERE / 'agent1_source/database_reference.py')
package = types.ModuleType('banco')
package.database = reference
sys.modules['banco'] = package
sys.modules['banco.database'] = reference
agent = load('niksen_agent1_original', HERE / 'agent1_source/agente1.py')
agent.DEBUG = False
agent.MENSAGEM_DESPEDIDA = 'Obrigado por participar! A conversa terminou. Confira seus resultados no Acompanhamento.'
agent.MENSAGEM_ERRO_TECNICO = 'O modelo de IA está indisponível. A conversa foi encerrada sem salvar novas respostas.'


def blocked(*args, **kwargs):
    raise RuntimeError('A persistência é responsabilidade do backend autenticado.')


for name in ('criar_equipe', 'criar_usuario', 'get_connection', 'init_db', 'listar_equipes', 'salvar_avaliacao_agente1'):
    setattr(agent, name, blocked)

context = {}
agent._id_equipe = lambda name: context.get('teamId')
agent.contar_respostas = lambda *args: 0
agent.salvar_registro = lambda *args, **kwargs: None

agent_graph = load('niksen_agent1_graph', HERE / 'agent1_graph.py')
conversation = None


def snapshot(replies):
    if conversation is None:
        raise ValueError('Conversa não iniciada.')
    return conversation.snapshot(replies)


def handle(command):
    global conversation, context
    operation = command.get('operation')
    if operation == 'start':
        context = command['context']
        client = agent.criar_cliente()
        conversation = agent_graph.Agent1GraphSession(
            agent,
            client,
            public_id=context['publicId'],
            team_name=context.get('teamName') or agent.EQUIPE_NAO_INFORMADA,
        )
        replies = conversation.start()
    elif operation == 'restore':
        context = command['context']
        client = agent.criar_cliente()
        conversation = agent_graph.Agent1GraphSession.from_state(
            agent,
            client,
            command['state'],
            public_id=context['publicId'],
            team_name=context.get('teamName') or agent.EQUIPE_NAO_INFORMADA,
        )
        replies = []
    elif operation == 'resume':
        raise ValueError('Estado inválido.')
    elif operation == 'message':
        if conversation is None:
            raise ValueError('Conversa não iniciada.')
        replies = conversation.responder(command['message'])
    else:
        raise ValueError('Operação inválida.')
    return snapshot(replies)


if __name__ == '__main__':
    commands = queue.Queue()

    def read_commands():
        for line in sys.stdin:
            commands.put(line)
        # A closed parent pipe cancels even a model request currently in progress.
        os._exit(0)

    threading.Thread(target=read_commands, daemon=True).start()
    while True:
        line = commands.get()
        try:
            with open(os.devnull, 'w') as quiet, contextlib.redirect_stdout(quiet):
                result = handle(json.loads(line))
            print(json.dumps({'ok': True, **result}, ensure_ascii=False), flush=True)
        except (Exception, SystemExit):
            print(json.dumps({'ok': False, 'error': 'agent_unavailable'}), flush=True)
