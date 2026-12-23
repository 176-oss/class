import test from 'node:test';
import assert from 'node:assert/strict';
import { XLSX, makeXlsx } from './helpers.mjs';
import { readWorkbook, findHeader, parseSheets, parseTsv, SheetError, LIMITS } from '../js/sheet.js';

const read = (sheets, name = 'a.xlsx') => { const buf = makeXlsx(sheets); return readWorkbook(XLSX, { name, size: buf.byteLength, buffer: buf }); };

test('머리글 찾기: 첫 10행 안, 제목 줄이 있어도 됨', () => {
  const rows = [['2026학년도 1학년 3반 자율활동'], [], ['번호', '성명', '특기사항']];
  assert.deepEqual(findHeader(rows), { row: 2, rows: [2], cols: { id: 0, name: 1, text: 2 } });
  assert.equal(findHeader([['a', 'b'], ['c', 'd']]), null);
  const late = Array.from({ length: 11 }, () => ['x']).concat([['학번', '이름', '내용']]);
  assert.equal(findHeader(late), null);
});

test('엑셀 읽기: 시트 이름으로 항목, 빈 내용은 미작성, 세특 과목', () => {
  const r = read({
    자율: [['학번', '이름', '과목', '내용'], ['10101', '가상하나', '', '학급 회의에 참여함.'], ['10102', '가상두리', '', '']],
    세특_국어: [['NEIS 내려받기'], ['학번', '이름', '세부능력 및 특기사항'], ['10101', '가상하나', '시를 낭송함.']],
    Sheet3: [['학번', '이름', '내용'], ['1', '가', '글.']],
  });
  assert.equal(r.groups.length, 3);
  assert.equal(r.groups[0].area, 'autonomy');
  assert.equal(r.groups[0].rows[1].text, '');
  assert.deepEqual([r.groups[1].area, r.groups[1].rows[0].subject], ['subject', '국어']);
  assert.equal(r.groups[2].area, null);
});

test('__proto__ 같은 머리글과 시트 이름은 아무 일도 하지 않음', () => {
  const r = read({ __proto__x: [['__proto__', 'constructor', '학번', '이름', '내용', 'prototype'], ['{"a":1}', 'x', '10101', '가상', '글함.', 'y']] });
  const row = r.groups[0].rows[0];
  assert.deepEqual(Object.keys(row).sort(), ['name', 'studentId', 'subject', 'text', 'tooLong']);
  assert.equal(row.text, '글함.');
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.a, undefined);
  const r2 = read(Object.fromEntries([['__proto__', [['학번', '이름', '내용'], ['1', '가', '나.']]]]));
  assert.ok(Array.isArray(r2.groups));
});

test('제한: 확장자, 5MB, 시트 30개, 행 3,000개', () => {
  assert.throws(() => readWorkbook(XLSX, { name: 'a.exe', size: 10, buffer: new Uint8Array(10) }), SheetError);
  assert.throws(() => readWorkbook(XLSX, { name: 'a.xlsx', size: LIMITS.bytes + 1, buffer: new Uint8Array(1) }), /5MB/);
  const many = {};
  for (let i = 0; i < 31; i++) many[`s${i}`] = [['학번', '이름', '내용']];
  assert.throws(() => read(many), /시트/);
  const big = [['학번', '이름', '내용'], ...Array.from({ length: 3001 }, (_, i) => [String(i), '가', '글.'])];
  assert.throws(() => read({ 자율: big }), /3,000/);
});

test('셀 5,000자에서 자르고 너무 김 표시', () => {
  const r = read({ 자율: [['학번', '이름', '내용'], ['1', '가', '가'.repeat(6000)]] });
  assert.equal(r.groups[0].rows[0].text.length, 5000);
  assert.equal(r.groups[0].rows[0].tooLong, true);
});

test('수식은 값으로만 읽음', () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([['학번', '이름', '내용'], ['1', '가', '']]);
  ws.C2 = { t: 'n', f: 'HYPERLINK("http://x","y")', v: 0 };
  XLSX.utils.book_append_sheet(wb, ws, '자율');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  const r = readWorkbook(XLSX, { name: 'f.xlsx', size: buf.byteLength, buffer: buf });
  assert.ok(!r.groups[0].rows[0].text.includes('HYPERLINK'));
});

test('CSV: UTF-8과 EUC-KR', () => {
  const utf = new TextEncoder().encode('학번,이름,내용\n10101,가상,토론에 참여함.\n');
  const r = readWorkbook(XLSX, { name: 'a.csv', size: utf.byteLength, buffer: utf });
  assert.equal(r.groups[0].rows[0].text, '토론에 참여함.');
  // EUC-KR '학번,이름,내용' + '1,가,나.'
  const euc = new Uint8Array([0xc7, 0xd0, 0xb9, 0xf8, 0x2c, 0xc0, 0xcc, 0xb8, 0xa7, 0x2c, 0xb3, 0xbb, 0xbf, 0xeb, 0x0a, 0x31, 0x2c, 0xb0, 0xa1, 0x2c, 0xb3, 0xaa, 0x2e, 0x0a]);
  const r2 = readWorkbook(XLSX, { name: 'b.csv', size: euc.byteLength, buffer: euc });
  assert.equal(r2.groups[0].rows[0].name, '가');
});

test('붙여넣기 표 (탭, 따옴표 안 줄바꿈)', () => {
  const rows = parseTsv('학번\t이름\t내용\n10101\t가상\t"첫 줄.\n둘째 줄."\n');
  assert.deepEqual(rows[1], ['10101', '가상', '첫 줄.\n둘째 줄.']);
  const r = parseSheets([{ name: '붙여넣기', rows }]);
  assert.equal(r.groups[0].rows[0].text, '첫 줄.\n둘째 줄.');
});

test('보안 시험 샘플: __proto__ 시트는 건너뛰고 이유를 알림, 머리글 __proto__는 무시', async () => {
  const { readFileSync } = await import('node:fs');
  const buf = readFileSync(new URL('./samples/보안-시험.xlsx', import.meta.url));
  const r = readWorkbook(XLSX, { name: 'x.xlsx', size: buf.length, buffer: new Uint8Array(buf) });
  assert.match(r.problems[0], /__proto__/);
  assert.equal(r.groups.length, 1);
  assert.deepEqual(r.groups[0].rows.map((x) => x.text), ['=1+1', '+SUM(A1:A2) 학급 회의에 참여함.', '@cmd 토론에 참여함.']);
  assert.equal({}.polluted, undefined);
});

test('나이스에서 내려받은 엑셀: 시트 이름이 달라도 머리글과 영역 구분으로 항목을 정함', () => {
  const sheets = [
    { name: '자율활동관리 특기사항 ', rows: [['영역 구분', '학년도', '학년', '반', '번호', '성명', '학생개인번호', '특기사항'], ['자율·자치활동_특기사항', '2026', '3', '10', '1', '가나다', '2024000001', '회의를 이끎.']] },
    { name: '진로활동관리 특기사항 ', rows: [['영역 구분', '학년도', '학년', '반', '번호', '학생개인번호', '성명', '특기사항', '희망분야'], ['진로활동_특기사항', '2026', '3', '10', '1', '2024000001', '가나다', '탐색함.', '의사']] },
    { name: '요리조리  _특기사항', rows: [['영역 구분', '학년도', '학년', '반', '번호', '동아리활동\n부서명', '학생개인번호', '성명', '특기사항'], ['동아리활동_특기사항', '2026', '3', '1', '3', '요리조리', '2024000011', '라마바', '요리함.']] },
    { name: '행동특성및종합의견', rows: [['영역 구분', '학년도', '학년', '반', '번호', '학생개인번호', '성명', '행동특성 및 종합의견'], ['행동특성및종합의견', '2026', '3', '10', '1', '2024000001', '가나다', '배려함.']] },
    { name: '과학', rows: [['학년도', '학기', '학년', '반/번호', '학생개인번호', '성명', '과목명', '세부능력 및 특기사항'], ['2026', '2', '3', '8/1', '2024000021', '사아자', '과학', '실험함.']] },
  ];
  const r = parseSheets(sheets);
  assert.deepEqual(r.groups.map((g) => g.area), ['autonomy', 'career', 'club', 'behavior', 'subject']);
  assert.equal(r.groups[4].subject, '과학');
});

test('나이스 인쇄용 엑셀: 쪽이 바뀌어 다음 줄로 넘어간 글은 앞 학생 글에 이어 붙이고, 되풀이 머리글은 건너뜀', () => {
  const H = ['과목', '', '학년', '', '학기', '', '번 호', '', '성 명', '', '세부능력 및 특기사항'];
  const rows = [
    ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '2026.12.21.'],
    ['3학년 10반'],
    H,
    ['과학', '', '3', '', '1', '', '1', '', '가나다', '', '실험을 설계함.'],
    ['', '', '', '', '1', '', '2', '', '라마바', '', '탐구 과정에서 모둠의 의견을 모아 결론의 가'],
    ['', '', '', '', '', '', '', '', '', '', '', '', '1', '/', '28', '', '시험중학교'],
    ['3학년 10반'],
    H,
    ['과학', '', '3', '', '', '', '', '', '', '', '치를 설명함.'],
    ['', '', '', '', '1', '', '3', '', '사아자', '', '관찰 기록을 정리함. '],
    H,
    ['과학', '', '3', '', '', '', '', '', '', '', '그래프로 나타냄.'],
  ];
  const r = parseSheets([{ name: 'sheet1', rows }]);
  const g = r.groups[0];
  assert.equal(g.area, 'subject');
  assert.deepEqual(g.rows.map((x) => [x.studentId, x.name, x.text]), [
    ['1', '가나다', '실험을 설계함.'],
    ['2', '라마바', '탐구 과정에서 모둠의 의견을 모아 결론의 가치를 설명함.'],
    ['3', '사아자', '관찰 기록을 정리함. 그래프로 나타냄.'],
  ]);
  assert.equal(g.rows[1].joined, 2);
  assert.equal(g.rows[0].joined, undefined);
  assert.equal(g.joined, 2);
  assert.deepEqual(r.problems, []);
});

test('이어 붙이기는 앞 줄에 학번이나 이름이 있을 때만 (첫 줄이 글만이면 그대로)', () => {
  const r = parseSheets([{ name: '자율', rows: [['학번', '이름', '내용'], ['', '', '글만 있는 줄.'], ['10101', '가상', '회의함.'], ['', '', '이어지는 글.']] }]);
  assert.deepEqual(r.groups[0].rows.map((x) => x.text), ['글만 있는 줄.', '회의함. 이어지는 글.']);
});

test('나이스 인쇄용 행발: 쪽이 바뀌며 번호·이름이 다시 나온 줄은 같은 학생 글에 이어 붙임', () => {
  const H = ['번 호', '성 명', '학년', '', '행동특성 및 종합의견'];
  const rows = [
    ['', '', '', '학교생활기록부 행동특성 및 종합의견'],
    ['3학년 10반'],
    H,
    ['1', '가나다', '3', '', '배려심이 깊음.'],
    ['2', '라마바', '3', '', '친구의 의견을 존중하며 모둠 활동에서 조'],
    ['', '', '', '', '', '', '1', '/', '3', '', '시험중학교'],
    H,
    ['2', '라마바', '', '', '정하는 역할을 맡음.'],
    ['3', '사아자', '3', '', '성실함.'],
  ];
  const g = parseSheets([{ name: 'sheet1', rows }]).groups[0];
  assert.equal(g.area, 'behavior');
  assert.deepEqual(g.rows.map((x) => [x.studentId, x.text]), [['1', '배려심이 깊음.'], ['2', '친구의 의견을 존중하며 모둠 활동에서 조정하는 역할을 맡음.'], ['3', '성실함.']]);
  assert.equal(g.joined, 1);
});

test('나이스 인쇄용 창체: 두 줄 머리글, 학생마다 자율·동아리·진로 줄, 희망분야 줄, 쪽 넘김을 영역별 묶음으로', () => {
  const H1 = ['', '번 호', '성 명', '학년', '창의적체험활동'];
  const H2 = ['', '', '', '', '영역', '', '시간', '', '특기사항'];
  const rows = [
    [], ['', '', '', '학교생활기록부 창의적체험활동상황'], [], ['3학년 10반'],
    H1, H2,
    ['', '1', '가나다', '3', '자율활동', '', '', '', '학급 회의를 이끎.'],
    ['', '', '', '', '동아리활동', '', '', '', '(과학탐구반) 실험을 설계함.'],
    ['', '', '', '', '진로활동', '', '', '', '희망분야', '', '', '', '연구원'],
    ['', '', '', '', '', '', '', '', '진로 탐색 활동에 참여함.'],
    ['', '2', '라마바', '3', '자율활동', '', '', '', '행사를 준비함.'],
    ['', '', '', '', '동아리활동', '', '', '', '(독서반) 책을 읽고 토론하며 생각을 넓'],
    ['', '', '', '', '', '', '', '1', '', '/', '3', '', '', '시험중학교'],
    H1, H2,
    ['', '2', '라마바', '3', '동아리활동', '', '', '', '힘.'],
    ['', '', '', '', '', '', '', '', '(밴드부) 공연을 준비함.'],
    ['', '', '', '', '진로활동', '', '', '', '희망분야', '', '', '', '교사'],
    ['', '', '', '', '', '', '', '', '직업 체험에 참여함.'],
  ];
  const r = parseSheets([{ name: 'sheet1', rows }]);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.groups.map((g) => [g.area, g.sheetName, g.rows.length]), [
    ['autonomy', 'sheet1 · 자율·자치활동', 2],
    ['club', 'sheet1 · 동아리활동', 2],
    ['career', 'sheet1 · 진로활동', 2],
  ]);
  const club = r.groups[1].rows;
  assert.deepEqual(club.map((x) => [x.studentId, x.name, x.text]), [
    ['1', '가나다', '(과학탐구반) 실험을 설계함.'],
    ['2', '라마바', '(독서반) 책을 읽고 토론하며 생각을 넓힘. (밴드부) 공연을 준비함.'],
  ]);
  assert.deepEqual(r.groups[2].rows.map((x) => x.text), ['진로 탐색 활동에 참여함.', '직업 체험에 참여함.']);
  assert.equal(r.groups[1].joined, 2);
});

test('뒤쪽 과목의 표가 한 칸 밀려도(나이스 과세특의 체육·미술) 되풀이된 머리글에서 열을 다시 잡음', () => {
  const T = '세부능력 및 특기사항';
  const { groups, problems } = parseSheets([{ name: 'Sheet1', rows: [
    ['과목', '', '학년', '', '학기', '', '번호', '', '성명', '', T],
    ['국어', '', '1', '', '2', '', '1', '', '가나다', '', '시를 읽음.'],
    ['과목', '', '학년', '', '학기', '', '번호', '', '성명', '', T],
    ['', '', '', '', '', '', '', '', '', '', '감상을 발표함.'],
    ['과목', '학년', '', '학기', '', '번호', '', '성명', '', T],
    ['체육', '1', '', '2', '', '1', '', '가나다', '', '달리기 자세가'],
    ['과목', '학년', '', '학기', '', '번호', '', '성명', '', T],
    ['체육', '1', '', '', '', '', '', '', '', ' 좋아짐.'],
    ['미술', '1', '', '2', '', '2', '', '라마바', '', '색을 섞어 표현함.'],
  ] }]);
  assert.deepEqual(problems, []);
  assert.deepEqual(groups[0].rows.map((r) => [r.studentId, r.name, r.subject, r.text]), [
    ['1', '가나다', '국어', '시를 읽음. 감상을 발표함.'],
    ['1', '가나다', '체육', '달리기 자세가 좋아짐.'],
    ['2', '라마바', '미술', '색을 섞어 표현함.'],
  ]);
});

test('머리글 없이 열이 밀려 읽지 못한 긴 글은 조용히 버리지 않고 알림', () => {
  const { groups, problems } = parseSheets([{ name: 'Sheet1', rows: [
    ['번호', '성명', '특기사항'],
    ['1', '가나다', '발표함.'],
    ['', '', '', '긴 글 '.repeat(20)],
  ] }]);
  assert.equal(groups[0].rows.length, 1);
  assert.match(problems.join(), /읽지 못한 긴 글이 1줄/);
});
