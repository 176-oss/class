// 결과의 모든 학생 글을 AI로 점검 (AI 점검이 켜져 있을 때 점검하기 뒤에 저절로).
// 순수 모듈: review(item) 를 주입받아 몇 명씩 함께 보낸다. 한도·혼잡이면 잠시 쉬고 다시, 키·모델 문제면 모두 멈춘다.

export const AI_BATCH = { concurrency: 3, retries: 2, waitMs: 20000 };
const FATAL = new Set(['key', 'model']);
const RETRY = new Set(['quota', 'busy', 'timeout', 'network']);

/**
 * items: 점검할 것들, review(item) -> Promise (결과 반영은 review 안에서)
 * opts: { concurrency, retries, waitMs, sleep, onProgress({ done, total, failed }), isStopped() }
 * @returns { done, failed, total, stopped, fatal: AiError|null }
 */
export async function runAiAll(items, review, opts = {}) {
  const { concurrency = AI_BATCH.concurrency, retries = AI_BATCH.retries, waitMs = AI_BATCH.waitMs } = opts;
  const sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const stopped = () => !!opts.isStopped?.();
  const total = items.length;
  let next = 0; let done = 0; let failed = 0; let fatal = null;
  const tick = () => opts.onProgress?.({ done, total, failed });
  async function worker() {
    while (!fatal && !stopped() && next < total) {
      const it = items[next++];
      for (let attempt = 0; ; attempt++) {
        try { await review(it); break; } catch (e) {
          const kind = e?.kind || 'unknown';
          if (FATAL.has(kind)) { fatal = e; break; }
          if (RETRY.has(kind) && attempt < retries && !stopped()) { await sleep(waitMs * (attempt + 1)); continue; }
          failed += 1;
          break;
        }
      }
      if (fatal) break;
      done += 1;
      tick();
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, total)) }, worker));
  return { done, failed, total, stopped: stopped(), fatal };
}
