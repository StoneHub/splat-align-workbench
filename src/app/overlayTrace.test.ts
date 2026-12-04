// Issue #17 diagnostic: trace pick -> solve -> change/disable one pair -> preview
// through the real WorkbenchController with in-memory viewers (no GPU, no files).
// Run: npm test -- src/app/overlayTrace.test.ts --reporter=default
// (--reporter=default keeps stdout visible when Vitest auto-selects its agent reporter.)
// The trace prints to stdout even on failure; the first failing expectation names the step.
import { describe, expect, it } from 'vitest';
import { MemoryAnalyticsProvider } from '../analytics/analytics';
import { applySim3, solveSim3, type Sim3Transform, type Vec3 } from '../domain/sim3';
import { createSyntheticStitchFixture } from '../devFixtures/syntheticSplat';
import { InMemorySplatViewer } from '../rendering/InMemorySplatViewer';
import { createWorkbenchController, type WorkbenchCommand } from './WorkbenchController';

type Expect = { used: string[]; solve: 'none' | 'exact' | 'outlier' };

const flat = (t: Sim3Transform) => [t.scale, ...t.rotation.flat(), ...t.translation];
const maxDiff = (a: Sim3Transform, b: Sim3Transform) => Math.max(...flat(a).map((v, i) => Math.abs(v - flat(b)[i])));
const fmt = (n: number) => n.toFixed(4);
const fmtT = (t: Sim3Transform) =>
  `s=${fmt(t.scale)} t=[${t.translation.map(fmt)}] R=[${t.rotation.map(row => row.map(fmt).join(',')).join(' | ')}]`;

describe('overlay trace (issue #17)', () => {
  it('keeps pair IDs, solve result and overlay transform in step through pick, change, disable', async () => {
    const fixture = createSyntheticStitchFixture();
    const known = fixture.manifest.knownSourceToTarget;
    const viewers = { target: new InMemorySplatViewer(), source: new InMemorySplatViewer(), overlay: new InMemorySplatViewer() };
    const analytics = new MemoryAnalyticsProvider();
    const controller = createWorkbenchController({ viewers, analytics, downloads: { save: () => {} } });
    let step = 0;
    const trace: string[] = [];

    const run = async (label: string, commands: WorkbenchCommand[], want: Expect) => {
      step += 1;
      const eventStart = analytics.events.length;
      for (const command of commands) {
        const outcome = await controller.execute(command);
        expect(outcome.ok, `step ${step} ${label}: ${command.kind} failed`).toBe(true);
      }
      const snap = controller.current();
      const scene = viewers.overlay.currentScene();
      const used = snap.pairs.filter(p => p.enabled && p.target && p.source);
      const solveEvents = analytics.events.slice(eventStart).filter(e => e.name === 'solve_attempted');
      const solvedWith = solveEvents.at(-1)?.properties.pairCount;
      const overlay = scene.kind === 'overlay' ? scene.source?.sourceToTarget ?? null : null;
      const diag = scene.kind === 'overlay' ? scene.diagnostics : [];
      const a = snap.alignment;

      trace.push([
        `step ${step} ${label}`,
        `  pairs: ${snap.pairs.map(p => `${p.id}${p.enabled ? '' : '(off)'}${p.target ? 'T' : '-'}${p.source ? 'S' : '-'}`).join(' ')}  active=${snap.activePairId}/${snap.activeSide}`,
        `  solve inputs (enabled+complete): [${used.map(p => p.id)}]  ${solvedWith === undefined ? 'no solve attempted' : `controller solved with ${solvedWith} pair(s)`}`,
        `  solve: ${a ? `ok rmse=${a.rmse.toExponential(2)} ${fmtT(a.transform)} dKnown=${maxDiff(a.transform, known).toExponential(2)}` : 'none'}`,
        `  overlay: ${scene.kind}${overlay ? ` ${fmtT(overlay)} overlay==solve:${a ? maxDiff(overlay, a.transform) === 0 : 'n/a'}` : ' source=null'} diag=[${diag.map(d => `${d.id}${d.enabled ? '' : '(off)'}${d.selected ? '*' : ''}`)}]`,
        `  status: ${snap.status}`
      ].join('\n'));

      const at = `step ${step} ${label}`;
      expect(used.map(p => p.id), `${at}: enabled+complete pair IDs`).toEqual(want.used);
      if (want.solve === 'none') {
        expect(a, `${at}: expected no Alignment`).toBeNull();
        expect(overlay, `${at}: overlay still shows a source transform without an Alignment`).toBeNull();
        return;
      }
      expect(a, `${at}: expected an Alignment`).not.toBeNull();
      if (!a) return;
      expect(solvedWith, `${at}: controller solved with a different pair count than the enabled+complete pairs`).toBe(want.used.length);
      const independent = solveSim3(used.map(p => p.source as Vec3), used.map(p => p.target as Vec3));
      if (!independent.ok) throw new Error(`${at}: independent solve failed: ${independent.reason}`);
      expect(maxDiff(a.transform, independent.transform), `${at}: controller Alignment != solveSim3 over [${want.used}]`).toBeLessThan(1e-9);
      if (want.solve === 'exact') {
        expect(a.rmse, `${at}: rmse`).toBeLessThan(1e-6);
        expect(maxDiff(a.transform, known), `${at}: Alignment != known fixture transform`).toBeLessThan(1e-6);
      } else {
        expect(a.rmse, `${at}: rmse should show the bad pair`).toBeGreaterThan(1e-3);
      }
      expect(overlay, `${at}: overlay preview has no source transform`).not.toBeNull();
      expect(overlay && maxDiff(overlay, a.transform), `${at}: overlay preview transform is stale (!= current Alignment)`).toBe(0);
      expect(diag.map(d => [d.id, d.enabled]), `${at}: overlay diagnostics != snapshot pairs`).toEqual(snap.pairs.map(p => [p.id, p.enabled]));
    };

    try {
      await run('change-mode stitch + load-synthetic', [{ kind: 'change-mode', mode: 'stitch' }, { kind: 'load-synthetic' }], { used: [], solve: 'none' });

      const picked: string[] = [];
      for (const landmark of fixture.manifest.landmarks) {
        await run(`pick ${landmark.id} target`, [
          { kind: 'select-pair', pairId: landmark.id },
          { kind: 'record-pick', side: 'target', point: landmark.target }
        ], { used: picked, solve: 'none' });
        picked.push(landmark.id);
        await run(`pick ${landmark.id} source`, [{ kind: 'record-pick', side: 'source', point: landmark.source }], {
          used: [...picked],
          solve: picked.length === fixture.manifest.landmarks.length ? 'exact' : 'none'
        });
      }

      // Extra pair E with a deliberately wrong source point, so a pair that is
      // (or is not) used in the solve visibly moves the transform.
      const eSource: Vec3 = [2, 0.5, 0.3];
      const eTarget = applySim3(known, eSource);
      const eWrong: Vec3 = [eSource[0] + 0.8, eSource[1] - 0.6, eSource[2] + 0.4];
      await run('add pair E, pick with wrong source', [
        { kind: 'add-pair' },
        { kind: 'record-pick', side: 'target', point: eTarget },
        { kind: 'record-pick', side: 'source', point: eWrong }
      ], { used: ['A', 'B', 'C', 'D', 'E'], solve: 'outlier' });
      await run('disable E', [{ kind: 'set-pair-enabled', pairId: 'E', enabled: false }], { used: ['A', 'B', 'C', 'D'], solve: 'exact' });
      await run('re-enable E', [{ kind: 'set-pair-enabled', pairId: 'E', enabled: true }], { used: ['A', 'B', 'C', 'D', 'E'], solve: 'outlier' });
      await run('change E source to the correct point', [
        { kind: 'select-pair', pairId: 'E' },
        { kind: 'arm-pick', pairId: 'E', side: 'source' },
        { kind: 'record-pick', side: 'source', point: eSource }
      ], { used: ['A', 'B', 'C', 'D', 'E'], solve: 'exact' });
      await run('disable C (stitch needs 2 plane guides; D+E remain)', [{ kind: 'set-pair-enabled', pairId: 'C', enabled: false }], { used: ['A', 'B', 'D', 'E'], solve: 'exact' });
      await run('disable D (only 1 plane guide left: no solve)', [{ kind: 'set-pair-enabled', pairId: 'D', enabled: false }], { used: ['A', 'B', 'E'], solve: 'none' });
    } finally {
      console.log(trace.join('\n'));
    }
  });
});
