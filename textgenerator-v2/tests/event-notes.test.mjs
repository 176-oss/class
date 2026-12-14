// 행사마다 '이 행사에서 한 활동'(공통)을 따로 적어 AI에 행사 옆으로 보낸다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt, MEMO_OPEN } from '../js/core/prompt.js';
import { fakeGenerate } from '../js/core/fake-ai.js';
import { generateDrafts } from '../js/core/gemini.js';
import { eventsForPrompt } from '../js/core/grid.js';

const EV = [
  { id: 'a', name: '학생자치회 임원 선거', date: '2026.03.15.' },
  { id: 'b', name: '체육대회', date: '2026.05.14.' },
];

test('eventsForPrompt: 활동을 적은 행사는 { label, note }, 안 적은 행사는 표기만', () => {
  assert.equal(typeof eventsForPrompt, 'function');
  assert.deepEqual(eventsForPrompt(EV, { b: '  반 계주 선수로  뛰고 응원을 이끎. ' }), [
    '학생자치회 임원 선거(2026.03.15.)',
    { label: '체육대회(2026.05.14.)', note: '반 계주 선수로 뛰고 응원을 이끎.' },
  ]);
  assert.deepEqual(eventsForPrompt(EV, new Map([['a', '공약 발표']])), [
    { label: '학생자치회 임원 선거(2026.03.15.)', note: '공약 발표' },
    '체육대회(2026.05.14.)',
  ]);
});

test('buildPrompt: 행사 옆에 그 행사에서 한 활동을 붙이고, 분량 계산에도 넣음', () => {
  const events = ['학생자치회 임원 선거(2026.03.15.)', { label: '체육대회(2026.05.14.)', note: '반 계주 선수로 뛰고 응원을 이끎.' }];
  const p = buildPrompt({ area: 'autonomy', events, memo: '', length: 'standard', limit: 1500, count: 1 });
  assert.ok(p.user.includes('[행사]\n학생자치회 임원 선거(2026.03.15.)\n체육대회(2026.05.14.) — 이 행사에서 한 활동: 반 계주 선수로 뛰고 응원을 이끎.'), p.user);
  assert.match(p.user, /행사 옆 '이 행사에서 한 활동'/);
  assert.match(p.user, /행사 표기 그대로 시작함 \(예: 학생자치회 임원 선거\(2026\.03\.15\.\)에서/);
  assert.ok(p.user.indexOf('[행사]') < p.user.indexOf(MEMO_OPEN));
  assert.match(p.system, /'이 행사에서 한 활동'도 교사가 준 관찰 메모와 같은 근거/);
  // 활동만 적어도 '쓸 거리 없음'으로 짧게 줄이지 않는다
  const short = buildPrompt({ area: 'autonomy', events: ['체육대회(2026.05.14.)'], memo: '', traits: ['협력'], length: 'standard', limit: 1500, count: 1 });
  const withNote = buildPrompt({ area: 'autonomy', events: [{ label: '체육대회(2026.05.14.)', note: '반 계주 선수로 뛰고, 응원 도구를 친구들과 함께 만들며 마지막까지 반 분위기를 밝게 이끎.' }], memo: '', traits: ['협력'], length: 'standard', limit: 1500, count: 1 });
  assert.match(short.user, /쓸 거리가 적으니/);
  assert.doesNotMatch(withNote.user, /쓸 거리가 적으니/);
  // 표기만 있는 예전 꼴(문자열 배열)은 그대로
  const old = buildPrompt({ area: 'career', events: ['진로의 날(2026.06.03.)'], memo: '직업 탐색 발표.', length: 'standard', limit: 1500, count: 1 });
  assert.ok(old.user.includes('[행사]\n진로의 날(2026.06.03.)\n'));
  assert.doesNotMatch(old.user, /이 행사에서 한 활동/);
  assert.doesNotMatch(old.system, /이 행사에서 한 활동/);
});

test('가짜 AI: 활동이 붙은 행사도 표기로 글을 시작', async () => {
  const p = buildPrompt({ area: 'autonomy', events: [{ label: '체육대회(2026.05.14.)', note: '계주 선수' }], memo: '친구를 도움.', length: 'standard', limit: 1500, count: 1 });
  const d = JSON.parse((await fakeGenerate(p, { delayMs: 0 })).text).drafts[0];
  assert.ok(d.startsWith('체육대회(2026.05.14.)에서 '), d);
  assert.ok(!d.includes('이 행사에서 한 활동'), d);
  // 메모 없이 행사 활동만 적어도 글을 만든다
  const only = buildPrompt({ area: 'autonomy', events: [{ label: '체육대회(2026.05.14.)', note: '반 계주 선수로 뛰고 응원을 이끎.' }], memo: '', length: 'standard', limit: 1500, count: 1 });
  const d2 = JSON.parse((await fakeGenerate(only, { delayMs: 0 })).text).drafts[0];
  assert.ok(d2.startsWith('체육대회(2026.05.14.)에서 '), d2);
});

test('generateDrafts: 행사별 활동의 이름·학번도 가림', async () => {
  let sent = '';
  const fetchImpl = async (url, init) => { sent = init.body; return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"drafts":["체육대회(2026.05.14.)에서 뜀."]}' }] } }] }), { status: 200 }); };
  await generateDrafts({
    record: { id: '30501|autonomy', studentId: '30501', area: 'autonomy', memo: '', events: [{ label: '체육대회(2026.05.14.)', note: '박하늘(30501)과 함께 계주 선수로 뜀.' }] },
    studentName: '박하늘', roster: [{ studentId: '30501', name: '박하늘' }], settings: { models: ['m'], modelsAuto: false }, apiKey: 'k', count: 1, fetchImpl,
  });
  assert.ok(sent.includes('계주 선수로 뜀'), sent);
  assert.ok(!sent.includes('박하늘') && !sent.includes('30501'));
  assert.ok(sent.includes('체육대회(2026.05.14.)'));
});
