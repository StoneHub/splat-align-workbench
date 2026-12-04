import { describe, expect, it } from 'vitest';
import { hasFocusedTests } from '../vite.config';

describe('hasFocusedTests (vite.config.ts reporter choice)', () => {
  it('treats a full run as unfocused', () => {
    expect(hasFocusedTests(['run'])).toBe(false);
    expect(hasFocusedTests([])).toBe(false);
    expect(hasFocusedTests(['run', '--reporter', 'dot', '--config', 'vite.config.ts'])).toBe(false);
    expect(hasFocusedTests(['run', '--reporter=dot', '--silent'])).toBe(false);
  });

  it('treats a file or name filter as focused', () => {
    expect(hasFocusedTests(['run', 'src/app/overlayTrace.test.ts'])).toBe(true);
    expect(hasFocusedTests(['run', '--reporter', 'dot', 'overlayTrace'])).toBe(true);
    expect(hasFocusedTests(['run', '-t', 'overlay trace'])).toBe(true);
    expect(hasFocusedTests(['run', '--testNamePattern=overlay'])).toBe(true);
    expect(hasFocusedTests(['src/app'])).toBe(true);
  });
});
