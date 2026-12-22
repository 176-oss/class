import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from './fake-gas.mjs';

const ready = () => { const app = makeApp(); app.fn.menuSetup(); return app; };
const list = (app) => app.api('list').data.requests;
const create = (app, extra = {}) => app.api('create', { batch: 'abcdef123456', className: '3-1', subject: '국어', students: ['30104'], before: '앞', after: '뒤', ...extra });

test('반 시트의 명단과 요청을 읽는다 (예시 시트는 뺀다)', () => {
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
  assert.equal(b.teacher, '나영어'); // 수식이 깨져 비어 있어도 표에서 채운다
  assert.equal(b.name, '고길동');
  assert.equal(c.teacher, '라하나, 마두리, 바세찌');
});

test('다시 읽어도 요청이 두 번 들어오거나 웹앱에서 고친 것이 되돌아가지 않는다', () => {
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
  assert.deepEqual(menus.sort(), ['menuFormat', 'menuLockClassSheets', 'menuNewCode', 'menuSetup', 'menuShowCode', 'menuUnlockClassSheets', 'onOpen']);
  for (const m of menus) assert.throws(() => app.fn[m](), /getUi/);
  assert.equal(app.props.code, code);
});

test('반 시트 잠금은 한 번만 걸리고 풀 수 있다', () => {
  const app = ready();
  app.fn.menuLockClassSheets();
  app.fn.menuLockClassSheets();
  assert.equal(app.sheet('3-1').protections.length, 1);
  assert.equal(app.sheet('예시').protections.length, 0);
  assert.equal(app.sheet('웹앱_요청').protections.length, 1);
  app.fn.menuUnlockClassSheets();
  assert.equal(app.sheet('3-1').protections.length, 0);
  assert.equal(app.sheet('웹앱_요청').protections.length, 1);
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
