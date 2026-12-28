---
paths:
  - "packages/archioffice-agents/**"
  - "mcp-server.ts"
  - "server/agent*.ts"
  - "server/routes/agent*.ts"
  - "server/mcp*.ts"
  - "src/components/agents/**"
  - "src/pages/Agent*.tsx"
---

# Agents IA et serveur MCP

Le module d'agents est propriétaire et vit dans le dépôt privé ArchiOffice-Agents, cloné dans
`packages/archioffice-agents` (dossier ignoré par Git). Ses règles détaillées sont dans son `docs/agents-mcp.md`.

- **Aucun fichier du module n'entre dans ce dépôt**, ni en code, ni en test, ni en documentation.
- ArchiOffice doit se construire et passer ses tests SANS le module : `tsconfig.json` et
  `scripts/moduleAliases.mjs` dirigent alors `@zinkh/archioffice-agents/server` et `/client` vers
  `packages/agents-absent`. Tout export utilisé par le cœur doit y exister.
- Production : le `Dockerfile` récupère le module avec `AGENTS_REPO_TOKEN` (`scripts/fetch-agents.sh`).
- `AGENTS_MODULE=absent` force ce remplaçant dans Vite et Vitest.
- Modèles d'IA, lecture de documents, OCR : `packages/archioffice-ai` (`@zinkh/archioffice-ai`), commun aux deux.
- Tailwind ne parcourt pas un dossier ignoré par Git : le module est nommé par `@source` dans `src/index.css`.
