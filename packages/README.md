# Argos

Pacotes TypeScript do Argos (escopo `@argos/*`), em monorepo npm.

- `core`: lógica pura por área (`base`, `transport`, `car`, `health`, `money`, `card`, `home`, `documents`).

Comandos na raiz: `npm run typecheck`, `npm test`, `npm run lint`.

Guarda de dados pessoais: `node scripts/install-hooks.mjs` instala o pre-commit (uma vez por clone).
