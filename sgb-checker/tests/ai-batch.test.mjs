import test from 'node:test';
import assert from 'node:assert/strict';
import { runAiAll } from '../js/ai-batch.js';
import { AiError } from '../js/ai.js';

const noSleep = async () => {};

test('runAiAll: 모두 점검, 진행 알림, 동시에 보내는 수 제한', async () => {
  let live = 0; let peak = 0; const seen = []; const prog = [];
  const r = await runAiAll([1, 2, 3, 4, 5, 6, 7], async (x) => { live++; peak = Math.max(peak, live); await new Promise((ok) => setTimeout(ok, 5)); seen.push(x); live--; }, { concurrency: 3, sleep: noSleep, onProgress: (p) => prog.push(p.done) });
  assert.equal(r.done, 7); assert.equal(r.failed, 0); assert.equal(r.fatal, null);
  assert.deepEqual([...seen].sort(), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(peak, 3);
  assert.equal(prog.at(-1), 7);
});

test('runAiAll: 한도·혼잡은 쉬었다 다시, 그래도 안 되면 실패로 세고 계속', async () => {
  const tries = new Map(); const waits = [];
  const r = await runAiAll(['a', 'b', 'c'], async (x) => {
    tries.set(x, (tries.get(x) || 0) + 1);
    if (x === 'a' && tries.get(x) === 1) throw new AiError('quota');
    if (x === 'b') throw new AiError('busy');
    if (x === 'c') throw new AiError('parse');
  }, { concurrency: 1, retries: 2, waitMs: 10, sleep: async (ms) => { waits.push(ms); } });
  assert.equal(tries.get('a'), 2);
  assert.equal(tries.get('b'), 3);
  assert.equal(tries.get('c'), 1);
  assert.equal(r.done, 3); assert.equal(r.failed, 2);
  assert.deepEqual(waits, [10, 10, 20]);
});

test('runAiAll: 키 문제면 바로 모두 멈춤, 멈추기를 누르면 남은 것은 보내지 않음', async () => {
  let n = 0;
  const r = await runAiAll([1, 2, 3, 4], async () => { n++; throw new AiError('key'); }, { concurrency: 1, sleep: noSleep });
  assert.equal(n, 1); assert.equal(r.fatal?.kind, 'key');
  let stop = false; let sent = 0;
  const r2 = await runAiAll([1, 2, 3, 4], async () => { sent++; if (sent === 2) stop = true; }, { concurrency: 1, sleep: noSleep, isStopped: () => stop });
  assert.equal(sent, 2); assert.equal(r2.stopped, true); assert.equal(r2.done, 2);
});
