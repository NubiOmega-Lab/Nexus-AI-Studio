import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Vite dev server file watcher', () => {
  it('ignores archive files and build artifacts so locked zip files cannot crash watch on Windows', () => {
    const config = readFileSync(join(process.cwd(), 'vite.config.ts'), 'utf8');
    expect(config).toContain('**/*.zip');
    expect(config).toContain('**/dist/**');
    expect(config).toContain('**/node_modules/**');
  });
});
