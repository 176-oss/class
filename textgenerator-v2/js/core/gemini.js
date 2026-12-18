// Gemini 호출, 모델 자동 전환, 오류 분류. 순수 모듈 (fetch 는 주입 가능).
// API 키는 URL 이 아니라 x-goog-api-key 헤더로 보낸다.

import { AiError } from './ai-error.js';
import { scrubMemo, buildPrompt, buildRefinePrompt, parseResponse, tidyDraft, MAX_DRAFTS } from './prompt.js';
import { maskExample, buildStyleSummaryPrompt, parseStyleRules } from './style.js';
import { fakeGenerate } from './fake-ai.js';
import { buildCheckPrompt, parseCheckResponse, toCheckIssues, fakeCheck } from './ai-check.js';
import { DEFAULT_MODELS, DEFAULT_LIMITS } from './model.js';

export { AiError, AI_USER_MESSAGES } from './ai-error.js';

export const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
// 부하 시험(2026-12)에서 한 명씩 보낼 때 가장 느린 답이 43초였다. 넉넉히 60초 기다리고, 넘으면 다음 모델로
export const DEFAULT_TIMEOUT_MS = 60000;

const SWITCH_KINDS = new Set(['quota-minute', 'quota-day', 'paid', 'busy', 'model', 'timeout']);
const BLOCK_REASONS = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION', 'OTHER']);

function cleanModelName(model) {
  return String(model ?? '').trim().replace(/^models\//, '');
}

/** 요청 만들기. 키는 headers['x-goog-api-key'], URL 에는 없음 */
export function buildRequest({ model, apiKey, prompt, temperature = 0.7 }) {
  const url = `${API_BASE}/${encodeURIComponent(cleanModelName(model))}:generateContent`;
  const body = {
    systemInstruction: { parts: [{ text: String(prompt?.system ?? '') }] },
    contents: [{ role: 'user', parts: [{ text: String(prompt?.user ?? '') }] }],
    generationConfig: { responseMimeType: 'application/json', temperature },
  };
  const init = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': String(apiKey ?? '') },
    body: JSON.stringify(body),
  };
  return { url, init };
}

/** HTTP 상태와 본문으로 오류 분류 */
export function classifyError(status, bodyText) {
  const body = String(bodyText ?? '');
  const short = body.slice(0, 300);
  const msg = `Gemini HTTP ${status}: ${short}`;
  const extra = { status };
  if (status === 400 && /api[\s_-]?key/i.test(body)) return new AiError('key', msg, extra);
  if (status === 401 || status === 403) return new AiError('key', msg, extra);
  if (status === 404) return new AiError('model', msg, extra);
  if (status === 429) {
    // 무료 키에 한도가 0인 모델 (결제해야 쓸 수 있음)
    if (/limit:\s*0(?![\d.])/i.test(body)) return new AiError('paid', msg, extra);
    if (/perday|per day|daily/i.test(body)) return new AiError('quota-day', msg, extra);
    return new AiError('quota-minute', msg, extra);
  }
  if (status === 500 || status === 502 || status === 503 || status === 504 || /overloaded|UNAVAILABLE/i.test(body)) {
    return new AiError('busy', msg, extra);
  }
  if (status === 400 && /model|not found|not supported/i.test(body)) return new AiError('model', msg, extra);
  return new AiError('unknown', msg, extra);
}

/** 성공 응답 JSON 에서 글 꺼내기 */
export function readGeminiText(data) {
  if (!data || typeof data !== 'object') throw new AiError('parse', '응답이 JSON 객체가 아님');
  const block = data.promptFeedback?.blockReason;
  if (block) throw new AiError('blocked', `promptFeedback.blockReason=${block}`);
  const cand = Array.isArray(data.candidates) ? data.candidates[0] : null;
  if (!cand) throw new AiError('parse', 'candidates 가 비어 있음');
  const parts = Array.isArray(cand.content?.parts) ? cand.content.parts : [];
  const text = parts
    .filter((p) => p && typeof p.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('');
  if (BLOCK_REASONS.has(cand.finishReason) && (cand.finishReason === 'SAFETY' || !text.trim())) {
    throw new AiError('blocked', `finishReason=${cand.finishReason}`);
  }
  if (!text.trim()) throw new AiError('parse', '응답 글이 비어 있음');
  return text;
}

async function callOnce({ model, apiKey, prompt, fetchImpl, timeoutMs, signal }) {
  const { url, init } = buildRequest({ model, apiKey, prompt });
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      throw new AiError('aborted', '시작 전에 멈춤', { model });
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    let res;
    let bodyText;
    try {
      res = await fetchImpl(url, { ...init, signal: controller.signal });
      bodyText = await res.text();
    } catch (err) {
      if (timedOut) throw new AiError('timeout', `${timeoutMs}ms 안에 답이 없음`, { model });
      if (signal?.aborted) throw new AiError('aborted', '사용자가 멈춤', { model });
      throw new AiError('network', `네트워크 오류: ${err?.message || err}`, { model });
    }
    if (!res.ok) {
      const e = classifyError(res.status, bodyText);
      e.model = model;
      throw e;
    }
    let data;
    try {
      data = JSON.parse(bodyText);
    } catch {
      throw new AiError('parse', '응답 본문이 JSON 이 아님', { model });
    }
    return readGeminiText(data);
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

// ---------- 모델 자동 연동 ----------
// 구글이 옛 모델을 내리면 404 가 난다. 그때 내 키로 쓸 수 있는 모델 목록(ListModels)을 받아
// 설정 목록에서 없어진 모델을 빼고 새 모델로 채운다. 목록은 키마다 10분 동안 기억한다.

const LIST_TTL_MS = 10 * 60 * 1000;
const AUTO_MODEL_COUNT = 3;
// 글을 쓰지 않는 모델 (음성, 그림, 실시간, 임베딩, 화면 조작 등)
const SKIP_MODEL = /(tts|image|imagen|veo|live|audio|embedding|computer|native|robotics|learnlm|aqa|transcribe|translate|decision)/i;
/** 자동 모드에서 한 번에 차례로 시도할 모델 수 */
export const AUTO_TRY = 6;
let listCache = { key: '', at: 0, names: null };
let modelsListener = null;

/** 모델 목록이 자동으로 바뀌면 부를 함수 (앱이 설정에 저장) */
export function onModelsRepaired(fn) { modelsListener = typeof fn === 'function' ? fn : null; }

/** 시험용: 기억한 목록 비우기 */
export function clearModelListCache() { listCache = { key: '', at: 0, names: null }; listInflight = null; }

/** 내 키로 generateContent 를 쓸 수 있는 모델 이름 목록 (models/ 뺀 이름) */
export async function listModels({ apiKey, fetchImpl = globalThis.fetch, timeoutMs = 15000, signal } = {}) {
  if (!apiKey || !String(apiKey).trim()) throw new AiError('key', 'API 키가 없음');
  const names = [];
  let pageToken = '';
  for (let page = 0; page < 5; page++) {
    const url = `${API_BASE}?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onAbort = () => controller.abort();
    signal?.addEventListener?.('abort', onAbort, { once: true });
    let res;
    let bodyText;
    try {
      res = await fetchImpl(url, { method: 'GET', headers: { 'x-goog-api-key': String(apiKey) }, signal: controller.signal });
      bodyText = await res.text();
    } catch (err) {
      throw new AiError('network', `모델 목록을 받지 못함: ${err?.message || err}`);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
    }
    if (!res.ok) throw classifyError(res.status, bodyText);
    let data;
    try { data = JSON.parse(bodyText); } catch { throw new AiError('parse', '모델 목록이 JSON 이 아님'); }
    for (const m of Array.isArray(data?.models) ? data.models : []) {
      const methods = Array.isArray(m?.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
      if (methods.includes('generateContent') && m?.name) names.push(cleanModelName(m.name));
    }
    pageToken = data?.nextPageToken || '';
    if (!pageToken) break;
  }
  return names;
}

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

/** 자동 목록 (많이 쓸 수 있는 순서): 내 키로 쓸 수 있는 모델을 받아 앞에서 AUTO_TRY 개 */
export async function latestModels({ apiKey, fetchImpl = globalThis.fetch, signal, skip = [] } = {}) {
  const no = new Set((Array.isArray(skip) ? skip : []).map(cleanModelName));
  return rankTextModels(await availableModels({ apiKey, fetchImpl, signal })).filter((m) => !no.has(m)).slice(0, AUTO_TRY);
}

/** 모델 확인 결과에서 '결제 필요'로 나온 모델 (자동 모드에서 건너뜀) */
export const paidModels = (check) => (Array.isArray(check?.results) ? check.results : []).filter((r) => r.status === 'paid').map((r) => r.model);

const PROBE_PROMPT = { system: '아주 짧게 JSON 으로 답함.', user: '{"ok":true} 를 그대로 답함.' };
const PROBE_STATUS = { paid: 'paid', 'quota-day': 'limited', 'quota-minute': 'limited', busy: 'busy', timeout: 'busy', parse: 'ok', blocked: 'ok' };

/**
 * 내 키로 쓸 수 있는 모델 확인: 목록을 쓰는 순서(rankTextModels)로 받아 앞에서 max 개에 아주 짧은 시험 요청을 보낸다 (학생 정보 없음).
 * status: ok(쓸 수 있음) | paid(무료 키로는 못 씀) | limited(오늘·지금 한도를 다 씀) | busy(혼잡·시간초과) | error. 없어진 모델(404)은 뺀다.
 * 키가 틀리면 AiError('key') 를 던진다. 반환 { at, results: [{ model, status }] } (쓰는 순서)
 */
export async function probeModels({ apiKey, fetchImpl = globalThis.fetch, max = 12, concurrency = 4, timeoutMs = 20000, signal, now = Date.now } = {}) {
  const listed = rankTextModels(await listModels({ apiKey, fetchImpl, signal }));
  const names = listed.slice(0, max);
  const out = new Array(names.length);
  let next = 0;
  let keyError = null;
  const worker = async () => {
    while (next < names.length && !keyError) {
      const i = next++;
      const model = names[i];
      try {
        await callOnce({ model, apiKey, prompt: PROBE_PROMPT, fetchImpl, timeoutMs, signal });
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

/** 확인한 뒤에 새로 나온 글쓰기 모델 (지금 목록 names 가운데 지난 확인 때 없던 것, 쓰는 순서). 확인한 적 없으면 [] */
export function newModelsSince(check, names) {
  if (!check) return [];
  const seen = new Set([...(Array.isArray(check.listed) ? check.listed : []), ...(Array.isArray(check.results) ? check.results.map((r) => r.model) : [])]);
  return rankTextModels(Array.isArray(names) ? names : []).filter((m) => !seen.has(m));
}

/** 내 키로 쓸 수 있는 모델 이름 (한동안 기억해 두고 다시 쓴다. 시험 요청 없음) */
export const knownModels = ({ apiKey, fetchImpl = globalThis.fetch, signal } = {}) => availableModels({ apiKey, fetchImpl, signal });

/** 확인 결과로 고를 목록 만들기: 지금 쓰는 모델(체크)을 그 순서대로, 나머지는 확인 결과 순서로 (체크 안 함) */
export function modelChoices(results, current) {
  const res = Array.isArray(results) ? results : [];
  const statusOf = new Map(res.map((r) => [r.model, r.status]));
  const cur = [...new Set((Array.isArray(current) ? current : []).map(cleanModelName).filter(Boolean))];
  return [
    ...cur.map((model) => ({ model, status: statusOf.get(model) || 'unknown', checked: true })),
    ...res.filter((r) => !cur.includes(r.model)).map((r) => ({ model: r.model, status: r.status, checked: false })),
  ];
}

/** 처음 고를 모델: 확인 결과 가운데 쓸 수 있는 것(ok, 한도만 찬 것, 혼잡) 쓰는 순서 */
export const defaultPick = (results) => (Array.isArray(results) ? results : []).filter((r) => ['ok', 'limited', 'busy'].includes(r.status)).map((r) => r.model);

/** 지금 목록에서 없어진 모델을 빼고, 쓸 수 있는 모델로 채운 새 목록 */
export function repairModels(current, available) {
  const have = new Set(available);
  const keep = (Array.isArray(current) ? current : []).map(cleanModelName).filter((m) => m && have.has(m));
  const extras = rankTextModels(available).filter((m) => !keep.includes(m));
  return [...keep, ...extras].slice(0, Math.max(AUTO_MODEL_COUNT, keep.length));
}

let listInflight = null; // { key, promise } 여러 학생을 동시에 보낼 때 목록 요청은 한 번만

async function availableModels({ apiKey, fetchImpl, signal }) {
  const key = String(apiKey);
  if (listCache.names && listCache.key === key && Date.now() - listCache.at < LIST_TTL_MS) return listCache.names;
  if (listInflight && listInflight.key === key) return listInflight.promise;
  const promise = listModels({ apiKey, fetchImpl, signal }).then((names) => {
    listCache = { key, at: Date.now(), names };
    return names;
  }).finally(() => { if (listInflight?.promise === promise) listInflight = null; });
  listInflight = { key, promise };
  return promise;
}

/** 다 실패했을 때 보여 줄 오류: 마지막이 '모델 없음'이면 그 앞의 다른 오류(한도·혼잡)가 더 쓸모 있음 */
function bestError(errors) {
  const last = errors[errors.length - 1];
  if (!last || last.kind !== 'model') return last;
  for (let i = errors.length - 1; i >= 0; i--) if (errors[i].kind !== 'model') return errors[i];
  return last;
}

async function tryModels(list, { apiKey, prompt, fetchImpl, timeoutMs, signal }, errors) {
  for (const model of list) {
    try {
      const text = await callOnce({ model, apiKey, prompt, fetchImpl, timeoutMs, signal });
      return { text, model };
    } catch (err) {
      const e = err instanceof AiError ? err : new AiError('unknown', String(err?.message || err));
      if (!e.model) e.model = model;
      errors.push(e);
      if (!SWITCH_KINDS.has(e.kind)) throw e;
    }
  }
  return null;
}

/**
 * 모델 목록 순서대로 시도. quota-minute/quota-day/busy/model/timeout 오류면 다음 모델.
 * latest=true 면 설정 목록 대신 내 키로 쓸 수 있는 모델을 많이 쓸 수 있는 순서로(latestModels) 쓴다.
 * 없어진 모델(404)이 있으면 쓸 수 있는 모델 목록을 받아 목록을 고치고(onModels, onModelsRepaired),
 * 아직 안 해 본 새 모델로 한 번 더 시도한다. autoModels=false 면 하지 않는다.
 * 다 실패하면 가장 쓸모 있는 AiError 를 던짐.
 * @returns {Promise<{ text: string, model: string, models?: string[] }>}
 */
export async function callGemini({ models, apiKey, prompt, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS, signal, autoModels = true, onModels, latest = false, skip = [] } = {}) {
  if (!apiKey || !String(apiKey).trim()) throw new AiError('key', 'API 키가 없음');
  let list = (Array.isArray(models) && models.length ? models : DEFAULT_MODELS).map(cleanModelName).filter(Boolean);
  if (typeof fetchImpl !== 'function') throw new AiError('network', 'fetch 를 쓸 수 없음');
  // 자동: 설정 목록 대신 내 키로 쓸 수 있는 모델을 lite 부터. 목록을 못 받으면 설정 목록으로
  if (latest) {
    let auto = [];
    try { auto = await latestModels({ apiKey, fetchImpl, signal, skip }); } catch { /* 설정 목록으로 */ }
    if (auto.length) { list = auto; autoModels = false; }
  }
  const opts = { apiKey, prompt, fetchImpl, timeoutMs, signal };
  const errors = [];
  let result = await tryModels(list, opts, errors);
  const missing = errors.some((e) => e.kind === 'model');
  if (autoModels && missing && !signal?.aborted) {
    let fixed = null;
    try {
      fixed = repairModels(list, await availableModels({ apiKey, fetchImpl, signal }));
    } catch { /* 목록을 못 받으면 원래 오류를 보여 줌 */ }
    if (fixed && fixed.length && fixed.join() !== list.join()) {
      try { onModels?.(fixed); } catch { /* 넘어감 */ }
      try { modelsListener?.(fixed); } catch { /* 넘어감 */ }
      if (!result) {
        const fresh = fixed.filter((m) => !list.includes(m));
        result = await tryModels(fresh, opts, errors);
      }
      if (result) result.models = fixed;
    }
  }
  if (result) return result;
  throw bestError(errors) || new AiError('model', '시도할 모델이 없음');
}

function containsIdentity(text, studentId, studentName) {
  const s = String(text);
  if (studentId && s.includes(String(studentId))) return true;
  const name = String(studentName ?? '').replace(/\s+/g, '');
  if (name.length >= 2 && s.includes(name)) return true;
  return false;
}

/**
 * 초안 만들기: scrubMemo, buildPrompt, (fake ? fakeGenerate : callGemini), parseResponse, tidyDraft.
 * studentName 은 scrubMemo 확인용으로만 쓰고 요청에 넣지 않는다.
 * @returns {Promise<{ drafts: string[], insufficient: boolean, model: string, thin: boolean, rich: boolean }>}
 */
export async function generateDrafts({
  record,
  studentName = '',
  roster = [],
  settings = {},
  apiKey,
  count = MAX_DRAFTS,
  fetchImpl,
  fake,
  achievement,
  signal,
  timeoutMs,
  fakeDelayMs,
  style = null,
} = {}) {
  if (!record) throw new AiError('unknown', 'record 가 없음');
  const people = peopleOf(roster, record, studentName);

  const area = record.area;
  const limit = settings?.limits?.[area] ?? DEFAULT_LIMITS.high[area];
  const memo = scrubMemo(record.memo, people);
  const ach = scrubMemo(record.achievement || achievement || '', people);
  const n = Math.max(1, Math.min(MAX_DRAFTS, Number(count) || 1));
  const prompt = buildPrompt({
    area,
    subject: record.subject,
    achievement: ach,
    achievementReached: !!record.achievementReached,
    events: (record.events || []).map((e) => (e && typeof e === 'object' ? { label: scrubMemo(e.label, people), note: scrubMemo(e.note, people) } : scrubMemo(e, people))),
    request: scrubMemo(record.request || '', people),
    memo,
    traits: record.traits,
    length: record.length,
    targetBytes: record.targetBytes,
    limit,
    count: n,
    style: maskStyle(style, people),
    angle: record.angle || '',
    refs: (Array.isArray(record.refs) ? record.refs : []).map((r) => ({ name: scrubMemo(r?.name || '', people), text: scrubMemo(r?.text || '', people) })),
    refOwn: scrubMemo(record.refOwn || '', people),
    refOthers: scrubMemo(record.refOthers || '', people),
    rich: settings?.writeMode === 'rich',
  });

  // 마지막 확인: 이 학생의 학번과 전체 이름이 요청에 없어야 함
  if (containsIdentity(`${prompt.system}\n${prompt.user}`, record.studentId, studentName)) {
    throw new AiError('privacy', '요청에 학번이나 이름이 남아 있어 보내지 않음');
  }

  const result = await send(prompt, { settings, apiKey, fake, fetchImpl, timeoutMs, signal, fakeDelayMs });
  const parsed = parseResponse(result.text);
  const drafts = parsed.drafts.map(tidyDraft).filter(Boolean).slice(0, n);
  // thin: 재료가 적어 짧게 쓴 초안 (교사가 사실을 꼭 확인)
  // rich: 풍성하게 쓴 초안 (메모에 없는 흔한 학습 장면이 들어 있을 수 있어 교사가 사실을 꼭 확인)
  return { drafts, insufficient: parsed.insufficient && !((prompt.thin || prompt.rich) && drafts.length), model: result.model, thin: !!prompt.thin, rich: !!prompt.rich };
}

function peopleOf(roster, record, studentName) {
  const people = Array.isArray(roster) ? [...roster] : [];
  if (studentName) people.push({ studentId: record?.studentId, name: studentName });
  return people;
}

/** 스타일 규칙·예시를 보내기 직전에 한 번 더 가림 (명단 이름, 학번, 반 번호) */
function maskStyle(style, people) {
  if (!style) return null;
  const names = people.map((p) => p?.name).filter(Boolean);
  const mask = (t) => maskExample(t, names).text;
  return { ...style, rules: (style.rules || []).map(mask), examples: (style.examples || []).map(mask) };
}

/** 가짜 AI 또는 Gemini 로 보냄 */
function send(prompt, { settings, apiKey, fake, fetchImpl, timeoutMs, signal, fakeDelayMs }) {
  const useFake = fake ?? Boolean(settings?.devFakeAI);
  return useFake
    ? fakeGenerate(prompt, { delayMs: fakeDelayMs ?? 300, signal })
    : callGemini({
      models: settings?.models,
      latest: settings?.modelsAuto !== false,
      skip: paidModels(settings?.modelCheck),
      apiKey,
      prompt,
      fetchImpl: fetchImpl ?? globalThis.fetch,
      timeoutMs: timeoutMs ?? DEFAULT_TIMEOUT_MS,
      signal,
    });
}

/**
 * 다듬기: 지금 후보 글, 요청, 메모, 스타일 규칙을 보내 새 글 하나를 받는다. 이름·학번은 보내지 않는다.
 * @returns {Promise<{ text: string, model: string }>}
 */
export async function refineDraft({
  record, text, request, studentName = '', roster = [], settings = {}, apiKey, style = null,
  fake, signal, fetchImpl, timeoutMs, fakeDelayMs, rich = false,
} = {}) {
  if (!record) throw new AiError('unknown', 'record 가 없음');
  const people = peopleOf(roster, record, studentName);
  const area = record.area;
  const prompt = buildRefinePrompt({
    area,
    subject: record.subject,
    text: scrubMemo(text, people),
    request: scrubMemo(request, people),
    memo: scrubMemo(record.memo, people),
    style: maskStyle(style, people),
    limit: settings?.limits?.[area] ?? DEFAULT_LIMITS.high[area],
    rich: !!rich, // 일괄 작성의 다시 쓰기에서 '풍성하게 쓰기'를 골랐을 때만
    length: record.length,
    targetBytes: record.targetBytes,
  });
  if (containsIdentity(`${prompt.system}\n${prompt.user}`, record.studentId, studentName)) {
    throw new AiError('privacy', '요청에 학번이나 이름이 남아 있어 보내지 않음');
  }
  const result = await send(prompt, { settings, apiKey, fake, fetchImpl, timeoutMs, signal, fakeDelayMs });
  const parsed = parseResponse(result.text);
  const out = parsed.drafts.map(tidyDraft).find(Boolean);
  if (!out) throw new AiError('parse', '다듬은 글이 비어 있음');
  return { text: out, model: result.model, rich: !!prompt.rich };
}

/**
 * 스타일 정리: 가린 예시를 보내 문체 규칙 목록을 받는다.
 * @returns {Promise<{ rules: string[], model: string }>}
 */
export async function summarizeStyle({
  examples = [], roster = [], settings = {}, apiKey, fake, signal, fetchImpl, timeoutMs, fakeDelayMs,
} = {}) {
  const people = peopleOf(roster);
  const names = people.map((p) => p?.name).filter(Boolean);
  const prompt = buildStyleSummaryPrompt((examples || []).map((e) => maskExample(e, names).text));
  const all = `${prompt.system}\n${prompt.user}`;
  if (people.some((p) => containsIdentity(all, p.studentId, p.name))) {
    throw new AiError('privacy', '요청에 학번이나 이름이 남아 있어 보내지 않음');
  }
  const result = await send(prompt, { settings, apiKey, fake, fetchImpl, timeoutMs, signal, fakeDelayMs });
  return { rules: parseStyleRules(result.text), model: result.model };
}

/**
 * 작성 표 AI 점검: 최종본(text)의 이름·학번·반 번호를 가리고 보낸 뒤 지적 목록으로.
 * @returns {Promise<Array<{ kind: 'ai', message, original, fix? }>>}
 */
export async function aiCheck({ record, text, studentName = '', roster = [], settings = {}, apiKey, fake, fetchImpl, signal, timeoutMs, eventLabels = [] } = {}) {
  const people = peopleOf(roster, record, studentName);
  const sent = scrubMemo(text, people);
  const prompt = buildCheckPrompt({ text: sent, area: record?.area, subject: record?.subject, school: settings?.schoolLevel });
  if (containsIdentity(`${prompt.system}\n${prompt.user}`, record?.studentId, studentName)) {
    throw new AiError('privacy', '요청에 학번이나 이름이 남아 있어 보내지 않음');
  }
  const useFake = fake ?? Boolean(settings?.devFakeAI);
  const raw = useFake ? fakeCheck(sent) : (await callGemini({ models: settings?.models, latest: settings?.modelsAuto !== false, skip: paidModels(settings?.modelCheck), apiKey, prompt, fetchImpl: fetchImpl ?? globalThis.fetch, timeoutMs: timeoutMs ?? DEFAULT_TIMEOUT_MS, signal })).text;
  return toCheckIssues(parseCheckResponse(raw, sent), text, { labels: eventLabels });
}
