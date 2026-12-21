// Gemini 모델 고르기: 작성 도우미와 점검기가 함께 쓴다. DOM·import 없음 (fetch, 요청 함수, storage 는 주입).
// 작성 도우미 textgenerator-v2/js/core/gemini-models.js 와 글자 하나까지 같아야 한다 (점검기 시험이 비교함). 고칠 때는 두 곳을 함께.
//
// 확인 결과 함께 쓰기: localStorage 'class:gemini-model-check' = JSON { v: 1, keyTail, check: { at, results, listed } }
// keyTail 은 키 끝 4자리 (다른 키로 확인한 결과는 쓰지 않음). 학생 정보는 없다.

export const MODEL_CHECK_KEY = 'class:gemini-model-check';
const cleanName = (m) => String(m ?? '').trim().replace(/^models\//, '');
// 글을 쓰지 않는 모델 (음성, 그림, 실시간, 임베딩, 화면 조작 등)
export const SKIP_MODEL = /(tts|image|imagen|veo|live|audio|embedding|computer|native|robotics|learnlm|aqa|transcribe|translate|decision)/i;
/** 자동 모드에서 한 번에 차례로 시도할 모델 수 */
export const AUTO_TRY = 6;

/** 모델 이름의 버전 숫자 (gemini-4-hydrogen -> 4, gemini-3.1-flash-lite -> 3.1, gemini-flash-latest -> 0) */
export function modelVersion(name) {
  const v = String(name ?? '').match(/^gemini-(\d+(?:\.\d+)?)/);
  return v ? parseFloat(v[1]) : 0;
}

// 종류 순서: lite(무료 하루 한도가 가장 큼) -> flash -> 이름 모를 새 모델 -> pro(무료 키로는 대개 못 씀)
const tierOf = (n) => (/lite/.test(n) ? 0 : /flash/.test(n) ? 1 : /pro/.test(n) ? 3 : 2);
const unstable = (n) => (/(preview|-exp|experimental)/.test(n) ? 1 : 0);

/**
 * 글쓰기에 쓸 수 있는 Gemini 모델을 많이 쓸 수 있는 순서로.
 * 종류가 먼저 (lite -> flash -> 새 이름 -> pro), 같은 종류면 정식판 먼저, 그다음 높은 버전 먼저.
 * 버전이 없는 -latest 별칭은 맨 뒤 (다른 모델이 모두 막혔을 때 이어 쓰는 용도).
 */
export function rankTextModels(names) {
  return [...new Set(names)]
    .filter((n) => /^gemini-/.test(n) && !SKIP_MODEL.test(n))
    .sort((a, b) => ((modelVersion(a) ? 0 : 1) - (modelVersion(b) ? 0 : 1))
      || (tierOf(a) - tierOf(b))
      || (unstable(a) - unstable(b))
      || (modelVersion(b) - modelVersion(a))
      || b.localeCompare(a));
}

/** HTTP 상태와 본문으로 오류 종류: key | model | paid | quota-day | quota-minute | busy | unknown */
export function errorKind(status, bodyText) {
  const body = String(bodyText ?? '');
  if (status === 400 && /api[\s_-]?key/i.test(body)) return 'key';
  if (status === 401 || status === 403) return 'key';
  if (status === 404) return 'model';
  if (status === 429) {
    // 무료 키에 한도가 0인 모델 (결제해야 쓸 수 있음)
    if (/limit:\s*0(?![\d.])/i.test(body)) return 'paid';
    if (/perday|per day|daily/i.test(body)) return 'quota-day';
    return 'quota-minute';
  }
  if (status === 500 || status === 502 || status === 503 || status === 504 || /overloaded|UNAVAILABLE/i.test(body)) return 'busy';
  if (status === 400 && /model|not found|not supported/i.test(body)) return 'model';
  return 'unknown';
}

/** 모델 확인 결과에서 '결제 필요'로 나온 모델 (자동 모드에서 건너뜀) */
export const paidModels = (check) => (Array.isArray(check?.results) ? check.results : []).filter((r) => r.status === 'paid').map((r) => r.model);

/** 확인한 뒤에 새로 나온 글쓰기 모델 (지금 목록 names 가운데 지난 확인 때 없던 것, 쓰는 순서). 확인한 적 없으면 [] */
export function newModelsSince(check, names) {
  if (!check) return [];
  const seen = new Set([...(Array.isArray(check.listed) ? check.listed : []), ...(Array.isArray(check.results) ? check.results.map((r) => r.model) : [])]);
  return rankTextModels(Array.isArray(names) ? names : []).filter((m) => !seen.has(m));
}

/** 확인 결과로 고를 목록 만들기: 지금 쓰는 모델(체크)을 그 순서대로, 나머지는 확인 결과 순서로 (체크 안 함) */
export function modelChoices(results, current) {
  const res = Array.isArray(results) ? results : [];
  const statusOf = new Map(res.map((r) => [r.model, r.status]));
  const cur = [...new Set((Array.isArray(current) ? current : []).map(cleanName).filter(Boolean))];
  return [
    ...cur.map((model) => ({ model, status: statusOf.get(model) || 'unknown', checked: true })),
    ...res.filter((r) => !cur.includes(r.model)).map((r) => ({ model: r.model, status: r.status, checked: false })),
  ];
}

/** 처음 고를 모델: 확인 결과 가운데 쓸 수 있는 것(ok, 한도만 찬 것, 혼잡) 쓰는 순서 */
export const defaultPick = (results) => (Array.isArray(results) ? results : []).filter((r) => ['ok', 'limited', 'busy'].includes(r.status)).map((r) => r.model);

export const PROBE_PROMPT = { system: '아주 짧게 JSON 으로 답함.', user: '{"ok":true} 를 그대로 답함.' };
const PROBE_STATUS = { paid: 'paid', 'quota-day': 'limited', 'quota-minute': 'limited', quota: 'limited', busy: 'busy', timeout: 'busy', parse: 'ok', blocked: 'ok' };

/**
 * 내 키로 쓸 수 있는 모델 확인: 목록을 쓰는 순서(rankTextModels)로 받아 앞에서 max 개에 아주 짧은 시험 요청(PROBE_PROMPT)을 보낸다 (학생 정보 없음).
 * list() -> 모델 이름 목록, call(model) -> 시험 요청 (실패하면 { kind } 가 있는 오류를 던짐)
 * status: ok(쓸 수 있음) | paid(무료 키로는 못 씀) | limited(오늘·지금 한도를 다 씀) | busy(혼잡·시간초과) | error. 없어진 모델(model)은 뺀다.
 * 키가 틀리면 그 오류(kind 'key')를 던진다. 반환 { at, results: [{ model, status }], listed } (쓰는 순서)
 */
export async function probeWith({ list, call, max = 12, concurrency = 4, now = Date.now }) {
  const listed = rankTextModels(await list());
  const names = listed.slice(0, max);
  const out = new Array(names.length);
  let next = 0;
  let keyError = null;
  const worker = async () => {
    while (next < names.length && !keyError) {
      const i = next++;
      const model = names[i];
      try {
        await call(model);
        out[i] = { model, status: 'ok' };
      } catch (err) {
        const kind = err?.kind || 'unknown';
        if (kind === 'key') { keyError = err; return; }
        if (kind === 'aborted') throw err;
        out[i] = kind === 'model' ? null : { model, status: PROBE_STATUS[kind] || 'error' };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, names.length) }, worker));
  if (keyError) throw keyError;
  return { at: now(), results: out.filter(Boolean), listed };
}

const STATUSES = new Set(['ok', 'paid', 'limited', 'busy', 'error']);
const keyTail = (apiKey) => String(apiKey ?? '').slice(-4);
const cleanCheck = (c) => {
  if (!c || typeof c !== 'object' || !Number.isFinite(c.at) || !Array.isArray(c.results)) return null;
  const results = c.results.filter((r) => r && typeof r.model === 'string' && /^[a-z0-9][a-z0-9.\-]{1,60}$/.test(r.model) && STATUSES.has(r.status)).slice(0, 40).map((r) => ({ model: r.model, status: r.status }));
  const listed = (Array.isArray(c.listed) ? c.listed : []).filter((m) => typeof m === 'string' && m.length <= 80).slice(0, 200);
  return { at: c.at, results, listed };
};

/** 모델 확인 결과를 함께 쓰는 자리에 저장 (키 끝 4자리와 함께). 실패하면 false */
export function saveSharedCheck(storage, check, apiKey) {
  const c = cleanCheck(check);
  if (!c || !apiKey) return false;
  try { storage.setItem(MODEL_CHECK_KEY, JSON.stringify({ v: 1, keyTail: keyTail(apiKey), check: c })); return true; } catch { return false; }
}

/** 함께 쓰는 모델 확인 결과 (같은 키로 확인한 것만). 없으면 null */
export function readSharedCheck(storage, apiKey) {
  if (!apiKey) return null;
  try {
    const v = JSON.parse(storage.getItem(MODEL_CHECK_KEY) || 'null');
    if (!v || v.v !== 1 || v.keyTail !== keyTail(apiKey)) return null;
    return cleanCheck(v.check);
  } catch { return null; }
}
