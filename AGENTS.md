# Fluxo de desenvolvimento

Estas regras registram a preferência do responsável pelo projeto e valem para todo o repositório.

- Organize o trabalho por etapas de desenvolvimento, com uma branch própria para cada etapa. Não implemente mudanças diretamente em `main` ou `master`.
- Antes de iniciar uma nova etapa, crie uma branch com nome que descreva seu escopo, por exemplo `backend/avaliacoes`, `ui/relatorios` ou `fix/envio-email-google`. Use como base uma revisão que contenha as dependências necessárias.
- Mantenha ajustes da mesma etapa na branch correspondente. Crie outra branch quando mudar de etapa; não é necessário criar uma branch para cada pequeno ajuste ou commit.
- Separe a implementação em commits coerentes e revisáveis, com mensagens claras sobre o que mudou. Não misture mudanças de etapas diferentes no mesmo commit.
- Valide cada mudança com as verificações proporcionais ao seu impacto antes de registrá-la em commit.
- Inclua nos commits somente os arquivos relacionados ao trabalho. Preserve alterações preexistentes e nunca versione `.env`, credenciais, chaves ou bancos locais.
- Ao entregar uma etapa, informe a branch, os commits criados, as verificações realizadas e eventuais pendências.
