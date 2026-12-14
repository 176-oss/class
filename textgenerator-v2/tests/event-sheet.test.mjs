// 학교에서 공유하는 생기부 안내 엑셀(자율·진로 시트)을 그대로 행사 목록으로 읽기.
// 실제 학교 파일 모양을 본뜬 가짜 표 (교사 이름 등 실제 내용 없음). readSheetFile 이 돌려주는 모양:
// 배열 i번째 = 엑셀 (i+1)행, 칸은 엑셀에 보이는 글자(날짜 칸은 '7/14'처럼).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as grid from '../js/core/grid.js';

const { parseEventSheet, pickEventSheet, gradesOfCell } = grid;

// '자율' 시트: A 메모, B 빈칸, C 연번, D 날짜, E 교시, F 활동내용, G 이수시간, H 학년, I 메모
// 4행처럼 날짜 칸이 합쳐진(병합) 줄은 날짜가 비어 있다
const AUTONOMY = [
  ['5', '', '연번', '날짜', '교시', '누가기록 활동내용', '이수시간', '학년'],
  ['', '', '', '', '', '', '', '', '**학급 자치 회의(체험 학습 계획)(2026.03.31.)~~~~~함.'],
  ['참고', '', '1', '3/3', '1', '입학식(1학년), 개학식(2,3학년)', '1', '1,2,3'],
  ['1) 출결마감 후 입력', '', '', '', '4', '학교활동 계획 안내', '1', '1,2'],
  ['', '', '2', '3/10', '1', '1학기 학급 자치회 조직', '1', '1,2,3'],
  ['', '', '7', '4/30', '1-6교시', '체험학습', '6', '3학년'],
  ['한 학기당 특기사항 2개 입력', '', '8', '5/8', '1-6교시', '체험학습', '6', '1,2학'],
  ['', '', '8', '7/14', '2', '2학기 학급 자치회 조직 및 학급 자치 활동', '2', '1,2,3', '**7월14일 변경사항 꼭! 확인**'],
  ['', '', '10'],
  ['<참고> 진로 특기사항', '', '1학기', '누가시간 합계', '', '', '1,2학년:18', '3학년:16', '<맞춤법 검사>'],
  ['', '', '27', '1/9', '1,2', '종업식(1,2학년), 졸업식(3학년)', '2', '1,2,3'],
  ['', '', '1·2학기 누가 이수시간 총 합계', '', '', '', '1,2학년: 37', '3학년: 33'],
];

// '진로' 시트: 1행 제목, 2행 머리글, A 연번, B 날짜, C 교시, D 시간, E 내용, F 메모
const CAREER = [
  ['1~3학년'],
  ['연번', '날짜', '교시', '시간', '누가기록 내용(전체학년)'],
  ['1', '3/24', '3', '1', '표준화 검사'],
  ['2', '4/14', '5', '1', '표준화 검사 결과 해석(자기이해 활동)'],
  ['3', '9/22', '1,2,3', '3', '진로체험(1,2학년)', '학년확인!!'],
  ['4', '9/29', '1,2,3', '3', '진로체험(3학년)'],
];

test('행사 시트: 함수가 있음', () => {
  assert.equal(typeof parseEventSheet, 'function', 'parseEventSheet 없음');
  assert.equal(typeof pickEventSheet, 'function', 'pickEventSheet 없음');
  assert.equal(typeof gradesOfCell, 'function', 'gradesOfCell 없음');
});

test('행사 시트(자율): 머리글에서 날짜·활동내용 칸을 찾아 읽고, 메모·합계 줄은 건너뜀', () => {
  const r = parseEventSheet(AUTONOMY, { year: 2026 });
  assert.deepEqual(r.columns, { header: 1, date: 'D', name: 'F', grade: 'H' });
  assert.deepEqual(r.events.map((e) => `${e.name}|${e.date}`), [
    '입학식(1학년), 개학식(2,3학년)|2026.03.03.',
    '학교활동 계획 안내|2026.03.03.', // 병합된 날짜 칸: 위 줄 날짜를 이어 씀
    '1학기 학급 자치회 조직|2026.03.10.',
    '체험학습|2026.04.30.',
    '체험학습|2026.05.08.',
    '2학기 학급 자치회 조직 및 학급 자치 활동|2026.07.14.',
    '종업식(1,2학년), 졸업식(3학년)|2027.01.09.', // 학년도의 1~2월은 다음 해
  ]);
  assert.deepEqual(r.errors, []);
});

test('행사 시트: 학년을 고르면 그 학년 행사만 (학년 칸이 빈 행사는 넣음)', () => {
  const g3 = parseEventSheet(AUTONOMY, { year: 2026, grade: 3 });
  assert.deepEqual(g3.events.map((e) => `${e.name}|${e.date}`), [
    '입학식(1학년), 개학식(2,3학년)|2026.03.03.',
    '1학기 학급 자치회 조직|2026.03.10.',
    '체험학습|2026.04.30.',
    '2학기 학급 자치회 조직 및 학급 자치 활동|2026.07.14.',
    '종업식(1,2학년), 졸업식(3학년)|2027.01.09.', // 학년도의 1~2월은 다음 해
  ]);
  assert.equal(g3.skippedGrade, 2);
  const g1 = parseEventSheet(AUTONOMY, { year: 2026, grade: 1 });
  assert.ok(g1.events.some((e) => e.date === '2026.05.08.'));
  assert.ok(!g1.events.some((e) => e.date === '2026.04.30.'));
});

test('학년 칸 읽기', () => {
  assert.deepEqual(gradesOfCell('1,2,3'), [1, 2, 3]);
  assert.deepEqual(gradesOfCell('3학년'), [3]);
  assert.deepEqual(gradesOfCell('1,2학'), [1, 2]);
  assert.deepEqual(gradesOfCell('1~3학년'), [1, 2, 3]);
  assert.deepEqual(gradesOfCell(''), []);
});

test('행사 시트(진로): 제목 줄 아래 머리글, 내용 칸이 E', () => {
  const r = parseEventSheet(CAREER, { year: 2026 });
  assert.deepEqual(r.columns, { header: 2, date: 'B', name: 'E', grade: null });
  assert.equal(r.events.length, 4);
  assert.deepEqual(r.events[0], { name: '표준화 검사', date: '2026.03.24.' });
  assert.deepEqual(r.events[3], { name: '진로체험(3학년)', date: '2026.09.29.' });
});

test('행사 시트: 머리글이 없으면 예전처럼 앞 칸 행사명, 뒤 칸 날짜', () => {
  const r = parseEventSheet([['체육대회', '2026.05.14.'], ['진로의 날', '6/3']], { year: 2026 });
  assert.equal(r.columns, null);
  assert.deepEqual(r.events, [{ name: '체육대회', date: '2026.05.14.' }, { name: '진로의 날', date: '2026.06.03.' }]);
});

test('행사 시트 고르기: 영역 이름과 같은 시트, 없으면 첫 시트', () => {
  const names = ['자율', '동아리', '진로', '봉사(3학년)', '주의사항'];
  assert.equal(pickEventSheet(names, 'autonomy'), '자율');
  assert.equal(pickEventSheet(names, 'career'), '진로');
  assert.equal(pickEventSheet(['자율·자치 행사', 'Sheet2'], 'autonomy'), '자율·자치 행사');
  assert.equal(pickEventSheet(['Sheet1', 'Sheet2'], 'career'), 'Sheet1');
});

test('월·일만 적은 날짜: 학년도의 1~2월은 다음 해로', () => {
  assert.equal(grid.formatEventDate('1/9', 2026).value, '2027.01.09.');
  assert.equal(grid.formatEventDate('2/14', 2026).value, '2027.02.14.');
  assert.equal(grid.formatEventDate('3/2', 2026).value, '2026.03.02.');
  assert.equal(grid.formatEventDate('2026.01.09.', 2026).value, '2026.01.09.', '연도를 적었으면 그대로');
});

test('날짜 여러 꼴: 요일, 월·일 한글, 점·빗금·줄표, 두 자리 연도, 끝 날짜에 일만', () => {
  const f = (s) => grid.formatEventDate(s, 2026).value;
  assert.equal(f('5월 14일'), '2026.05.14.');
  assert.equal(f('5월14일(목)'), '2026.05.14.');
  assert.equal(f('5.14.(목)'), '2026.05.14.');
  assert.equal(f('5.14'), '2026.05.14.');
  assert.equal(f('5-14'), '2026.05.14.');
  assert.equal(f('05/14'), '2026.05.14.');
  assert.equal(f('2026. 5. 14.'), '2026.05.14.');
  assert.equal(f('26.5.14'), '2026.05.14.');
  assert.equal(f('2026/05/14 (목)'), '2026.05.14.');
  assert.equal(f('5/14~5/15'), '2026.05.14.-2026.05.15.');
  assert.equal(f('5/14-5/15'), '2026.05.14.-2026.05.15.');
  assert.equal(f('5월 14일~15일'), '2026.05.14.-2026.05.15.');
  assert.equal(f('5.14.~16.'), '2026.05.14.-2026.05.16.');
  assert.equal(f('2026-05-14 ~ 2026-05-16'), '2026.05.14.-2026.05.16.');
  assert.equal(grid.formatEventDate('13/40', 2026).ok, false);
});

test('붙여넣기: 행사와 날짜 순서가 바뀌어도, 날짜 꼴이 달라도', () => {
  const r = grid.parseEventList([
    '5/14 체육대회',
    '2026년 6월 3일 진로의 날',
    '과학의 날 4월 21일(화)',
    '3.15.\t학생자치회 임원 선거',
    '9/22~9/23, 수학여행',
    '입학식(1학년), 개학식(2,3학년) 3/3',
    '학급 자치 회의(체험 학습 계획)(3/31)',
    '독서 토론회 - 2026.09.10',
    '날짜 없는 줄',
  ].join('\n'), 2026);
  assert.deepEqual(r.events, [
    { name: '체육대회', date: '2026.05.14.' },
    { name: '진로의 날', date: '2026.06.03.' },
    { name: '과학의 날', date: '2026.04.21.' },
    { name: '학생자치회 임원 선거', date: '2026.03.15.' },
    { name: '수학여행', date: '2026.09.22.-2026.09.23.' },
    { name: '입학식(1학년), 개학식(2,3학년)', date: '2026.03.03.' },
    { name: '학급 자치 회의(체험 학습 계획)', date: '2026.03.31.' },
    { name: '독서 토론회', date: '2026.09.10.' },
  ]);
  assert.equal(r.errors.length, 1);
});

test('엑셀 두 칸: 날짜 칸이 앞이어도', () => {
  const r = grid.parseEventList([['날짜', '행사명'], ['5/14', '체육대회'], ['2026.06.03', '진로의 날']], 2026);
  assert.deepEqual(r.events, [{ name: '체육대회', date: '2026.05.14.' }, { name: '진로의 날', date: '2026.06.03.' }]);
  assert.deepEqual(r.errors, []);
});
