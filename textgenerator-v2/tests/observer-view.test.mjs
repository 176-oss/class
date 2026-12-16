// 관찰자 시점: '이해함' 같은 마음속 단정 표현을 쓰지 않게 하고, 써 있으면 점검에서 알린다 (가짜 글만 씀)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findInnerState, checkCell } from '../js/core/grid.js';
import { buildPrompt } from '../js/core/prompt.js';
import { buildCheckPrompt } from '../js/core/ai-check.js';

test('문장 끝의 이해함, 알게 됨, 깨달음 같은 표현을 찾는다', () => {
  const t = '광합성의 원리를 이해함. 실험 결과를 표로 정리해 발표함. 협력의 중요성을 깨달음, 탐구의 즐거움을 느낌.';
  assert.deepEqual(findInnerState(t).map((x) => t.slice(x.index, x.index + x.length)), ['이해함', '깨달음', '느낌']);
  // 문장 가운데나 다른 낱말 속은 건드리지 않는다
  assert.deepEqual(findInnerState('원리를 이해하고 이를 적용해 문제를 해결함. 느낌표를 바르게 씀.'), []);
  assert.deepEqual(findInnerState('새로운 사실을 알게 됨'), [{ kind: 'view', message: findInnerState('새로운 사실을 알게 됨')[0].message, index: 8, length: 4 }]);
});

test('칸 점검에 관찰자 시점 지적이 붙는다', () => {
  const r = checkCell('분자 운동을 이해함.', { area: 'subject', limit: 1500 });
  assert.ok(r.issues.some((i) => i.kind === 'view' && i.message.includes('이해함')));
});

test('초안 프롬프트와 AI 점검 프롬프트에 관찰자 시점 규칙이 있다', () => {
  const p = buildPrompt({ area: 'subject', subject: '과학', achievement: '[9과01-01] 물질의 상태 변화를 이해한다.', achievementReached: true, memo: '상태 변화 실험에서 모둠 결과를 발표함', limit: 1500, count: 1 });
  assert.match(p.system, /관찰자 시점: 교사가 보고 들은 행동만 씀/);
  assert.match(p.user, /이해함으로 쓰지 않고/);
  const c = buildCheckPrompt({ text: '원리를 이해함.', area: 'subject', subject: '과학', school: 'middle' });
  assert.match(c.system, /관찰자 시점이 아닌 문장도 rewrites에 넣고/);
});
