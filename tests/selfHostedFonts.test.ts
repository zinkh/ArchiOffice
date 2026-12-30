import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('Polices hébergées avec l’application', () => {
  it.each(['index.html', 'src/index.css', 'src/fonts.css', 'vite.config.ts', 'public/.htaccess'])(
    '%s ne demande aucune police à Google',
    path => {
      expect(read(path)).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
    },
  );

  it('déclare Inter, JetBrains Mono et Manrope avec des fichiers présents', () => {
    const css = read('src/fonts.css');
    for (const family of ['Inter', 'JetBrains Mono', 'Manrope']) {
      expect(css).toContain(`font-family: '${family}'`);
    }
    const files = [...css.matchAll(/url\('([^']+)'\)/g)].map(match => match[1]);
    expect(files).toHaveLength(9);
    for (const file of files) expect(() => require.resolve(file)).not.toThrow();
  });
});
