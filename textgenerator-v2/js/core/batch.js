// 일괄 초안 실행기. 순수 모듈 (sleep 주입 가능).
// concurrency=1 이면 하나씩 차례로, 사이에 간격을 둔다. concurrency>1 이면 그만큼 동시에 보낸다(간격 없음).
// retries>0 이면 한도·혼잡·시간초과처럼 잠시 뒤 될 수 있는 실패를 모아 retryDelayMs 뒤에 다시 한다.
// 멈춘 뒤 이어서 하면 남은 것부터.

const STOP_KINDS = new Set(['quota-day', 'key']);
/** 잠시 뒤 다시 하면 될 수 있는 실패 */
export const RETRY_KINDS = new Set(['quota-minute', 'busy', 'timeout', 'network', 'model', 'parse']);

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * @param {{ targets: string[], run: (id: string) => Promise<any>, intervalMs?: number, concurrency?: number,
 *           retries?: number, retryDelayMs?: number,
 *           sleep?: (ms: number) => Promise<void>, onProgress?: (state) => void }} opts
 *  run 이 'skipped' 를 돌려주면 건너뜀으로 센다.
 *  run 이 quota-day(또는 key) AiError 를 던지면 자동으로 멈추고 state.stopReason 에 적는다.
 *  그 기록은 실패로 세지 않고, 이어서 하면 그 기록부터 다시 한다.
 */
export function createBatch({ targets = [], run, intervalMs = 5000, concurrency = 1, retries = 0, retryDelayMs = 20000, sleep = defaultSleep, onProgress } = {}) {
  const total = targets.length;
  let queue = [...targets]; // 아직 시작하지 않은 것
  let retryList = []; // 이번 판에 잠시 실패해 다음 판에 다시 할 것
  let round = 0;
  const width = Math.max(1, Math.floor(Number(concurrency) || 1));
  const state = {
    total,
    done: 0,
    failed: [],
    skipped: 0,
    running: false,
    stoppedAt: null,
    stopReason: null,
    stopMessage: '',
    current: null,
    active: [], // 지금 보내는 중인 것 (동시 실행)
    retrying: 0, // 다시 하려고 기다리는 수
    next: 0, // 끝났거나 실패로 정해진 수 (다 하면 total)
    finished: total === 0,
  };
  let stopRequested = false;
  let wakers = new Set();
  let loop = null;

  const sync = () => {
    state.next = total - queue.length - retryList.length - state.active.length;
    state.retrying = retryList.length;
    state.current = state.active[0] ?? null;
  };
  const notify = () => {
    sync();
    if (typeof onProgress === 'function') {
      try { onProgress({ ...state, failed: [...state.failed], active: [...state.active] }); } catch { /* 화면 쪽 오류는 무시 */ }
    }
  };

  function pause(ms) {
    if (!ms || ms <= 0) return Promise.resolve();
    let wake;
    const p = new Promise((resolve) => { wake = resolve; wakers.add(resolve); });
    return Promise.race([Promise.resolve(sleep(ms)), p]).finally(() => { wakers.delete(wake); });
  }

  async function one(id) {
    state.active.push(id);
    notify();
    try {
      const r = await run(id);
      if (r === 'skipped') state.skipped += 1;
      else state.done += 1;
    } catch (err) {
      const kind = err && err.kind;
      const message = (err && (err.userMessage || err.message)) || String(err);
      if (STOP_KINDS.has(kind)) {
        if (!stopRequested) { state.stopReason = kind; state.stopMessage = message; }
        stopRequested = true;
        queue.unshift(id); // 이 기록은 다음에 다시
      } else if (round < retries && RETRY_KINDS.has(kind)) {
        retryList.push(id);
      } else {
        state.failed.push({ id, message });
      }
    } finally {
      state.active.splice(state.active.indexOf(id), 1);
      notify();
    }
  }

  async function worker(index) {
    let first = true;
    while (queue.length && !stopRequested) {
      if (!first && width === 1) {
        await pause(intervalMs);
        if (stopRequested) break;
      }
      first = false;
      await one(queue.shift());
    }
    void index;
  }

  async function runLoop() {
    state.running = true;
    state.stoppedAt = null;
    notify();
    for (;;) {
      await Promise.all(Array.from({ length: Math.min(width, Math.max(1, queue.length)) }, (_, i) => worker(i)));
      if (stopRequested || !retryList.length) break;
      // 잠시 실패한 것을 모아 한 번 더
      notify();
      await pause(retryDelayMs);
      if (stopRequested) break;
      round += 1;
      queue = [...queue, ...retryList];
      retryList = [];
    }
    // 멈췄으면 다시 할 것을 남은 목록 앞에 두어 이어서 하면 먼저 한다
    if (retryList.length) { queue = [...retryList, ...queue]; retryList = []; }
    state.running = false;
    sync();
    if (!queue.length) {
      state.finished = true;
      state.stoppedAt = null;
    } else {
      state.stoppedAt = state.next;
    }
    notify();
  }

  function startLoop() {
    if (state.running && loop) {
      // 멈추는 중이면 그 실행이 끝난 뒤 남은 것부터 다시
      if (stopRequested) return loop.then(() => startLoop());
      return loop;
    }
    if (state.finished) return Promise.resolve();
    stopRequested = false;
    loop = runLoop().finally(() => { loop = null; });
    return loop;
  }

  return {
    state,
    start() {
      return startLoop();
    },
    stop() {
      stopRequested = true;
      for (const w of [...wakers]) w();
      return loop || Promise.resolve();
    },
    resume() {
      state.stopReason = null;
      state.stopMessage = '';
      return startLoop();
    },
  };
}

/**
 * 일괄 대상 고르기. done 은 언제나 뺀다.
 *  selected: selectedIds 에 든 기록 (기록 순서 유지)
 *  unwritten: draft 와 final 이 모두 빈 기록 중 memo 가 있는 것
 */
export function pickBatchTargets(records, { mode = 'unwritten', selectedIds = [] } = {}) {
  const list = Array.isArray(records) ? records : [];
  const filled = (v) => typeof v === 'string' && v.trim() !== '';
  const notDone = list.filter((r) => r && r.status !== 'done');
  if (mode === 'selected') {
    const set = new Set(selectedIds);
    return notDone.filter((r) => set.has(r.id)).map((r) => r.id);
  }
  return notDone
    .filter((r) => !filled(r.draft) && !filled(r.final) && (filled(r.memo) || (Array.isArray(r.traits) && r.traits.some(filled)))) // 메모가 없어도 드러낼 모습을 골랐으면 대상
    .map((r) => r.id);
}
