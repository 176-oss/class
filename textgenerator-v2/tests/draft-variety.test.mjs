// 같은 재료를 받은 학생끼리 글이 겹치지 않게: 학생마다 관점, 활동 글은 풀어 쓰기, 사실 근거
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt, angleFor, ANGLES } from '../js/core/prompt.js';
import { generateDrafts } from '../js/core/gemini.js';

const base = { area: 'autonomy', memo: '', limit: 1500, count: 1, events: [{ label: '학급 자치 활동(2026.12.29.)', note: '학급 규칙을 정하는 토의에서 모둠 의견을 정리해 발표함' }] };

test('angleFor: 고른 순서대로 관점을 돌려 주고, 이웃끼리 다름', () => {
  assert.equal(angleFor(0), ANGLES[0]);
  assert.equal(angleFor(ANGLES.length), ANGLES[0]);
  for (let i = 0; i < 12; i++) assert.notEqual(angleFor(i), angleFor(i + 1));
  assert.equal(new Set(Array.from({ length: ANGLES.length }, (_, i) => angleFor(i))).size, ANGLES.length);
});

test('buildPrompt: 관점이 있으면 [이 학생의 관점]과 지어내지 말라는 말이 들어감, 없으면 안 들어감', () => {
  const p = buildPrompt({ ...base, angle: '협력과 소통' });
  assert.match(p.user, /\[이 학생의 관점\] 협력과 소통/);
  assert.match(p.user, /관점은 강조점일 뿐임/);
  assert.match(p.user, /지어내지 않/);
  assert.ok(p.user.indexOf('[이 학생의 관점]') < p.user.indexOf('[교사 메모]'));
  assert.doesNotMatch(buildPrompt(base).user, /이 학생의 관점/);
});

test('buildPrompt: 활동 글은 그대로 옮기지 말고 풀어 쓰고, 문장마다 근거가 있어야 함', () => {
  const p = buildPrompt(base);
  assert.match(p.user, /그대로 옮기지 않고 새 표현으로 풀어 씀/);
  assert.match(p.system, /그대로 옮겨 적지 않고/);
  assert.match(p.system, /근거 없는 문장은 쓰지 않음/);
});

test('generateDrafts: record.angle 이 프롬프트까지 감 (가짜 AI)', async () => {
  let seen = '';
  const fetchImpl = async (url, init) => {
    seen = JSON.parse(init.body).contents[0].parts[0].text;
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"drafts":["학급 규칙을 정하는 토의에서 의견을 모아 정리함."]}' }] } }] }));
  };
  await generateDrafts({
    record: { id: 'r1', area: 'autonomy', studentId: '30101', memo: '토의에서 의견을 정리함', events: base.events, angle: '성찰과 달라진 점' },
    studentName: '', roster: [], settings: { models: ['m1'], modelsAuto: false }, apiKey: 'test-key-123456789012345', count: 1, fetchImpl,
  });
  assert.match(seen, /\[이 학생의 관점\] 성찰과 달라진 점/);
});
