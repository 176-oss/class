// 내 키로 쓸 수 있는 모델 확인: 목록을 받아 짧은 시험 요청으로 쓸 수 있는지(무료로 못 씀 포함) 가려 고르게 한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as gem from '../js/core/gemini.js';

const { classifyError, callGemini, clearModelListCache } = gem;

const PAID_BODY = JSON.stringify({ error: { code: 429, message: 'You exceeded your current quota. Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: gemini-3.1-pro', status: 'RESOURCE_EXHAUSTED' } });
const DAY_BODY = JSON.stringify({ error: { code: 429, message: 'Quota exceeded for metric: generate_content_free_tier_requests, limit: 250, model: gemini-2.5-flash. quotaId: GenerateRequestsPerDayPerProjectPerModel-FreeTier', status: 'RESOURCE_EXHAUSTED' } });
const OK_BODY = JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] });
const LIST = ['gemini-3.1-pro', 'gemini-3.1-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash-old', 'gemini-embedding-001', 'gemini-flash-latest'];

function fakeGoogle({ paid = [/pro/], gone = [/old/], day = [] } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (init.method === 'GET') return new Response(JSON.stringify({ models: LIST.map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) }), { status: 200 });
    const model = decodeURIComponent(url.match(/models\/([^:]+):/)[1]);
    if (paid.some((r) => r.test(model))) return new Response(PAID_BODY, { status: 429 });
    if (day.some((r) => r.test(model))) return new Response(DAY_BODY, { status: 429 });
    if (gone.some((r) => r.test(model))) return new Response('{"error":{"code":404}}', { status: 404 });
    return new Response(OK_BODY, { status: 200 });
  };
  return { fetchImpl, calls };
}

test('classifyError: 한도가 0이면 무료로 못 쓰는 모델(paid), 하루 한도는 그대로', () => {
  assert.equal(classifyError(429, PAID_BODY).kind, 'paid');
  assert.equal(classifyError(429, DAY_BODY).kind, 'quota-day');
  assert.equal(classifyError(429, '{"error":{"message":"limit: 10"}}').kind, 'quota-minute');
});

test('probeModels: 최신순으로 시험해 쓸 수 있음·결제 필요·없어짐을 가림 (짧은 글만 보냄)', async () => {
  assert.equal(typeof gem.probeModels, 'function');
  clearModelListCache();
  const { fetchImpl, calls } = fakeGoogle();
  const r = await gem.probeModels({ apiKey: 'test-key-123456789012345', fetchImpl, now: () => 1000 });
  assert.equal(r.at, 1000);
  assert.deepEqual(r.results, [
    { model: 'gemini-3.1-flash-lite', status: 'ok' },
    { model: 'gemini-3.1-pro', status: 'paid' },
    { model: 'gemini-2.5-flash', status: 'ok' },
    { model: 'gemini-2.5-pro', status: 'paid' },
    { model: 'gemini-flash-latest', status: 'ok' },
  ], '없어진 모델(404)은 빼고, 임베딩은 시험하지 않음');
  const posts = calls.filter((c) => c.init.method === 'POST');
  assert.equal(posts.length, 6);
  for (const c of posts) {
    assert.ok(!c.url.includes('test-key'), '키는 주소에 넣지 않음');
    assert.ok(c.init.body.length < 400, c.init.body);
  }
});

test('probeModels: 하루 한도를 다 쓴 모델은 "오늘 한도 다 씀"(쓸 수는 있음), 키가 틀리면 오류', async () => {
  clearModelListCache();
  const { fetchImpl } = fakeGoogle({ paid: [], gone: [], day: [/2\.5-flash/] });
  const r = await gem.probeModels({ apiKey: 'test-key-123456789012345', fetchImpl, max: 3 });
  assert.deepEqual(r.results.map((x) => `${x.model}:${x.status}`), ['gemini-3.1-flash-lite:ok', 'gemini-3.1-pro:ok', 'gemini-2.5-flash:limited']);
  clearModelListCache();
  const bad = async () => new Response('{"error":{"message":"API key not valid. Please pass a valid API key."}}', { status: 400 });
  await assert.rejects(gem.probeModels({ apiKey: 'test-key-123456789012345', fetchImpl: bad }), (e) => e.kind === 'key');
});

test('modelChoices: 지금 쓰는 모델은 그 순서대로 체크, 나머지는 최신순, 처음이면 쓸 수 있는 것만 체크', () => {
  assert.equal(typeof gem.modelChoices, 'function');
  const results = [
    { model: 'gemini-3.1-flash-lite', status: 'ok' }, { model: 'gemini-3.1-pro', status: 'paid' },
    { model: 'gemini-2.5-flash', status: 'ok' }, { model: 'gemini-2.5-pro', status: 'paid' },
  ];
  assert.deepEqual(gem.modelChoices(results, ['gemini-2.5-flash', 'gemini-old-1']).map((r) => `${r.model}:${r.status}:${r.checked ? 1 : 0}`), [
    'gemini-2.5-flash:ok:1', 'gemini-old-1:unknown:1', 'gemini-3.1-flash-lite:ok:0', 'gemini-3.1-pro:paid:0', 'gemini-2.5-pro:paid:0',
  ]);
  assert.deepEqual(gem.defaultPick(results), ['gemini-3.1-flash-lite', 'gemini-2.5-flash']);
});

test('callGemini 자동 모드: 결제 필요로 확인된 모델은 건너뜀, 무료로 못 쓰는 모델을 만나면 다음 모델로', async () => {
  clearModelListCache();
  const { fetchImpl, calls } = fakeGoogle({ paid: [/2\.5-pro/] });
  const r = await callGemini({ apiKey: 'test-key-123456789012345', prompt: { system: '', user: 'x' }, fetchImpl, latest: true, skip: ['gemini-3.1-flash-lite', 'gemini-3.1-pro', 'gemini-2.5-flash'] });
  assert.equal(r.model, 'gemini-flash-latest', '건너뛴 모델과 결제 필요 모델 다음');
  const tried = calls.filter((c) => c.init.method === 'POST').map((c) => decodeURIComponent(c.url.match(/models\/([^:]+):/)[1]));
  assert.deepEqual(tried, ['gemini-2.5-pro', 'gemini-2.0-flash-old', 'gemini-flash-latest']);
});
