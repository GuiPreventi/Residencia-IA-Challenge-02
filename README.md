# Niksen · Bem-estar no trabalho

Front-end de demonstração inspirado no layout original Niksen e na documentação do projeto de prevenção de burnout.

## Executar

Requer Node.js 20 ou superior. Não há dependências para instalar.

```sh
cd frontend
npm run dev
```

O servidor solicita a abertura do navegador padrão em http://127.0.0.1:5173 assim que está pronto. Se a porta estiver ocupada, tenta a próxima e abre o endereço correspondente. Falhas ao abrir o navegador aparecem no terminal. No PowerShell com scripts bloqueados, use `npm.cmd run dev`. Esse comando também funciona na raiz do repositório, sem entrar em `frontend`.

Para iniciar sem abrir o navegador, use `npm.cmd run dev -- --no-open`.

O modo `dev` acompanha alterações nos arquivos do front e atualiza o navegador automaticamente. Mudanças no CSS preservam a tela e os campos preenchidos; mudanças em JavaScript, HTML e imagens recarregam a página. `npm.cmd start` inicia o servidor sem recarga automática.

## Experiência

- Login visual com validação; botão para explorar a demonstração.
- Acesso direto à conversa anônima, sem login.
- Consentimento voluntário e seleção de equipe antes de enviar mensagens.
- Roteiro de conversa com respostas fixas, sem modelo de IA.
- Painel de gestão com dados fictícios e indicadores bloqueados para equipes com menos de cinco respostas (Operações).
- Exportação do resumo demonstrativo em TXT e perfil editável.
- Layout responsivo, navegação por teclado, diálogos nativos e respeito à preferência de movimento reduzido.

## Limites do protótipo

Somente front-end. Não há autenticação real, backend, avaliação BAT-12, diagnóstico, envio de e-mail ou integração com agentes. O servidor Node serve apenas os arquivos estáticos. Não use senhas ou dados pessoais reais.

As mensagens ficam em memória e são descartadas ao recarregar, sair ou criar nova conversa. Nenhuma conversa é armazenada no `localStorage`. Apenas nome, e-mail e área do perfil são persistidos quando o usuário seleciona **Salvar alterações**; o perfil pode ser apagado pela própria interface.

Os indicadores são exemplos agregados; resultados individuais não são expostos.

## Verificação

```sh
cd frontend
npm run check
```

O projeto usa HTML, CSS e JavaScript nativos, sem build. Os arquivos estão em `frontend/`; os recursos de marca foram reaproveitados do ZIP fornecido.
