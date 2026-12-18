import test from 'node:test';
import assert from 'node:assert/strict';
import { canonDate, parseEventList, checkEvents, eventLabel, parseEventSheet, pickEventSheets, mergeEventResults, gradesOfCell, applyEventEdits } from '../rules/events.js';
import { checkText } from '../rules/check.js';

const ctx = (o = {}) => ({ school: 'mid', area: 'autonomy', subject: '', limitBytes: 1500, names: [], schoolWords: [], schoolYear: 2026, ...o });

test('canonDate: 하루·기간을 기재요령 꼴로', () => {
  assert.equal(canonDate('2026-3-4'), '2026.03.04.');
  assert.equal(canonDate('2026년 3월 4일'), '2026.03.04.');
  assert.equal(canonDate('3.4', 2026), '2026.03.04.');
  assert.equal(canonDate('2026.03.04.~2026.03.06.'), '2026.03.04.-2026.03.06.');
  assert.equal(canonDate('2026.03.04.-2026.03.06.'), '2026.03.04.-2026.03.06.');
  assert.equal(canonDate('2026.3.4 ~ 3.6'), '2026.03.04.-2026.03.06.');
  assert.equal(canonDate('2026.02.30.'), null);
  assert.equal(canonDate('2026.03.06.-2026.03.04.'), null);
  assert.equal(canonDate('사흘'), null);
});

test('parseEventList: 붙여넣기 여러 꼴, 표, 머리글, 오류, 중복', () => {
  const r = parseEventList('행사명\t날짜\n학생자치회 임원 선거\t2026-3-15\n체육대회, 2026.05.14.~2026.05.15.\n진로의 날(2026.6.3)\n과학의 날 2026.04.21\n잘못된 줄\n진로의 날(2026.06.03.)\n축제\t다음 달');
  assert.deepEqual(r.events, [
    { name: '학생자치회 임원 선거', date: '2026.03.15.' },
    { name: '체육대회', date: '2026.05.14.-2026.05.15.' },
    { name: '진로의 날', date: '2026.06.03.' },
    { name: '과학의 날', date: '2026.04.21.' },
  ]);
  assert.equal(r.errors.length, 2);
  assert.match(r.errors[1], /날짜로 읽을 수 없습니다/);
  assert.deepEqual(parseEventList([['행사', '일자'], ['독서 토론회', '2026.09.10']]).events, [{ name: '독서 토론회', date: '2026.09.10.' }]);
});

const EV = parseEventList('학생자치회 임원 선거\t2026.03.15.\n체육대회\t2026.05.14.-2026.05.15.\n진로의 날\t2026.06.03.').events;
const rules = (text) => checkEvents(text, EV, 2026).map((i) => i.ruleId);

test('checkEvents: 맞으면 지적 없음', () => {
  assert.deepEqual(rules('학생자치회 임원 선거(2026.03.15.)에서 공약을 발표함. 체육대회(2026.05.14.-2026.05.15.)에서 응원단을 이끎.'), []);
});

test('checkEvents: 날짜 다름 -> 목록 날짜로 고칠 값', () => {
  const t = '진로의 날(2026.06.04.)에 직업인 강연을 듣고 소감을 씀.';
  const [i] = checkEvents(t, EV, 2026);
  assert.equal(i.ruleId, 'event-date');
  assert.equal(t.slice(i.start, i.end), '2026.06.04.');
  assert.equal(i.fix, '2026.06.03.');
});

test('checkEvents: 이름 다름, 목록에 없는 날짜, 날짜 빠짐', () => {
  assert.deepEqual(rules('학생회 선거(2026.03.15.)에서 투표함.'), ['event-name']);
  assert.deepEqual(rules('독서 캠프(2026.07.01.)에 참여함.'), ['event-unknown']);
  const t = '체육대회에서 반 대표로 계주에 나감.';
  const [i] = checkEvents(t, EV, 2026);
  assert.equal(i.ruleId, 'event-no-date');
  assert.equal(i.fix, '체육대회(2026.05.14.-2026.05.15.)');
  assert.deepEqual(checkEvents('아무 행사 없음', [], 2026), []);
});

test('checkText: 자율·진로에서만 행사 점검, 고칠 값 [적용]', () => {
  const t = '진로의 날(2026.06.04.)에 강연을 들음.';
  assert.ok(checkText(t, ctx({ area: 'career', events: EV })).issues.some((i) => i.ruleId === 'event-date' && i.label === '행사 날짜가 목록과 다름'));
  assert.ok(!checkText(t, ctx({ area: 'subject', events: EV })).issues.some((i) => i.ruleId.startsWith('event-')));
  assert.ok(!checkText(t, ctx({ area: 'career' })).issues.some((i) => i.ruleId.startsWith('event-')), '목록이 없으면 안 함');
  assert.equal(eventLabel(EV[0]), '학생자치회 임원 선거(2026.03.15.)');
});

test('뒤죽박죽 날짜도 기재요령 꼴로 (연도 없음, 두 자리 연도, 요일, 전각, 날만 있는 끝 날짜, 붙은 기간)', async () => {
  const { flexibleDate } = await import('../rules/events.js');
  const cases = {
    '3/15': '2026.03.15.', '2026-5-14': '2026.05.14.', '5월 14일': '2026.05.14.', '26.6.3(수)': '2026.06.03.', '26.6.3 수': '2026.06.03.',
    '2026.5.14~15': '2026.05.14.-2026.05.15.', '3월4일~6일': '2026.03.04.-2026.03.06.', '3/4-3/6': '2026.03.04.-2026.03.06.',
    '2026.3.4-3.6': '2026.03.04.-2026.03.06.', '２０２６．３．４': '2026.03.04.', '2026. 3. 4.': '2026.03.04.', '2026년 3월 4일 수요일': '2026.03.04.',
    '2026.5.14 목~5.15 금': '2026.05.14.-2026.05.15.',
  };
  for (const [raw, want] of Object.entries(cases)) assert.equal(flexibleDate(raw, 2026), want, raw);
  assert.equal(flexibleDate('다음 달', 2026), null);
  assert.equal(flexibleDate('3/6-3/4', 2026), null, '끝이 시작보다 빠르면 못 읽음');
  const r = parseEventList('학생자치회 임원 선거\t3/15\n체육대회 2026.5.14~15\n진로의 날(26.6.3 수)\n과학의 날 4월 21일\n3학년 진로캠프 5/14-5/15', 2026);
  assert.deepEqual(r.events.map((e) => e.date), ['2026.03.15.', '2026.05.14.-2026.05.15.', '2026.06.03.', '2026.04.21.', '2026.05.14.-2026.05.15.']);
  assert.equal(r.events[4].name, '3학년 진로캠프');
  assert.equal(r.errors.length, 0);
});

test('parseEventSheet: 학교 안내 시트의 날짜·활동내용 머리글을 찾아 읽음 (병합 날짜, 합계, 학년)', () => {
  const rows = [
    ['2026 자율·자치활동 안내'],
    [],
    ['번호', '날짜', '학년', '활동내용', '시간', '메모'],
    ['1', '3/4', '1~3', '입학식 및 시업식', '1', '강당'],
    ['2', '', '1', '신입생 오리엔테이션', '2', ''],
    ['3', '2026.5.14~15', '2,3', '체육대회', '6', ''],
    ['4', '6월 3일(수)', '3', '진로의 날', '4', ''],
    ['', '', '', '합계', '13', ''],
  ];
  const all = parseEventSheet(rows, { year: 2026 });
  assert.deepEqual(all.columns, { header: 3, date: 'B', name: 'D', grade: 'C' });
  assert.deepEqual(all.events, [
    { name: '입학식 및 시업식', date: '2026.03.04.' },
    { name: '신입생 오리엔테이션', date: '2026.03.04.' },
    { name: '체육대회', date: '2026.05.14.-2026.05.15.' },
    { name: '진로의 날', date: '2026.06.03.' },
  ]);
  assert.deepEqual(all.errors, []);
  const g1 = parseEventSheet(rows, { year: 2026, grade: 1 });
  assert.deepEqual(g1.events.map((e) => e.name), ['입학식 및 시업식', '신입생 오리엔테이션']);
  assert.equal(g1.skippedGrade, 2);
  // 머리글이 없으면 두 칸 목록으로
  const plain = parseEventSheet([['과학의 날', '2026-4-21']], { year: 2026 });
  assert.equal(plain.columns, null);
  assert.deepEqual(plain.events, [{ name: '과학의 날', date: '2026.04.21.' }]);
  assert.deepEqual(gradesOfCell('1~3학년'), [1, 2, 3]);
});

test('pickEventSheets·mergeEventResults: 자율·진로 시트를 모두 골라 한 목록으로 (같은 행사는 하나)', () => {
  assert.deepEqual(pickEventSheets(['표지', '자율·자치', '동아리', '진로']), ['자율·자치', '진로']);
  assert.deepEqual(pickEventSheets(['Sheet1', 'Sheet2']), ['Sheet1']);
  assert.deepEqual(pickEventSheets([]), []);
  const m = mergeEventResults([
    { sheet: '자율', r: { events: [{ name: '체육대회', date: '2026.05.14.' }], errors: ['5행: 날짜 없음'], skippedGrade: 1 } },
    { sheet: '진로', r: { events: [{ name: '체육대회', date: '2026.05.14.' }, { name: '진로의 날', date: '2026.06.03.' }], errors: [], skippedGrade: 2 } },
  ]);
  assert.deepEqual(m.events.map((e) => e.name), ['체육대회', '진로의 날']);
  assert.deepEqual(m.errors, ['[자율] 5행: 날짜 없음']);
  assert.equal(m.skippedGrade, 3);
});

test('applyEventEdits: 고친 행사명 반영, 뺀 것·이름을 비운 것 빼기, 같아진 행사는 하나', () => {
  const ev = [
    { name: '가나중 축제', date: '2026.10.20.' },
    { name: '체육대회', date: '2026.05.14.' },
    { name: '진로의 날', date: '2026.06.03.' },
    { name: '진로 탐색의 날', date: '2026.06.03.' },
    { name: '직업인 특강', date: '2026.07.10.' },
  ];
  const edits = new Map([['가나중 축제|2026.10.20.', '  학교   축제 '], ['진로 탐색의 날|2026.06.03.', '진로의 날'], ['직업인 특강|2026.07.10.', '   ']]);
  const skips = new Set(['체육대회|2026.05.14.']);
  assert.deepEqual(applyEventEdits(ev, edits, skips), [
    { name: '학교 축제', date: '2026.10.20.' },
    { name: '진로의 날', date: '2026.06.03.' },
  ]);
  assert.deepEqual(applyEventEdits(ev), ev);
});

test('checkEvents: 같은 이름의 행사가 여러 번 있으면 그 가운데 한 날짜면 맞음', () => {
  const ev = parseEventList('학급자치회의\t2026.03.20.\n학급자치회의\t2026.04.17.\n체육대회\t2026.05.14.').events;
  assert.equal(ev.length, 2 + 1);
  const run = (t) => checkEvents(t, ev, 2026);
  assert.deepEqual(run('학급자치회의(2026.03.20.)와 학급자치회의(2026.04.17.)에서 의견을 냄.'), []);
  const wrong = run('학급자치회의(2026.05.01.)에서 사회를 봄.');
  assert.equal(wrong.length, 1);
  assert.equal(wrong[0].ruleId, 'event-date');
  assert.equal(wrong[0].fix, undefined, '날짜가 여럿이면 하나로 고치지 않음');
  assert.match(wrong[0].reason, /2026\.03\.20\., 2026\.04\.17\. 가운데 하나/);
  const noDate = run('학급자치회의에서 사회를 봄.');
  assert.equal(noDate.length, 1, '날짜 빠짐은 한 번만');
  assert.equal(noDate[0].ruleId, 'event-no-date');
  assert.equal(noDate[0].fix, undefined);
  // 한 번뿐인 행사는 지금처럼 고칠 값
  assert.equal(run('체육대회에서 응원함.')[0].fix, '체육대회(2026.05.14.)');
  assert.equal(run('체육대회(2026.05.15.)에서 응원함.')[0].fix, '2026.05.14.');
});

