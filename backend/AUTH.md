# Login e administração

Na branch `backend/login-permissoes`, instale as dependências com `npm.cmd install`, copie `.env.example` para `.env` e inicie com `npm.cmd run dev`.

Crie as três contas locais com `node backend/seed.mjs`. As credenciais ficam em `.runtime/test-logins.txt`, fora do Git. Execute os testes com `node --test backend/tests/auth.test.mjs`.

O SMTP Google precisa de `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `CORPORATE_DOMAINS` e `APP_URL`. O cadastro não é concluído sem aceitação SMTP. Novas contas devem trocar a senha antes de continuar.

Senhas usam scrypt com salt; e-mails usam AES-256-GCM e índice HMAC. Sessões ficam em cookies HttpOnly, com CSRF, expiração e revogação. Preserve `.runtime/key.hex` ou configure `NIKSEN_MASTER_KEY`. SQLite usa o schema fornecido com migrações aditivas; não é criptografia do arquivo inteiro.

ADM gerencia usuários e equipes. RH e ADM são perfis separados. O ADM nunca recebe acesso a relatórios coletivos. Os relatórios estão implementados na branch seguinte, `backend/relatorios`.
