// Based on TERMO_CONSENTIMENTO in backend/agent1_source/agente1.py.
// The web wording reflects authenticated accounts, personal reports, 30-day
// retention, and LGPD account deletion.
export const consentTerm = `
  <section><h3>Sobre o projeto e a conversa</h3>
    <p>Este é um projeto acadêmico do Challenge 2 — Agente Inteligente, da PUC-Campinas. A Niksen conversa com você sobre como tem se sentido no trabalho, incluindo cansaço, motivação, concentração e emoções, com base nos 12 itens do questionário BAT sobre sintomas de esgotamento relacionados ao trabalho.</p>
    <p>Com suas respostas, o sistema calcula pontuações e gera análises individuais e coletivas para acompanhamento dos indicadores relacionados ao esgotamento profissional.</p>
    <p>Esta conversa não faz diagnóstico e não substitui avaliação ou acompanhamento de um profissional.</p></section>
  <section><h3>Sua participação é voluntária</h3>
    <p>Você decide se quer participar. Pode encerrar quando quiser, pelo botão “Encerrar conversa” ou digitando “sair”.</p>
    <p>A conversa se limita ao questionário: o assistente não responde a outros assuntos e pode encerrar a coleta se ela sair muito do tema.</p>
    <p>Se encerrar antes de responder aos 12 itens, a coleta em andamento é descartada sem pontuação final. Se apenas sair da página ou da conta, seu progresso fica salvo de forma criptografada por até 7 dias para retomada; após esse prazo, o rascunho é descartado automaticamente. A análise só será concluída quando todos os 12 itens tiverem sido respondidos.</p></section>
  <section><h3>Identificação e privacidade</h3>
    <p>O assistente não pede seu nome nem dados que identifiquem você diretamente. Sua participação utiliza o ID aleatório associado à sua conta e a equipe cadastrada pelo administrador.</p>
    <p>Esse ID é um identificador pseudonimizado: ele não torna a conta completamente anônima, pois permanece associado a ela no sistema.</p>
    <p>Seu e-mail de acesso fica criptografado no banco e é visível para você no Perfil. Nas equipes e nos relatórios coletivos, a identificação dos participantes utiliza somente os IDs, sem exibir seus e-mails. A senha de acesso é armazenada como um hash de segurança.</p></section>
  <section><h3>O que fica registrado</h3>
    <p>O sistema armazena informações relacionadas à sua participação e às avaliações realizadas, incluindo:</p>
    <ul>
      <li>O aceite do termo e sua data.</li>
      <li>O ID da conta e a equipe no início da coleta.</li>
      <li>O estado da conversa.</li>
      <li>O conteúdo das conversas realizadas com a Niksen.</li>
      <li>A data da avaliação e os 12 itens BAT padronizados.</li>
      <li>As frequências respondidas, tanto em números quanto em palavras.</li>
      <li>As notas, a quantidade de itens pendentes e, quando a avaliação estiver completa, as pontuações calculadas.</li>
      <li>Os resultados e as informações necessárias para a geração dos relatórios individuais e coletivos.</li>
    </ul>
    <p>O conteúdo das conversas é armazenado para permitir o registro e a análise das interações, apoiar o processamento das respostas e possibilitar a geração dos resultados relacionados ao questionário.</p></section>
  <section><h3>Finalidade do uso dos dados</h3>
    <p>Os dados coletados serão utilizados exclusivamente no contexto do projeto para:</p>
    <ul>
      <li>Analisar as respostas aos 12 itens do questionário BAT.</li>
      <li>Calcular e acompanhar os indicadores relacionados aos sintomas de esgotamento profissional.</li>
      <li>Gerar relatórios individuais para que cada participante possa acompanhar seus próprios resultados.</li>
      <li>Gerar relatórios coletivos com indicadores agregados por equipe e período.</li>
      <li>Apoiar a identificação de fatores de risco psicossociais relacionados ao trabalho e subsidiar ações preventivas.</li>
    </ul>
    <p>Os resultados não têm finalidade diagnóstica e não devem ser utilizados isoladamente para decisões disciplinares, avaliações de desempenho ou outras decisões individuais relacionadas ao vínculo de trabalho.</p></section>
  <section><h3>Prazo de armazenamento dos dados</h3>
    <p>Os dados relacionados à sua participação, incluindo o conteúdo das conversas, as respostas e os resultados das avaliações, serão mantidos pelo período de até <em>1 mês</em>.</p>
    <p>Após esse período, os dados serão excluídos do banco de dados, conforme a política de retenção do projeto.</p></section>
  <section><h3>Quem pode consultar os resultados</h3>
    <p>Você pode consultar seus próprios resultados e o respectivo relatório individual na área Acompanhamento.</p>
    <p>O RH consulta relatórios coletivos com resultados agregados por equipe e período, podendo visualizar também os registros de respostas e pontuações associados exclusivamente aos IDs aleatórios dos participantes, sem acesso a nomes, e-mails ou qualquer dado que permita identificar quem é cada pessoa.</p>
    <p>Para gerar um relatório de equipe, são necessárias pelo menos cinco pessoas com avaliações completas no período selecionado.</p>
    <p>O perfil de administrador gerencia usuários e equipes e não tem acesso aos relatórios da equipe.</p></section>
  <section><h3>Encerramento e exclusão dos dados</h3>
    <p>Encerrar uma conversa antes da conclusão descarta a coleta em andamento e eventual avaliação incompleta associada a ela. Avaliações já concluídas permanecem disponíveis durante o prazo de armazenamento estabelecido.</p>
    <p>O protocolo do assistente também pode encerrar a coleta em situações de risco, sem registrar novos resultados.</p>
    <p>Você pode excluir diretamente sua conta e seus dados pessoais a qualquer momento na área Perfil (mantendo-se apenas os indicadores numéricos agregados e irreversivelmente anonimizados nas estatísticas da equipe), ou solicitar a exclusão informando seu ID de participante.</p></section>
  <section><h3>Sua decisão</h3>
    <p>Ao confirmar a leitura e aceitar este termo, você concorda em participar voluntariamente da conversa e com o registro, armazenamento, análise e utilização dos seus dados para as finalidades descritas acima, durante o prazo informado.</p>
    <p>Se não quiser participar, selecione “Agora não” ou feche esta janela.</p>
    <p>A conversa só começa após o seu aceite.</p></section>
`;
