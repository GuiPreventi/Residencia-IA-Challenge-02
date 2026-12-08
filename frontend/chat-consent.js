// Based on TERMO_CONSENTIMENTO in backend/agent1_source/agente1.py.
// The web wording reflects authenticated accounts, personal reports and dated
// assessments. The source collector's original document remains unchanged.
export const consentTerm = `
  <section><h3>Sobre o projeto e a conversa</h3>
    <p>Este é um projeto acadêmico do Challenge 2 — Agente Inteligente, da PUC-Campinas. A Niksen conversa com você sobre como tem se sentido no trabalho, incluindo cansaço, motivação, concentração e emoções, com base nos 12 itens do questionário BAT sobre sintomas de esgotamento relacionados ao trabalho.</p>
    <p>Com suas respostas, o sistema calcula pontuações. Esta conversa não faz diagnóstico e não substitui avaliação ou acompanhamento de um profissional.</p></section>
  <section><h3>Sua participação é voluntária</h3>
    <p>Você decide se quer participar. Pode pular qualquer pergunta ou encerrar quando quiser, pelo botão “Encerrar conversa” ou digitando “sair”. A conversa se limita ao questionário: o assistente não responde a outros assuntos e pode encerrar a coleta se ela sair muito do tema.</p>
    <p>Se houver itens pulados, a avaliação ficará incompleta e sem pontuação final. Você poderá responder aos itens pendentes enquanto a conversa ainda estiver disponível. A análise só será concluída quando todos os 12 itens tiverem sido respondidos.</p></section>
  <section><h3>Identificação e privacidade</h3>
    <p>O assistente não pede seu nome nem dados que identifiquem você. Sua participação usa o ID aleatório associado à sua conta e a equipe cadastrada pelo administrador. Esse ID é um identificador: ele não torna a conta completamente anônima, pois permanece associado a ela no sistema.</p>
    <p>Seu e-mail de acesso fica criptografado no banco e é visível para você no Perfil. Nas equipes e nos relatórios coletivos, a identificação dos participantes usa somente os IDs, sem exibir seus e-mails. A senha de acesso é armazenada como um hash de segurança.</p></section>
  <section><h3>O que fica registrado</h3>
    <p>O banco registra o aceite e sua data, o ID da conta, a equipe no início da coleta e o estado da conversa. Ao finalizar a coleta, registra também a data da avaliação, os itens BAT padronizados, as frequências respondidas em números e palavras, as notas, a quantidade de itens pendentes e, quando a avaliação estiver completa, as pontuações calculadas.</p>
    <p>Para explicar cada nota, o banco também registra, em cada um dos 12 itens, a pergunta feita pelo assistente, a sua resposta naquele momento e a justificativa da nota atribuída. Esses textos ficam criptografados no banco.</p>
    <p>O restante da conversa não é gravado no banco de dados. Ele fica temporariamente na memória do servidor para permitir a continuidade da conversa. Conversas sem atividade expiram após 30 minutos; reiniciar o servidor também descarta esse conteúdo temporário.</p></section>
  <section><h3>Quem pode consultar os resultados</h3>
    <p>Você pode consultar os próprios resultados na área Acompanhamento. O RH consulta resultados agregados por equipe e período, com a lista de IDs dos participantes.</p>
    <p>No relatório de equipe, o RH também vê a explicabilidade de cada participante, identificada apenas pelo ID: a pergunta feita pelo assistente, a resposta registrada, a nota e a justificativa de cada item. O RH não vê seu e-mail, mas o texto das suas respostas pode conter informações que permitam identificar você; evite incluir nomes ou detalhes pessoais nas respostas.</p>
    <p>Para gerar um relatório de equipe, são necessárias pelo menos cinco pessoas com avaliações completas no período selecionado. O perfil de administrador gerencia usuários e equipes e não tem acesso aos relatórios da equipe.</p></section>
  <section><h3>Encerramento e exclusão dos dados</h3>
    <p>Encerrar uma conversa antes da conclusão descarta a coleta em andamento e eventual avaliação incompleta associada a ela. Avaliações já concluídas permanecem disponíveis no seu histórico. O protocolo do assistente também pode encerrar a coleta em situações de risco, sem registrar novos resultados.</p>
    <p>Depois, você pode solicitar a exclusão dos seus dados informando seu ID de participante, disponível no Perfil.</p></section>
  <section><h3>Sua decisão</h3>
    <p>Ao confirmar a leitura e aceitar este termo, você concorda em participar voluntariamente da conversa e com o registro e o uso dos resultados da forma descrita acima. Se não quiser participar, selecione “Agora não” ou feche esta janela. A conversa só começa após o seu aceite.</p></section>
`;
