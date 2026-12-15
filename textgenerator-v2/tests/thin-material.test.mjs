// 재료가 적어도 초안 쓰기 (행사 이름만, 짧은 메모, 드러낼 모습)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt, INSUFFICIENT_TEXT, parseResponse } from '../js/core/prompt.js';
import { fakeGenerate } from '../js/core/fake-ai.js';
import { generateDrafts } from '../js/core/gemini.js';

const EV = ['체육대회(2026.05.14.)', '과학의 날(2026.04.21.)'];

test('행사 이름만 있어도 내용 부족으로 멈추지 않고, 참여한 사실까지만 짧게 쓰라고 함', () => {
  const p = buildPrompt({ area: 'autonomy', memo: '', events: EV, targetBytes: 1050, limit: 1500, count: 1 });
  assert.equal(p.thin, true);
  assert.ok(!p.system.includes(INSUFFICIENT_TEXT), '부족 문장 안내가 없음');
  assert.match(p.system, /반드시 초안을 씀/);
  assert.match(p.user, /\[재료가 적음\]/);
  assert.match(p.user, /참여한 사실과, 행사 이름에서 분명히 알 수 있는 취지까지만/);
  assert.match(p.system, /맡은 역할, 구체적인 행동/);
  const chars = Number(p.user.match(/약 (\d+)자/)[1]);
  assert.ok(chars <= Math.floor(Math.floor(1500 / 2.6) * 0.4), `분량을 줄임: ${chars}`);
});

test('짧은 메모(5자 이상)만 있어도 쓰고, 할 일 메모뿐이면 그때만 부족', () => {
  const p = buildPrompt({ area: 'autonomy', memo: '계주 선수로 뜀', limit: 1500, count: 1 });
  assert.equal(p.thin, true);
  assert.match(p.system, /반드시 초안을 씀/);
  assert.match(p.system, /나중에 채움/);
  assert.ok(p.system.includes(INSUFFICIENT_TEXT), '행사·특징이 없으면 할 일 메모뿐일 때만 부족');
  // 행사가 있으면 부족 문장 자체를 안내하지 않음
  assert.ok(!buildPrompt({ area: 'autonomy', memo: '계주 선수로 뜀', events: EV, limit: 1500, count: 1 }).system.includes(INSUFFICIENT_TEXT));
  // 재료가 충분하면 thin 아님
  assert.equal(buildPrompt({ area: 'autonomy', memo: '학급 회의에서 의견을 정리하고 친구들의 생각을 끝까지 들음. 체육대회 응원 도구를 만듦.', limit: 1500, count: 1 }).thin, false);
});

test('가짜 AI: 행사 이름만 있으면 참여 문장으로 씀', async () => {
  const p = buildPrompt({ area: 'autonomy', memo: '', events: EV, limit: 1500, count: 2 });
  const r = parseResponse((await fakeGenerate(p, { delayMs: 0 })).text);
  assert.equal(r.insufficient, false);
  assert.equal(r.drafts.length, 2);
  assert.ok(r.drafts[0].startsWith('체육대회(2026.05.14.)에 참여함.'), r.drafts[0]);
});

test('generateDrafts: 재료가 적으면 thin 표시를 돌려줌', async () => {
  const record = { id: 'r1', studentId: '30501', area: 'autonomy', memo: '', events: EV, traits: [] };
  const out = await generateDrafts({ record, studentName: '김가온', roster: [], settings: {}, count: 1, fake: true, fakeDelayMs: 0 });
  assert.equal(out.thin, true);
  assert.equal(out.insufficient, false);
  assert.ok(out.drafts[0].includes('참여함'), out.drafts[0]);
});
