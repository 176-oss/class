import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fakeStorage } from './helpers.mjs';
import { saveSharedCheck, readSharedCheck, paidModels, probeWith, errorKind, MODEL_CHECK_KEY } from '../shared/gemini-models.js';
import { probeModels, callGemini, clearModelListCache } from '../js/ai.js';

test('작성 도우미 쪽 복사본과 글자 하나까지 같다', () => {
  const a = fs.readFileSync(new URL('../shared/gemini-models.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const b = fs.readFileSync(new URL('../../textgenerator-v2/js/core/gemini-models.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(a, b);
});

test('모델 확인 결과 함께 쓰기: 같은 키(끝 4자리)일 때만 읽고, 이상한 값은 버림', () => {
  const s = fakeStorage();
  const check = { at: 1000, results: [{ model: 'gemini-9-flash-lite', status: 'ok' }, { model: 'gemini-9-pro', status: 'paid' }, { model: 'BAD MODEL', status: 'ok' }, { model: 'gemini-x', status: 'weird' }], listed: ['gemini-9-flash-lite', 'gemini-9-pro'] };
  assert.equal(saveSharedCheck(s, check, 'TEST-FAKE-KEY-AAAA'), true);
  const raw = s.getItem(MODEL_CHECK_KEY);
  assert.ok(!raw.includes('TEST-FAKE'), '키 전체는 저장하지 않음');
  const got = readSharedCheck(s, 'OTHER-PREFIX-AAAA');
  assert.deepEqual(got.results, [{ model: 'gemini-9-flash-lite', status: 'ok' }, { model: 'gemini-9-pro', status: 'paid' }]);
  assert.deepEqual(paidModels(got), ['gemini-9-pro']);
  assert.equal(readSharedCheck(s, 'TEST-FAKE-KEY-BBBB'), null, '다른 키');
  s.setItem(MODEL_CHECK_KEY, '{broken');
  assert.equal(readSharedCheck(s, 'TEST-FAKE-KEY-AAAA'), null);
});

test('errorKind: 작성 도우미와 같은 분류 (결제 필요, 하루 한도, 분 한도)', () => {
  assert.equal(errorKind(429, '{"error":{"message":"free_tier_requests, limit: 0, model: gemini-3.1-pro"}}'), 'paid');
  assert.equal(errorKind(429, 'GenerateRequestsPerDayPerProjectPerModel-FreeTier limit: 250'), 'quota-day');
  assert.equal(errorKind(429, 'limit: 10'), 'quota-minute');
  assert.equal(errorKind(403, ''), 'key');
  assert.equal(errorKind(404, ''), 'model');
});

const PAID = '{"error":{"code":429,"message":"free_tier_requests, limit: 0, model: x"}}';
const OK = JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] });
function fakeGoogle(list) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (init.method === 'GET') return new Response(JSON.stringify({ models: list.map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) }), { status: 200 });
    const model = url.match(/models\/([^:]+):/)[1];
    if (/pro/.test(model)) return new Response(PAID, { status: 429 });
    if (/old/.test(model)) return new Response('{}', { status: 404 });
    return new Response(OK, { status: 200 });
  };
  return { fetchImpl, calls };
}

test('점검기 모델 확인: 짧은 시험 요청만, 결제 필요·없어짐을 가림, 자동 고르기는 결제 필요를 건너뜀', async () => {
  clearModelListCache();
  const { fetchImpl, calls } = fakeGoogle(['gemini-9-pro', 'gemini-9-flash-lite', 'gemini-8-flash-old', 'gemini-9-flash']);
  const r = await probeModels({ apiKey: 'TEST-FAKE-KEY-xxxxxxxxxxxxxxxxxxxx', fetchImpl, now: () => 5 });
  assert.deepEqual(r.results, [{ model: 'gemini-9-flash-lite', status: 'ok' }, { model: 'gemini-9-flash', status: 'ok' }, { model: 'gemini-9-pro', status: 'paid' }]);
  for (const c of calls.filter((x) => x.init.method === 'POST')) { assert.ok(c.init.body.length < 400); assert.ok(!c.url.includes('TEST-FAKE')); }
  calls.length = 0;
  await assert.rejects(callGemini({ models: [], apiKey: 'TEST-FAKE-KEY-xxxxxxxxxxxxxxxxxxxx', prompt: { system: 's', user: 'u' }, fetchImpl, auto: true, skip: ['gemini-9-flash-lite', 'gemini-9-flash'] }), (e) => e.kind === 'paid');
  assert.deepEqual(calls.filter((x) => x.init.method === 'POST').map((c) => c.url.match(/models\/([^:]+):/)[1]), ['gemini-8-flash-old', 'gemini-9-pro'], '건너뛴 모델은 보내지 않고, 없어짐·결제 필요면 다음 모델로');
  clearModelListCache();
});

test('probeWith: 키가 틀리면 그 오류를 던짐', async () => {
  await assert.rejects(probeWith({ list: async () => ['gemini-9-flash'], call: async () => { const e = new Error('k'); e.kind = 'key'; throw e; } }), (e) => e.kind === 'key');
});
