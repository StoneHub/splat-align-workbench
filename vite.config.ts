import { defineConfig } from 'vitest/config';

// Vitest CLI options that take their value as the next argument, so that value is
// not mistaken for a test file filter.
const OPTIONS_WITH_SEPARATE_VALUE = new Set([
  '-c',
  '--config',
  '-r',
  '--root',
  '--dir',
  '--reporter',
  '--outputFile',
  '--project',
  '--environment',
  '--pool',
  '--shard',
  '--mode',
  '--maxWorkers',
  '--testTimeout',
  '--retry',
  '--bail',
  '--exclude',
  '--sequence.seed',
  '--sequence.shuffle'
]);

const SUBCOMMANDS = new Set(['run', 'watch', 'dev', 'related']);

/**
 * True when the command focuses on specific tests: a file filter such as
 * `npm test -- src/app/overlayTrace.test.ts`, or a name filter (`-t`).
 */
export function hasFocusedTests(args: readonly string[]): boolean {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '-t' || arg.startsWith('-t=') || arg.startsWith('--testNamePattern')) return true;
    if (arg.startsWith('-')) {
      if (!arg.includes('=') && OPTIONS_WITH_SEPARATE_VALUE.has(arg)) i += 1;
      continue;
    }
    if (i === 0 && SUBCOMMANDS.has(arg)) continue;
    return true;
  }
  return false;
}

// Read argv through globalThis: this repo's tsconfig has no Node types.
const argv = (globalThis as { process?: { argv?: string[] } }).process?.argv ?? [];
const focused = hasFocusedTests(argv.slice(2));

export default defineConfig({
  server: {
    host: '127.0.0.1',
    port: 5173
  },
  test: focused
    ? {
        // Focused run: print every test's console output, for humans and agents alike.
        // Without this, Vitest picks its agent reporter under Claude Code, Codex and
        // similar tools, and that reporter hides stdout from passing tests.
        reporters: ['default']
      }
    : {
        // Full suite: keep it short. Passing tests' console output (such as the
        // overlay trace) stays hidden; a failing test still prints its logs.
        // Reporters are left to Vitest so CI keeps its github-actions reporter.
        silent: 'passed-only'
      }
});
