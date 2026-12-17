import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitRefByStudent, refsForStudent, studentsInRef } from '../js/core/ref-split.js';
import { buildPrompt } from '../js/core/prompt.js';

// 가짜 명단 (실제 학생 정보 아님)
const roster = [
  { studentId: '10101', name: '가나다' },
  { studentId: '10102', name: '라마바' },
  { studentId: '10103', name: '사아자' },
];

test('글: 이름이 나온 줄부터 다음 학생 전까지 그 학생 몫, 앞의 이름 없는 줄은 공통', () => {
  const text = ['탐구 주제: 물의 상태 변화', '가나다 보고서', '얼음이 녹는 시간을 쟀다.', '그래프로 정리했다.', '라마바 보고서', '온도계를 맡았다.'].join('\n');
  const { common, own } = splitRefByStudent(text, roster);
  assert.equal(common, '탐구 주제: 물의 상태 변화');
  assert.equal(own.get('10101'), '가나다 보고서\n얼음이 녹는 시간을 쟀다.\n그래프로 정리했다.');
  assert.equal(own.get('10102'), '라마바 보고서\n온도계를 맡았다.');
  assert.equal(own.has('10103'), false);
});

test('표: 이름이나 학번이 있는 행만 그 학생 몫, 다른 행은 공통', () => {
  const text = ['번호 | 이름 | 소감', '10101 | 가나다 | 실험이 재미있었다', '10102 | 라마바 | 결과를 발표했다', '비고 | 모둠 활동'].join('\n');
  const { common, own } = splitRefByStudent(text, roster);
  assert.equal(own.get('10101'), '10101 | 가나다 | 실험이 재미있었다');
  assert.equal(own.get('10102'), '10102 | 라마바 | 결과를 발표했다');
  assert.equal(common, '번호 | 이름 | 소감\n비고 | 모둠 활동');
});

test('이름이 다른 낱말의 일부면 잡지 않음', () => {
  const { own } = splitRefByStudent('김가나다라 이야기', roster);
  assert.equal(own.size, 0);
});

test('자기 글이 있는 학생: 공통 글 + 자기 글만, 다른 학생 글은 보내지 않음', () => {
  const refs = [{ name: '보고서.hwp', text: '주제: 물\n가나다\n얼음을 관찰함\n라마바\n온도를 잼' }];
  const r = refsForStudent(refs, roster, '10101');
  assert.deepEqual(r.refs, [{ name: '보고서.hwp', text: '주제: 물' }]);
  assert.match(r.own, /얼음을 관찰함/);
  assert.doesNotMatch(r.own, /온도를 잼/);
  assert.equal(r.others, '');
});

test('자기 글이 없는 학생: 다른 학생 글을 짧게 조금만', () => {
  const long = '가'.repeat(400);
  const refs = [{ name: 'a.txt', text: `가나다\n${long}\n라마바\n${long}` }];
  const r = refsForStudent(refs, roster, '10103');
  assert.equal(r.own, '');
  assert.ok(r.others.length > 0 && r.others.length <= 300);
});

test('학생 글이 하나도 없는 파일은 지금처럼 전체를 공통 글로', () => {
  const refs = [{ name: '계획서.pdf', text: '활동 목표\n활동 과정' }];
  const r = refsForStudent(refs, roster, '10101');
  assert.deepEqual(r.refs, refs);
  assert.equal(r.own, '');
  assert.equal(r.others, '');
  assert.deepEqual(studentsInRef(refs[0].text, roster), []);
});

test('프롬프트: 자기 글은 [이 학생이 쓴 글]로, 다른 학생 글은 짧게 쓰라고', () => {
  const base = { area: 'subject', subject: '과학', memo: '', limit: 1500, count: 1 };
  const own = buildPrompt({ ...base, refOwn: '얼음이 녹는 시간을 재고 그래프로 정리해 모둠에서 발표했다.' });
  assert.match(own.user, /\[이 학생이 쓴 글\]/);
  assert.match(own.system, /이 학생 몫의 글/);
  assert.doesNotMatch(own.user, /\[다른 학생이 쓴 글 일부\]/);

  const others = buildPrompt({ ...base, refOthers: '온도계를 맡아 온도를 쟀다.' });
  assert.match(others.user, /\[다른 학생이 쓴 글 일부\]/);
  assert.match(others.system, /이 학생이 한 것으로 쓰지 않음/);
  assert.ok(others.thin, '다른 학생 글만 있으면 짧게 (재료가 적음)');
  const [, target, max] = others.user.match(/\[분량\] 공백 포함 약 (\d+)자\. (\d+)자를 넘기지 않음/).map(Number);
  assert.ok(target <= max * 0.5, `짧게: ${target} <= ${max} / 2`);
});
