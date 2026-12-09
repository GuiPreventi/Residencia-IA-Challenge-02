"""JSON-lines web adapter for the unmodified collector from f731cd2.

The original conversation engine owns questioning/scoring. Node owns authentication
and all writes. The full transcript lives only in this process's memory; for
explainability, each validated item also returns the question, the person's answer
and the justification, which the backend stores encrypted.
"""
import contextlib
import importlib.util
import json
import os
from pathlib import Path
import sys
import types
import queue
import threading

HERE = Path(__file__).resolve().parent

def load(name, file):
    spec = importlib.util.spec_from_file_location(name, file)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module

reference = load('agent1_database_reference', HERE/'agent1_source/database_reference.py')
package = types.ModuleType('banco')
package.database = reference
sys.modules['banco'] = package
sys.modules['banco.database'] = reference
agent = load('niksen_agent1_original', HERE/'agent1_source/agente1.py')
agent.DEBUG = False
agent.MENSAGEM_DESPEDIDA = 'Obrigado por participar! A conversa terminou. Confira seus resultados no Acompanhamento.'
agent.MENSAGEM_ERRO_TECNICO = 'O modelo de IA está indisponível. A conversa foi encerrada sem salvar novas respostas.'

def blocked(*args, **kwargs):
    raise RuntimeError('A persistência é responsabilidade do backend autenticado.')

for name in ('criar_equipe','criar_usuario','get_connection','init_db','listar_equipes','salvar_avaliacao_agente1'):
    setattr(agent,name,blocked)

context = {}
agent._id_equipe = lambda name: context.get('teamId')
agent.contar_respostas = lambda *args: 0
agent.salvar_registro = lambda *args, **kwargs: None

class WebSession(agent.Sessao):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.id = context['publicId']

agent.Sessao = WebSession
conversation = None

def snapshot(replies):
    session = conversation.sessao
    if session.encerrada_por_risco:
        state = 'risk'
    elif session.concluida:
        state = 'completed' if len(session.valores) == 12 else 'incomplete'
    elif session.encerrada_por_limite:
        state = 'cancelled'
    elif conversation.encerrada:
        state = 'cancelled' if not session.falas_pessoa else 'error'
    else:
        state = 'active'
    # Explicabilidade: além da nota validada, devolve a pergunta feita pelo Agente 1, a resposta
    # da pessoa naquele turno e a justificativa da nota. O backend grava esses textos criptografados.
    answers = [{'key':key,'nota':note,
                'pergunta':str(session.perguntas_feitas.get(key) or '')[:2000],
                'resposta':str(session.respostas_usuario.get(key) or '')[:2000],
                'justificativa':str(session.justificativas.get(key) or '')[:2000]}
               for key,note in session.valores.items()]
    return {'state':state,'messages':replies,'answered':len(answers),
            'answers':answers if state in ('completed','incomplete') else [],
            'errors':{agent.PILAR_DO_BANCO.get(d):agent.calcular_margem_erro([n for k,n in session.valores.items() if agent.CAMPOS[k]['dimensao']==d]) for d,_ in agent.TEMAS},
            'errorGeneral':agent.calcular_margem_erro(list(session.valores.values()))}

def handle(command):
    global conversation,context
    if command['operation'] == 'start':
        context = command['context']
        client = agent.criar_cliente()
        conversation = agent.ConversaColeta(client,termo_consentimento='Consentimento obtido pela interface autenticada.')
        replies = conversation._iniciar_conversa_com_equipe(context.get('teamName') or agent.EQUIPE_NAO_INFORMADA)
        replies = [text for text in replies if not text.startswith('(Seu código anônimo')]
    elif command['operation'] == 'resume':
        if conversation is None or not conversation.sessao.concluida or len(conversation.sessao.valores)==12:
            raise ValueError('Estado inválido.')
        pendentes = [k for k in agent.CAMPOS if k not in conversation.sessao.valores]
        conversation.sessao.pulados.clear()
        conversation.sessao.concluida = False
        conversation.fase = 'conversa'
        # Diz ao modelo exatamente quais itens faltam, para ele não voltar a itens já respondidos.
        lista = '; '.join(f'{k} (ex.: "{agent.CAMPOS[k]["variantes"][1]}")' for k in pendentes)
        conversation.mensagens.append({'role':'user','content':(
            f'[A pessoa decidiu responder aos {len(pendentes)} itens que tinham ficado sem resposta: {lista}. '
            'Pergunte SOMENTE sobre esses itens, um por vez, começando pelo primeiro, com uma pergunta diferente da '
            'que foi feita antes. Os outros itens já estão respondidos: não pergunte sobre eles.]')})
        replies = conversation._vez_do_modelo()
    elif command['operation'] == 'message':
        if conversation is None:
            raise ValueError('Conversa não iniciada.')
        replies = conversation.responder(command['message'])
    else:
        raise ValueError('Operação inválida.')
    result = snapshot(replies)
    if command['operation']=='message' and agent._sem_acento(command['message']) in ('sair','exit','quit'):
        result['state'] = 'cancelled'
        result['answers'] = []
    return result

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
            with open(os.devnull,'w') as quiet, contextlib.redirect_stdout(quiet):
                result = handle(json.loads(line))
            print(json.dumps({'ok':True,**result},ensure_ascii=False),flush=True)
        except (Exception,SystemExit):
            print(json.dumps({'ok':False,'error':'agent_unavailable'}),flush=True)
