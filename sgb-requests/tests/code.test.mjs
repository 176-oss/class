import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { makeApp, seed, students, OWNER, idToken, makeLogin } from './fake-gas.mjs';

const ready = () => seed(makeApp());
const list = (app) => app.api('list').data.requests;
const create = (app, extra = {}) => app.api('create', { batch: 'abcdef123456', className: '3-1', subject: '국어', students: ['30104'], before: '앞', after: '뒤', ...extra });

test('붙여넣은 명단을 읽어 요청에 쓴다', () => {
  const app = ready();
  const d = app.api('load').data;
  assert.equal(d.subjects.length, 8);
  assert.equal(d.students.length, 16);
  assert.equal(d.requests.length, 3);
  assert.deepEqual(d.students[0], { 반: '3-1', 학번: '30101', 이름: '가나다' });
  const [a, b, c] = d.requests;
  assert.equal(a.before, "' 작은 따옴표");
  assert.equal(a.status, '요청');
  assert.equal(b.after, '=크롬북');
  assert.equal(b.status, '완료');
  assert.equal(b.teacher, '나영어');
  assert.equal(b.name, '고길동');
  assert.equal(c.teacher, '라하나, 마두리, 바세찌');
});

test('명단을 다시 읽어도 요청은 그대로다', () => {
  const app = ready();
  const r = list(app)[0];
  app.api('status', { id: r.id, version: r.version, status: '완료' });
  app.fn.menuSetup();
  assert.equal(list(app).length, 3);
  assert.equal(list(app)[0].status, '완료');
});

test('여러 학생을 한 번에 등록하고, 다시 보내도 두 번 저장하지 않는다', () => {
  const app = ready();
  const first = create(app, { students: ['30104', '30105', '30104'] });
  assert.equal(first.data.requests.length, 2);
  assert.equal(first.data.requests[0].teacher, '가국어');
  const again = create(app, { students: ['30104', '30105'] });
  assert.deepEqual(again.data, first.data);
  assert.equal(list(app).length, 5);
});

test("작은따옴표, =, +, 숫자로 시작하는 글을 그대로 돌려준다", () => {
  const app = ready();
  ["'시작", '=1+1', '+더함', '30104', '1/2', '\u200B\'x'].forEach((text, i) => {
    const r = create(app, { batch: 'abcdef12345' + i, before: text, after: '' });
    assert.equal(r.ok, true);
    assert.equal(list(app).at(-1).before, text);
  });
});

test('먼저 바꾼 사람이 있으면 덮어쓰지 않는다', () => {
  const app = ready();
  const r = create(app).data.requests[0];
  assert.equal(app.api('update', { id: r.id, version: r.version, subject: '국어', before: '새 글', after: '' }).ok, true);
  const late = app.api('update', { id: r.id, version: r.version, subject: '국어', before: '늦은 글', after: '' }, '나영어');
  assert.equal(late.code, 'conflict');
  assert.equal(late.current.before, '새 글');
  assert.equal(list(app).at(-1).before, '새 글');
});

test('삭제해도 남아 있고, 되살릴 수 있고, 기록이 남는다', () => {
  const app = ready();
  let r = create(app).data.requests[0];
  r = app.api('status', { id: r.id, version: r.version, status: '삭제' }, '나영어').data.request;
  assert.equal(r.doneBy, '나영어');
  assert.equal(app.api('update', { id: r.id, version: r.version, subject: '국어', before: 'x', after: '' }).code, 'invalid');
  r = app.api('status', { id: r.id, version: r.version, status: '요청' }).data.request;
  assert.equal(r.status, '요청');
  assert.equal(r.before, '앞');
  assert.deepEqual(app.api('history', { id: r.id }).data.history.map((h) => h.action), ['되돌림', '삭제', '등록']);
});

test('입장 코드와 이름이 없으면 아무것도 주지 않는다', () => {
  const app = ready();
  for (const action of ['load', 'list', 'create', 'update', 'status', 'history']) {
    const r = app.api(action, {}, '가국어', 'WRONG');
    assert.equal(r.code, 'bad_code');
    assert.equal(r.data, undefined);
  }
  assert.equal(app.api('load', {}, '').code, 'invalid');
  assert.equal(app.api('constructor', {}).code, 'bad_request');
  assert.match(app.props.code, /^[2-9A-HJKMNP-Z]{8}$/);
});

test('잘못된 입력은 저장하지 않는다', () => {
  const app = ready();
  assert.equal(create(app, { students: ['30201'] }).code, 'invalid');
  assert.equal(create(app, { students: [] }).code, 'invalid');
  assert.equal(create(app, { subject: '없는 교과' }).code, 'invalid');
  assert.equal(create(app, { before: ' ', after: '' }).code, 'invalid');
  assert.equal(create(app, { before: '가'.repeat(2001) }).code, 'invalid');
  assert.equal(create(app, { batch: '../x' }).code, 'bad_request');
  assert.equal(list(app).length, 3);
});

test('저장이 몰리면 안내하고, 웹앱에서는 메뉴 함수를 부를 수 없다', () => {
  const app = ready();
  app.lockBusy = true;
  assert.equal(create(app).code, 'busy');
  app.lockBusy = false;
  app.uiAllowed = false;
  const code = app.props.code;
  const menus = Object.keys(app.fn).filter((k) => typeof app.fn[k] === 'function' && !k.endsWith('_') && !['doGet', 'api'].includes(k));
  assert.deepEqual(menus.sort(), ['menuAdminCode', 'menuCode', 'menuFormat', 'menuInvite', 'menuRoster', 'menuSetup', 'onOpen']);
  for (const m of menus) assert.throws(() => app.fn[m](), /getUi/);
  assert.equal(app.props.code, code);
});

test('선생님께 알려 줄 주소는 알림 페이지 주소다', () => {
  const { fn } = makeApp();
  const page = 'https://176-oss.github.io/class/sgb-requests/#';
  assert.equal(fn.alertPage_('https://script.google.com/macros/s/AKfy_c-1/exec'), page + 'AKfy_c-1');
  assert.equal(fn.alertPage_('https://script.google.com/a/macros/school.kr/s/AKfy/exec'), page + 'AKfy@school.kr');
  assert.equal(fn.alertPage_('https://script.google.com/macros/s/AKfy/dev'), '');
  assert.equal(fn.alertPage_(null), '');
});

test('설치 전에는 설치하라고 알린다', () => {
  const app = makeApp();
  app.props.code = 'TESTCODE';
  assert.equal(app.api('load').code, 'not_ready');
});

test('요청 탭을 정리해도 값과 열 순서는 그대로이고, 볼 필요 없는 열만 숨긴다', () => {
  const app = makeApp();
  app.fn.menuSetup();
  const sheet = app.sheet('웹앱_요청');
  const before = JSON.stringify(sheet.rows);
  app.fn.menuFormat();
  assert.equal(JSON.stringify(sheet.rows), before);
  assert.deepEqual([...sheet.hidden].map((c) => sheet.rows[0][c - 1]), ['id', '요청자', '버전', '출처']);
  assert.deepEqual(Array.from(sheet.rules, (r) => r.formula), ['=$J2="요청"', '=$J2="완료"', '=$J2="삭제"']);
  assert.equal(sheet.rows[0][9], '상태');
  app.uiAllowed = false;
  assert.throws(() => app.fn.menuFormat());
});

test('관리 기능은 시트 주인의 구글 계정만 쓸 수 있다', () => {
  const app = ready();
  const code = app.props.code;
  for (const email of ['', 'other@example.test']) {
    app.email = email;
    assert.deepEqual(app.api('hello', {}, '', '').data, { admin: false, byCode: false, name: '', login: '' });
    for (const [action, p] of [['adminLoad', {}], ['adminRoster', {}], ['adminSave', { students: [], subjects: [] }], ['adminCode', { code: 'NEWCODE1' }]]) {
      const r = app.api(action, p); // 입장 코드를 알아도 안 된다
      assert.equal(r.code, 'not_admin');
      assert.equal(r.data, undefined);
    }
  }
  assert.equal(app.props.code, code);
  app.email = OWNER.toUpperCase();
  assert.deepEqual(app.api('hello', {}, '', '').data, { admin: true, byCode: false, name: '', login: '' });
  assert.equal(app.api('adminLoad', {}, '', '').data.code, code);
  app.fn.SpreadsheetApp.getActiveSpreadsheet().getOwner = () => null; // 공유 드라이브에는 주인이 없다
  app.email = '';
  assert.equal(app.api('adminLoad').code, 'not_admin');
});

test('담당자가 정한 입장 코드로 바뀌고 이전 코드는 막힌다', () => {
  const app = ready();
  const old = app.props.code;
  app.email = OWNER;
  for (const bad of ['', '12345678', 'ABCDEFGH', 'AB12', 'AB 1234', 'AB-1234', 'A1'.repeat(11)]) {
    assert.equal(app.api('adminCode', { code: bad }).code, 'invalid', bad);
  }
  assert.equal(app.props.code, old);
  assert.equal(app.api('adminCode', { code: ' 옥수수2026a ' }).data.code, '옥수수2026A');
  app.email = '';
  assert.equal(app.api('list', {}, '가국어', old).code, 'bad_code');
  assert.equal(app.api('list', {}, '가국어', '옥수수2026a').ok, true);
  assert.equal(app.api('list', {}, '가국어', '옥수수2026a'.normalize('NFD')).ok, true);
});

test('명단에 잘못된 줄이 있으면 줄 번호를 알리고 아무것도 바꾸지 않는다', () => {
  const app = ready();
  app.email = OWNER;
  const stored = () => JSON.stringify([app.sheet('웹앱_학생').rows, app.sheet('웹앱_교과').rows]);
  const before = stored();
  const wrong = (tab, row, message) => {
    const rows = app.sheet(tab).rows;
    rows.push(row);
    app.fn.menuSetup();
    const text = app.alerts.at(-1)[1];
    assert.match(text, message);
    assert.ok(text.includes(`'${tab}' ${rows.length}행`), text);
    rows.pop();
    assert.equal(stored(), before);
  };
  wrong('학생 명단', ['3101', '짧은이'], /다섯 자리/);
  wrong('학생 명단', ['30001', '반없음'], /다섯 자리/);
  wrong('학생 명단', ['30101', '또나와'], /두 번/);
  wrong('담당교사', ['3-9', '교과', '수학', '가수학'], /학생 명단에 없는 반/);
  wrong('담당교사', ['2026-03-01', '교과', '수학', '가수학'], /읽지 못했거나/); // 3-1이 날짜로 바뀐 경우
  wrong('담당교사', ['3-1, 3-9', '교과', '수학', '가수학'], /학생 명단에 없는 반/);
  wrong('담당교사', ['', '교과', '수학', '가수학'], /읽지 못했거나/);
  wrong('담당교사', ['3-1', '교과', '', '가수학'], /교과가 비어/);
  app.sheet('담당교사').rows[0][3] = '선생님';
  app.fn.menuSetup();
  assert.match(app.alerts.at(-1)[1], /첫 줄에 제목이 없습니다: 담당교사/);
  assert.equal(stored(), before);
});

test('다른 학년을 더 붙여넣고, 제목 줄이나 빈 줄이 섞여도 읽는다', () => {
  const app = ready();
  app.sheet('학생 명단').rows.push(['', ''], ['학번', '이름'], ...students(1, 10).map(([no, n]) => [Number(no), ' ' + n + ' ']));
  app.sheet('담당교사').rows.push(['반', '구분', '교과', '담당교사'], ['1학년 3-02반', '교과', '수학', '가수학'], ['3-1', '교과', '국어', '바국어'], ['1-10', '교과', '도덕', '']);
  app.sheet('학생 명단').rows.push(['11009', '']);
  app.fn.menuSetup();
  const text = app.alerts.at(-1)[1];
  assert.match(text, /반 3개, 학생 24명, 교과·동아리 11줄/);
  assert.match(text, /이름이 없는 번호 1개는 뺐습니다: 11009/);
  assert.match(text, /1줄은 먼저 나온 줄만/);
  assert.match(text, /비어 있는 것이 1줄/);
  const d = app.api('load').data;
  assert.deepEqual(d.students.at(-1), { 반: '1-10', 학번: '11008', 이름: '한유리' });
  assert.deepEqual(d.subjects.filter((x) => x['교과'] === '수학').map((x) => x['반']), ['1-10', '3-2']);
  assert.equal(d.subjects.find((x) => x['반'] === '3-1' && x['교과'] === '국어')['담당교사'], '가국어');
});

test('붙여넣는 탭을 만들 때 읽어 둔 명단을 채우고, 다시 읽어도 같다', () => {
  const app = ready();
  const sorted = () => { const d = app.api('load').data; return [d.students, d.subjects.map((x) => JSON.stringify(x)).sort()]; };
  const before = sorted();
  const drop = () => ['학생 명단', '담당교사'].forEach((n) => app.sheets.splice(app.sheets.indexOf(app.sheet(n)), 1));
  drop();
  app.fn.menuSetup();
  assert.match(app.alerts.at(-1)[1], /탭이 없습니다/);
  app.fn.menuRoster();
  assert.equal(app.sheets.active, '학생 명단');
  assert.deepEqual(app.sheet('담당교사').rows.slice(1).map((r) => r[0]), ['3-1', '3-2', '3학년', '3학년', '3학년']);
  app.fn.menuSetup();
  assert.deepEqual(sorted(), before);
  app.sheet('학생 명단').rows.push(['30209', '새학생']);
  app.fn.menuRoster(); // 이미 있는 탭은 건드리지 않는다
  assert.equal(app.sheet('학생 명단').rows.at(-1)[1], '새학생');

  // 묶으면 담당교사가 달라지는 경우에는 묶지 않는다
  drop();
  app.sheet('웹앱_교과').rows.push(['3-1', '교과', '체육', '갑'], ['3-2', '교과', '체육', '을'], ['3-2', '교과', '체육', '갑']);
  app.fn.menuRoster();
  assert.equal(app.sheet('담당교사').rows.length, 12);
});

test('빈 시트에서 시작할 수 있다', () => {
  const app = makeApp([]);
  app.fn.menuRoster();
  assert.deepEqual(app.sheet('담당교사').rows, [['반', '구분', '교과', '담당교사']]);
  app.fn.menuSetup();
  assert.match(app.alerts.at(-1)[1], /'학생 명단'에 내용이 없/);
});

test('시트 메뉴에서 입장 코드를 정하고 보낼 글을 본다', () => {
  const app = makeApp();
  const last = () => app.alerts.at(-1)[1];
  app.answers = ['옥수수2026'];
  app.fn.menuCode();
  assert.equal(app.props.code, '옥수수2026');
  app.answers = ['1234'];
  app.fn.menuCode();
  assert.match(last(), /글자와 숫자를 섞어/);
  app.answers = [null];
  app.fn.menuCode();
  assert.equal(app.props.code, '옥수수2026');
  for (let i = 0; i < 100; i++) { // 무작위 코드도 규칙에 맞아야 저장된다
    app.answers = [''];
    app.fn.menuCode();
    assert.match(last(), /정했습니다: (?=.*[A-Z])(?=.*\d)[2-9A-HJKMNP-Z]{8}$/);
  }

  app.fn.menuInvite();
  assert.match(last(), /아직 주소가 없습니다/);
  app.url = 'https://script.google.com/macros/s/AKfy_c-1/exec';
  app.fn.menuInvite();
  assert.ok(last().includes('#AKfy_c-1') && last().includes(app.props.code));
});

const LINES = { students: [['30101', '가나다'], ['', ''], ['30201', '고길동']], subjects: [['3학년', '교과', '=수학', '가수학']] };

test('웹앱에서 고친 명단이 시트 탭에 저장되고, 그사이 바뀐 명단은 덮지 않는다', () => {
  const app = ready();
  app.email = OWNER;
  const first = app.api('adminRoster').data;
  assert.equal(first.students.length, 16);
  assert.deepEqual(first.subjects[3], ['3-1, 3-2', '스포츠클럽', '(3-2) 요가-B', '다체육']);
  app.sheet('학생 명단').rows.forEach((r, i) => { r[2] = i ? '메모' : '비고'; }); // 담당자가 더 적은 열은 남긴다
  const r = app.api('adminSave', { ...LINES, stamp: first.stamp });
  assert.match(r.data.message, /반 2개, 학생 2명, 교과·동아리 2줄/);
  assert.deepEqual(r.data.roster.subjects, LINES.subjects); // = 로 시작해도 그대로
  assert.deepEqual(app.sheet('학생 명단').rows.slice(0, 4), [['학번', '이름', '비고'], ['30101', '가나다', '메모'], ['30201', '고길동', '메모'], ['', '', '메모']]);
  assert.equal(list(app).length, 3); // 요청은 그대로
  assert.equal(app.api('adminSave', { ...LINES, stamp: first.stamp }).code, 'conflict');
  assert.equal(app.api('adminSave', { ...LINES, stamp: r.data.roster.stamp }).ok, true);
});

test('웹앱에서 보낸 잘못된 명단은 저장하지 않는다', () => {
  const app = ready();
  app.email = OWNER;
  const { stamp } = app.api('adminRoster').data;
  const bad = (change) => app.api('adminSave', { ...LINES, stamp, ...change });
  assert.match(bad({ students: [['30101', '가'], ['', ''], ['1', '나']] }).message, /학생 명단 3번째 줄: 학번/);
  assert.match(bad({ subjects: [['3-9', '', '국어', '가']] }).message, /담당교사 1번째 줄: 반/);
  assert.equal(bad({ students: [] }).code, 'invalid');
  assert.equal(bad({ students: 'x' }).code, 'bad_request');
  assert.equal(bad({ students: [['30101', '가'.repeat(201)]] }).code, 'invalid');
  assert.equal(bad({ students: Array(3001).fill(['30101', '가']) }).code, 'invalid');
  assert.equal(app.api('adminRoster').data.stamp, stamp);
});

test('담당자 코드로도 관리할 수 있고, 만들기 전이나 틀린 코드로는 안 된다', () => {
  const app = ready();
  const as = (admin, action = 'adminLoad') => JSON.parse(JSON.stringify(app.fn.api(action, { admin }, {})));
  for (const x of ['', undefined, null, 'undefined', app.props.code]) assert.equal(as(x).code, 'not_admin');
  app.fn.menuAdminCode();
  const code = app.props.adminCode;
  assert.match(code, /^[2-9A-HJKMNP-Z]{12}$/);
  assert.deepEqual(as('', 'hello').data, { admin: false, byCode: true, name: '', login: '' });
  assert.equal(as(code.toLowerCase()).ok, true);
  for (const x of ['', code.slice(1), app.props.code]) assert.equal(as(x).code, 'not_admin');
  app.fn.menuAdminCode();
  assert.equal(as(code).code, 'not_admin');
});

const html = readFileSync(new URL('../gas/Index.html', import.meta.url), 'utf8');
const findRoster = new Function(html.split('// ---------- 파일에서 명단 찾기 (')[1].split('// ---------- 파일에서 명단 찾기 끝')[0].replace(/^.*\n/, '') + 'return findRoster;')();

test('파일의 여러 가지 제목 모양에서 명단을 찾는다', () => {
  const at = (key, rows, name = 'Sheet1') => findRoster(key, [{ name, rows }]);
  assert.deepEqual(at('students', [['3학년 명렬표'], [], ['순', '학 번', '성명'], ['1', '30101', '가나다'], ['', '합계', '1']]).rows, [['30101', '가나다']]);
  assert.deepEqual(at('students', [['학년', '반', '번호', '성명'], ['1', '2', '3', '가나다'], ['', '', '4', '고길동'], ['', '10', '1', '김철수']]).rows,
    [['10203', '가나다'], ['10204', '고길동'], ['11001', '김철수']]);
  assert.deepEqual(at('subjects', [['학년', '반', '과목', '담당 교사'], ['1', '1, 2', '국어', '가국어'], ['', '', '영어', '나영어'], ['2', '전체', '수학', '다수학'], ['3', '3-1', '도덕', '라도덕']]).rows,
    [['1-1, 1-2', '', '국어', '가국어'], ['1-1, 1-2', '', '영어', '나영어'], ['2학년', '', '수학', '다수학'], ['3-1', '', '도덕', '라도덕']]);
  assert.deepEqual(at('subjects', [['반', '교과', '담당교사'], ['03월 01일', '국어', '가'], ['12-Mar', '국어', '나'], ['3학년', '수학', '다']]).rows.map((r) => r[0]), ['3-1', '3-12', '3학년']);
  assert.deepEqual(at('students', [['이름만'], ['가나다']]), { rows: [], found: false });
  assert.deepEqual(at('students', [['학번', '이름']]), { rows: [], found: true });
});

test("예전 '생기부 수정요청' 파일에서는 오른쪽 표만 읽고 같은 교과를 묶는다", () => {
  const tab = (name, no) => ({ name, rows: [[], ['', '순', '교과', '담당교사', '학번', '이름', '수정전', '수정후', '완료', '', '', '교과', '담당교사', '입력여부', '', '순', '학번', '이름'],
    ['', '1', '국어', '가국어', '99999', '요청칸', '앞', '뒤', '', '', '교과', '국어', '가국어', '', '', '1', no, '가나다'],
    ['', '2', '', '', '', '', '', '', '', '', '동아리', '독서반', '나영어', '', '', '', '', '']] });
  const sheets = [tab('사용법&취합표', '1'), tab('1-1', '10101'), tab('1-2', '10201'), tab('예시', '20901')];
  assert.deepEqual(findRoster('students', sheets).rows, [['10101', '가나다'], ['10201', '가나다']]);
  assert.deepEqual(findRoster('subjects', sheets).rows, [['1-1, 1-2', '교과', '국어', '가국어'], ['1-1, 1-2', '동아리', '독서반', '나영어']]);
});

const TEACHER = 'teacher@example.test';
const at = (app, email, room, action, payload, auth = {}) => { app.email = email; return JSON.parse(JSON.stringify(app.fn.api(action, { room, ...auth }, payload))); };

const GMAIL = 'someone@gmail.test';
// 로그인용 웹앱에서 시트를 만들고 본 웹앱에 등록하는 데까지. 구글은 본 웹앱에 접속 계정을 알려 주지 않는다('').
function begin(app, login, email, name) {
  const book = login.make(email, name);
  assert.equal(book.ok, true, book.message);
  const d = at(app, '', '', 'start', book).data;
  return { id: d.made.id, session: d.session, book: book.book, sent: book };
}

test('학교용: 담당자가 시작하면 시트가 생기고 명단, 코드, 요청까지 이어진다', () => {
  const app = makeApp([], true);
  const login = makeLogin(app);
  assert.deepEqual(at(app, '', '', 'hello').data, { start: true, email: '', login: 'https://176-oss.github.io/class/sgb-requests/#start', rooms: [] });
  const made = begin(app, login, TEACHER, '3학년');
  assert.match(made.id, /^[2-9A-HJKMNP-Z]{12}$/);
  assert.equal(app.books.book0.owner, TEACHER);
  assert.deepEqual(app.books.book0.editors, [OWNER]);
  assert.deepEqual(app.books.book0.map((s) => s.name), ['학생 명단', '담당교사']);
  const roster = at(app, TEACHER, made.id, 'adminRoster').data;
  assert.deepEqual([roster.students, roster.subjects], [[], []]);
  assert.equal(at(app, TEACHER, made.id, 'adminSave', { ...LINES, stamp: roster.stamp }).ok, true);
  assert.ok(app.books.book0.flatMap((s) => s.protections).every((p) => p.warningOnly)); // 넘긴 뒤에도 웹앱이 쓸 수 있어야 한다
  app.url = 'https://script.google.com/a/macros/example.test/s/' + 'x'.repeat(30) + '/exec';
  const admin = at(app, TEACHER, made.id, 'adminCode', { code: 'saegibu7' }).data;
  assert.ok(admin.invite.includes('#' + 'x'.repeat(30) + '/' + made.id + '\n'), admin.invite);
  const auth = { code: 'SAEGIBU7', name: '가수학' };
  assert.equal(at(app, '', made.id, 'create', { batch: 'abcdefabcdef', className: '3-1', subject: '=수학', students: ['30101'], before: '가', after: '나' }, auth).ok, true);
  assert.equal(at(app, '', made.id, 'list', {}, auth).data.requests.length, 1);
  assert.deepEqual(at(app, TEACHER, '', 'hello').data.rooms.map((r) => [r.id, r.name]), [[made.id, '3학년']]);
});

test('학교용: 방끼리 섞이지 않고, 남의 방은 관리할 수 없다', () => {
  const app = makeApp([], true);
  const login = makeLogin(app);
  const a = begin(app, login, TEACHER, '가').id;
  const b = begin(app, login, OWNER, '나').id;
  at(app, TEACHER, a, 'adminCode', { code: 'AAAAAA1' });
  at(app, OWNER, b, 'adminCode', { code: 'BBBBBB2' });
  assert.equal(at(app, TEACHER, a, 'hello').data.admin, true);
  assert.equal(at(app, TEACHER, b, 'hello').data.admin, false);
  for (const who of [OWNER, '', 'x@other.test']) {
    for (const action of ['adminLoad', 'adminRoster', 'adminSave', 'adminCode']) assert.equal(at(app, who, a, action, { code: 'HACKED1' }).code, 'not_admin', who + action);
  }
  assert.equal(at(app, '', a, 'list', {}, { code: 'BBBBBB2', name: '가' }).code, 'bad_code');
  assert.equal(at(app, '', b, 'list', {}, { code: 'AAAAAA1', name: '가' }).code, 'bad_code');
  assert.equal(at(app, TEACHER, '', 'adminLoad').code, 'not_admin');
  assert.deepEqual(at(app, TEACHER, '', 'hello').data.rooms.map((r) => r.id), [a]);
  for (const id of ['ZZZZZZZZZZZZ', '__proto__', 'code', a.toLowerCase()]) assert.equal(at(app, TEACHER, id, 'hello').code, 'no_room', id);
  assert.notEqual(at(app, '', '', 'list', {}, { code: '', name: '가' }).ok, true);
  delete app.books.book0;
  assert.equal(at(app, TEACHER, a, 'adminLoad').code, 'no_book');
});

test('학교용: 개인 구글 계정으로도 시작하고 관리할 수 있다', () => {
  const app = makeApp([], true);
  const login = makeLogin(app);
  const made = begin(app, login, GMAIL, '3학년');
  const auth = { session: made.session };
  assert.equal(app.books[made.book].owner, GMAIL);
  assert.deepEqual(at(app, '', '', 'hello', {}, auth).data.rooms.map((r) => r.id), [made.id]);
  assert.equal(at(app, '', made.id, 'hello', {}, auth).data.admin, true);
  const { stamp } = at(app, '', made.id, 'adminRoster', {}, auth).data;
  assert.equal(at(app, '', made.id, 'adminSave', { ...LINES, stamp }, auth).ok, true);
  assert.equal(at(app, '', made.id, 'adminCode', { code: 'GMAIL77' }, auth).data.code, 'GMAIL77');
  // 로그인하지 않았거나 다른 사람으로 로그인했으면 관리할 수 없고, 로그인하는 주소를 알려 준다
  const other = begin(app, login, 'other@gmail.test', '1학년');
  for (const session of ['', other.session, made.session.slice(1), '__proto__']) {
    assert.equal(at(app, '', made.id, 'adminRoster', {}, { session }).code, 'not_admin');
    assert.equal(at(app, '', made.id, 'hello', {}, { session }).data.admin, false);
  }
  assert.match(at(app, '', made.id, 'hello').data.login, new RegExp('#start/' + made.id + '$'));
  app.cache = {}; // 로그인한 지 오래되었다
  assert.match(at(app, '', made.id, 'adminLoad', {}, auth).message, /로그인을 다시/);
  const again = at(app, '', '', 'start', { token: idToken(GMAIL.toUpperCase()) }).data;
  assert.equal(again.made, null);
  assert.deepEqual(again.rooms.map((r) => r.id), [made.id]);
});

test('학교용: 구글이 서명하지 않았거나 다른 앱의 확인증은 받지 않는다', () => {
  const app = makeApp([], true);
  const bad = [undefined, '', 'a.b', 'x'.repeat(6000), idToken(TEACHER, {}, 'fake'), idToken(TEACHER, { aud: 'other' }), idToken(TEACHER, { iss: 'https://evil.test' }),
    idToken(TEACHER, { exp: '1000' }), idToken(TEACHER, { exp: undefined }), idToken(TEACHER, { email_verified: 'false' }), idToken('')];
  for (const token of bad) assert.equal(at(app, '', '', 'start', { token }).code, 'bad_login', String(token).slice(0, 40));
  assert.deepEqual([app.cache, app.props], [{}, {}]);
});

test('학교용: 남의 시트는 등록할 수 없고, 같은 시트를 다시 보내도 방은 하나다', () => {
  const app = makeApp([], true);
  const login = makeLogin(app);
  const made = begin(app, login, TEACHER, '가');
  assert.equal(at(app, '', '', 'start', made.sent).data.made.id, made.id);
  assert.equal(at(app, '', '', 'start', { token: idToken(GMAIL), book: made.book, name: '가로채기' }).code, 'not_admin');
  assert.equal(at(app, '', '', 'start', { token: idToken(GMAIL), book: 'nope', name: '가' }).code, 'no_book');
  assert.equal(at(app, '', '', 'start', { token: idToken(GMAIL), book: made.book, name: ' ' }).code, 'invalid');
  assert.equal(Object.keys(app.props).filter((k) => k.startsWith('room:')).length, 1);
});

test('로그인용 웹앱: 공유가 막히면 시트를 휴지통에 넣고 알리며, 설치값은 바뀌지 않는다', () => {
  const app = makeApp([], true);
  const login = makeLogin(app);
  assert.match(app.logged, /client$/);
  app.visitor = GMAIL;
  login.fn.install(); // 접속한 사람이 불러도 편집자로 넣을 계정은 그대로다
  assert.equal(login.props.host, OWNER);
  assert.equal(login.make(GMAIL, ' ').ok, false);
  app.canShare = false;
  assert.match(login.make(GMAIL, '가').message, /공유하지 못했습니다/);
  assert.equal(app.books.book0.trashed, true);
  app.noDrive = true;
  assert.match(login.make(GMAIL, '가').message, /만들지 못했습니다/);
});
