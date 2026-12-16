// 지금 글을 토대로 다시 쓰기: 다듬기 프롬프트가 행사 표기를 지키게 하고, 가짜 AI로 한 바퀴 (가짜 글만 씀)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRefinePrompt, extractRefine } from '../js/core/prompt.js';
import { refineDraft } from '../js/core/gemini.js';

test('다시 쓰기 프롬프트: 지금 글과 요청이 들어가고 행사 표기는 바꾸지 말라고 한다', () => {
  const text = '체육대회(2026.05.14.)에서 반 계주 선수로 뜀.';
  const p = buildRefinePrompt({ area: 'autonomy', text, request: '같은 사실로 표현과 문장 짜임을 새로 바꿔 다시 씀', memo: '계주 선수', limit: 1500 });
  assert.match(p.user, /행사 표기\(행사 이름\(날짜\)\)는 한 글자도 바꾸거나 빼지 않음/);
  assert.deepEqual(extractRefine(p.user), { text, request: '같은 사실로 표현과 문장 짜임을 새로 바꿔 다시 씀' });
  assert.match(p.system, /관찰 메모에 없는 사실은 더하지 않음/);
});

test('다시 쓰기는 가짜 AI로 새 글 하나를 돌려준다', async () => {
  const record = { id: 'r1', studentId: '30501', area: 'autonomy', memo: '학급 회의 사회를 봄' };
  const out = await refineDraft({ record, text: '학급 회의에서 사회를 맡아 의견을 정리함.', request: '더 짧게', studentName: '김가온', roster: [{ studentId: '30501', name: '김가온' }], settings: {}, fake: true, fakeDelayMs: 0 });
  assert.equal(typeof out.text, 'string');
  assert.ok(out.text.trim().length > 0);
});
