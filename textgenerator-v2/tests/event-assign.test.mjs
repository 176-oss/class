// 행사 배정과 결석 날짜 (가짜 학생만 씀)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateRange, parseAbsentDates, isBlocked, parseAbsentPaste, assignEvents, eventsForStudent, seededRandom, missedEvents, toggleEventAbsent } from '../js/core/assign.js';

const EV = [
  { id: 'a', name: '입학식', date: '2026.03.03.' },
  { id: 'b', name: '체육대회', date: '2026.05.14.' },
  { id: 'c', name: '수학여행', date: '2026.06.10.-2026.06.12.' },
  { id: 'd', name: '학급 자치 활동', date: '2026.09.20.' },
  { id: 'e', name: '졸업식', date: '2027.01.06.' },
];
const ST = [
  { studentId: '30501', name: '김가온' }, { studentId: '30502', name: '이나래' }, { studentId: '30503', name: '박다솜' },
];

test('dateRange, isBlocked: 하루·기간 행사가 결석 기간과 겹치는지', () => {
  assert.deepEqual(dateRange('2026.06.10.-2026.06.12.'), { start: '2026.06.10.', end: '2026.06.12.' });
  assert.deepEqual(dateRange('2026.05.14.'), { start: '2026.05.14.', end: '2026.05.14.' });
  const r = parseAbsentDates('6/11', 2026).ranges;
  assert.equal(isBlocked(EV[2], r), true, '기간 가운데 하루 결석');
  assert.equal(isBlocked(EV[1], r), false);
});

test('parseAbsentDates: 여러 꼴, 기간, 학년도 1~2월은 다음 해, 못 읽은 것', () => {
  const { ranges, bad } = parseAbsentDates('5/14, 2026.06.10~06.12  1월 6일 9월20일', 2026);
  assert.deepEqual(ranges.map((r) => r.value), ['2026.05.14.', '2026.06.10.-2026.06.12.', '2027.01.06.', '2026.09.20.']);
  assert.deepEqual(bad, []);
  assert.ok(parseAbsentDates('13/40 몰라', 2026).bad.length > 0);
});

test('parseAbsentPaste: 번호·학번·이름으로 학생 찾기, 같은 학생 여러 줄은 이어 붙임', () => {
  const { byId, errors } = parseAbsentPaste('1 5/14\n30502\t6월 11일\n박다솜 9/20, 1/6\n1 2026.06.10\n7 5/14\n이나래', ST, 2026);
  assert.equal(byId.get('30501'), '2026.05.14., 2026.06.10.');
  assert.equal(byId.get('30502'), '2026.06.11.');
  assert.equal(byId.get('30503'), '2026.09.20., 2027.01.06.');
  assert.equal(errors.length, 2, '없는 번호 7, 날짜 없는 줄');
});

test('assignEvents: 결석한 날 행사는 빼고 k 개, 행사가 고르게 섞임, 날짜순', () => {
  const students = Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, ranges: i === 0 ? parseAbsentDates('5/14', 2026).ranges : [] }));
  const out = assignEvents(students, EV, 2, seededRandom(7));
  assert.equal(out.size, 30);
  for (const [, ids] of out) assert.equal(ids.length, 2);
  assert.ok(!out.get('r0').includes('b'), '결석한 날 체육대회는 배정 안 함');
  const count = new Map(EV.map((e) => [e.id, 0]));
  for (const [, ids] of out) for (const id of ids) count.set(id, count.get(id) + 1);
  const n = [...count.values()];
  assert.ok(Math.max(...n) - Math.min(...n) <= 1, `고르게: ${n}`);
  for (const [, ids] of out) assert.deepEqual(ids, [...ids].sort((x, y) => EV.findIndex((e) => e.id === x) - EV.findIndex((e) => e.id === y)));
  // 같은 씨앗이면 같은 결과, 다른 씨앗이면 대개 다름
  assert.deepEqual([...assignEvents(students, EV, 2, seededRandom(7))], [...out]);
});

test('assignEvents: 남은 행사가 k 보다 적으면 있는 것만', () => {
  const out = assignEvents([{ id: 'x', ranges: parseAbsentDates('3/3, 5/14, 6/10~6/12, 9/20', 2026).ranges }], EV, 3, seededRandom(1));
  assert.deepEqual(out.get('x'), ['e']);
});

test('eventsForStudent: 배정이 없으면 고른 행사 모두, 어느 쪽이든 결석한 날은 뺌', () => {
  const r = parseAbsentDates('5/14', 2026).ranges;
  assert.deepEqual(eventsForStudent(EV, undefined, r).map((e) => e.id), ['a', 'c', 'd', 'e']);
  assert.deepEqual(eventsForStudent(EV, ['b', 'd'], r).map((e) => e.id), ['d']);
  assert.deepEqual(eventsForStudent(EV, ['b', 'd'], []).map((e) => e.id), ['b', 'd']);
});

test('행사 목록에서 빠짐으로 체크한 행사는 그 학생 글과 배정에서 뺀다', () => {
  const evs = [
    { id: 'a', name: '체육대회', date: '2026.05.14.' },
    { id: 'b', name: '진로의 날', date: '2026.06.03.' },
    { id: 'c', name: '축제', date: '2026.10.20.' },
  ];
  let absent = toggleEventAbsent({}, 'b', '30501', true);
  absent = toggleEventAbsent(absent, 'b', '30502', true);
  absent = toggleEventAbsent(absent, 'c', '30501', true);
  assert.deepEqual(absent, { b: ['30501', '30502'], c: ['30501'] });
  assert.deepEqual([...missedEvents(absent, '30501')].sort(), ['b', 'c']);
  assert.deepEqual([...missedEvents(absent, '30503')], []);
  // 빼면 빈 행사는 지운다
  assert.deepEqual(toggleEventAbsent(absent, 'c', '30501', false), { b: ['30501', '30502'] });
  // 글에 쓸 행사
  assert.deepEqual(eventsForStudent(evs, undefined, [], missedEvents(absent, '30501')).map((e) => e.id), ['a']);
  assert.deepEqual(eventsForStudent(evs, ['a', 'b'], [], missedEvents(absent, '30502')).map((e) => e.id), ['a']);
  // 배정: 빠진 행사는 받지 않는다
  const out = assignEvents([{ id: 'r1', ranges: [], missed: missedEvents(absent, '30501') }, { id: 'r2', ranges: [] }], evs, 2, seededRandom(7));
  assert.deepEqual(out.get('r1'), ['a']);
  assert.equal(out.get('r2').length, 2);
});
