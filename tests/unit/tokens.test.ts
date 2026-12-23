import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const tokens = readFileSync(join(root, 'src/theme/tokens.css'), 'utf8');

function collectCss(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? collectCss(path) : path.endsWith('.css') ? [path] : [];
  });
}

function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance(hex: string): number {
  const channels = hexToRgb(hex).map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrast(a: string, b: string): number {
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function tokenValue(name: string): string {
  const match = tokens.match(new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})`));
  if (!match?.[1]) throw new Error(`Missing token ${name}`);
  return match[1];
}

describe('UI Design System v1.3 — design tokens', () => {
  it('defines the exact approved token palette in one central file', () => {
    const expected: Record<string, string> = {
      '--nx-bg': '#171B22',
      '--nx-surface-1': '#202630',
      '--nx-surface-2': '#252D38',
      '--nx-surface-3': '#2C3541',
      '--nx-border': '#394452',
      '--nx-border-subtle': '#303A46',
      '--nx-text': '#E7EBF0',
      '--nx-text-secondary': '#B2BBC6',
      // Documented AA contrast adjustment in docs/DESIGN_REVIEW.md
      '--nx-text-muted': '#929EAC',
      '--nx-accent': '#4289DA',
      '--nx-accent-hover': '#4E94E6',
      '--nx-accent-soft': '#263D56',
      '--nx-teal': '#58A99D',
      '--nx-success': '#63A987',
      '--nx-warning': '#D0A45C',
      '--nx-danger': '#C96D70',
      '--nx-focus': '#8BB9EA',
    };
    for (const [name, value] of Object.entries(expected)) {
      expect(tokenValue(name).toLowerCase()).toBe(value.toLowerCase());
    }
    expect(tokens).toContain('color-scheme: dark');
  });

  it('passes WCAG AA contrast for primary, secondary and muted text on all surfaces', () => {
    const surfaces = ['--nx-bg', '--nx-surface-1', '--nx-surface-2', '--nx-surface-3'];
    for (const text of ['--nx-text', '--nx-text-secondary', '--nx-text-muted']) {
      for (const surface of surfaces) {
        expect(contrast(tokenValue(text), tokenValue(surface)), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(contrast('#171B22', tokenValue('--nx-accent'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#171B22', tokenValue('--nx-success'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#171B22', tokenValue('--nx-warning'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#171B22', tokenValue('--nx-danger'))).toBeGreaterThanOrEqual(4.5);
    for (const text of ['--nx-accent-text', '--nx-teal-text', '--nx-success-text', '--nx-warning-text', '--nx-danger-text']) {
      for (const surface of ['--nx-surface-1', '--nx-surface-2', '--nx-surface-3', '--nx-accent-soft']) {
        expect(contrast(tokenValue(text), tokenValue(surface)), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    // Audio waveform bars are non-text UI graphics (>= 3:1) on dark lanes.
    for (const wave of ['--nx-waveform-narration', '--nx-waveform-music']) {
      for (const surface of ['--nx-bg', '--nx-surface-1', '--nx-accent-soft']) {
        expect(contrast(tokenValue(wave), tokenValue(surface)), `${wave} on ${surface}`).toBeGreaterThanOrEqual(3);
      }
    }
    expect(contrast(tokenValue('--nx-text'), tokenValue('--nx-clip-text-bg'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(tokenValue('--nx-clip-text-border'), tokenValue('--nx-clip-text-bg'))).toBeGreaterThanOrEqual(3);
    expect(contrast(tokenValue('--nx-clip-text-border'), tokenValue('--nx-bg'))).toBeGreaterThanOrEqual(3);
  });

  it('contains no neon, glow, cyberpunk or saturated gradient styling in any CSS', () => {
    const files = collectCss(join(root, 'src'));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const css = readFileSync(file, 'utf8').toLowerCase();
      expect(css, file).not.toMatch(/linear-gradient|radial-gradient|conic-gradient/);
      expect(css, file).not.toMatch(/neon|cyberpunk|glow|drop-shadow/);
      expect(css, file).not.toMatch(/box-shadow:\s*0\s+0\s+[1-9]\d*px/);
      // All hex colors belong to the central token file only.
      if (!file.endsWith('tokens.css')) {
        expect(css, `hardcoded hex color in ${file}`).not.toMatch(/#[0-9a-f]{3,8}\b/);
      }
    }
  });
});
