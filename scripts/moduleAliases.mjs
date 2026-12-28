// Où se trouvent la couche IA commune et le module d'agents, pour Vite et Vitest.
// tsx, esbuild et tsc lisent la même règle dans tsconfig.json (`paths`).
// Le module d'agents est facultatif : son dépôt privé se clone dans packages/archioffice-agents.
// AGENTS_MODULE=absent force le remplaçant, pour vérifier la version sans agents.
import fs from 'node:fs';
import path from 'node:path';

export function moduleAliases(root) {
  const at = p => path.resolve(root, p);
  const agents = at('packages/archioffice-agents/src');
  const present = process.env.AGENTS_MODULE !== 'absent' && fs.existsSync(path.join(agents, 'server/index.ts'));
  return [
    { find: /^@zinkh\/archioffice-ai$/, replacement: at('packages/archioffice-ai/src/index.ts') },
    { find: /^@zinkh\/archioffice-ai\/llm$/, replacement: at('packages/archioffice-ai/src/llm/index.ts') },
    { find: /^@zinkh\/archioffice-ai\/(.+)$/, replacement: at('packages/archioffice-ai/src') + '/$1.ts' },
    { find: /^@zinkh\/archioffice-agents\/server$/, replacement: present ? path.join(agents, 'server/index.ts') : at('packages/agents-absent/server.ts') },
    { find: /^@zinkh\/archioffice-agents\/client$/, replacement: present ? path.join(agents, 'client/index.ts') : at('packages/agents-absent/client.tsx') },
    { find: /^@\//, replacement: at('.') + '/' },
  ];
}
