/** @OnlyCurrentDoc */
// 생기부 수정요청 웹앱 (구글 시트에 붙는 Apps Script)
//
// 시트는 저장소로만 쓴다. 선생님들은 웹앱 화면에서 한 건씩 등록하고 완료한다.
// 이름이 _로 끝나지 않는 함수는 웹앱을 연 사람이 직접 부를 수 있다. 그래서
//  - 웹앱용 입구는 doGet, api 두 개뿐이고 api는 늘 입장 코드를 확인한다.
//  - 메뉴 함수는 첫 줄에서 SpreadsheetApp.getUi()를 부른다. 웹앱에서는 이 호출이 실패하므로 실행되지 않는다.

const SHEET = { requests: '웹앱_요청', log: '웹앱_기록', subjects: '웹앱_교과', students: '웹앱_학생' };
const COLUMNS = {
  requests: ['id', '반', '구분', '교과', '담당교사', '학번', '이름', '수정전', '수정후', '상태', '요청자', '요청시각', '처리자', '처리시각', '버전', '출처'],
  log: ['시각', '요청id', '동작', '한 사람', '접속 계정', '바꾸기 전', '바꾼 뒤'],
  subjects: ['반', '구분', '교과', '담당교사'],
  students: ['반', '학번', '이름'],
};
const STATUS = { open: '요청', done: '완료', deleted: '삭제' };
const CLASS_SHEET = /^\d+-\d+$/;
const LOCK_NOTE = '생기부 수정요청 웹앱: 반 시트 잠금';
const MAX_TEXT = 2000;
const MAX_NAME = 20;
const MAX_STUDENTS = 50;
const GUARD = '\u200B';
const ALERT_PAGE = 'https://176-oss.github.io/class/sgb-requests/';

// ---------- 메뉴 (시트 주인이 쓰는 것) ----------

function onOpen() {
  SpreadsheetApp.getUi().createMenu('수정요청 웹앱')
    .addItem('1. 처음 설치 / 반 시트 다시 읽기', 'menuSetup')
    .addItem('2. 입장 코드와 주소 보기', 'menuShowCode')
    .addSeparator()
    .addItem('요청 탭 보기 좋게 정리', 'menuFormat')
    .addItem('반 시트 잠그기', 'menuLockClassSheets')
    .addItem('반 시트 잠금 풀기', 'menuUnlockClassSheets')
    .addItem('입장 코드 새로 만들기', 'menuNewCode')
    .addToUi();
}

function menuSetup() {
  const ui = SpreadsheetApp.getUi();
  const r = withLock_(setup_);
  const lines = [
    '반 ' + r.classes + '개, 교과·동아리 ' + r.subjects + '줄, 학생 ' + r.students + '명을 읽었습니다.',
    '반 시트에 있던 요청 ' + r.imported + '건을 새로 가져왔습니다.',
  ];
  if (r.skipped.length) lines.push('형식이 달라 읽지 못한 시트: ' + r.skipped.join(', '));
  lines.push('', '입장 코드: ' + getCode_());
  ui.alert('설치했습니다', lines.join('\n'), ui.ButtonSet.OK);
}

function menuShowCode() {
  const ui = SpreadsheetApp.getUi();
  const page = alertPage_(ScriptApp.getService().getUrl());
  ui.alert('입장 코드와 주소', '입장 코드: ' + getCode_() + '\n\n'
    + (page ? '주소: ' + page : '주소는 웹 앱으로 배포한 뒤에 나옵니다.') + '\n\n선생님들께만 알려 주세요.', ui.ButtonSet.OK);
}

function menuNewCode() {
  const ui = SpreadsheetApp.getUi();
  const answer = ui.alert('입장 코드 새로 만들기', '지금 코드는 바로 쓸 수 없게 됩니다. 선생님들이 새 코드를 다시 넣어야 합니다. 계속할까요?', ui.ButtonSet.OK_CANCEL);
  if (answer !== ui.Button.OK) return;
  PropertiesService.getScriptProperties().setProperty('code', newCode_());
  menuShowCode();
}

function menuFormat() {
  const ui = SpreadsheetApp.getUi();
  withLock_(formatRequests_);
  ui.alert("'" + SHEET.requests + "' 탭을 정리했습니다.");
}

function menuLockClassSheets() {
  const ui = SpreadsheetApp.getUi();
  const answer = ui.alert('반 시트 잠그기', '반 시트를 시트 주인만 고칠 수 있게 잠급니다. 다른 선생님은 웹앱에서만 입력하게 됩니다. 계속할까요?', ui.ButtonSet.OK_CANCEL);
  if (answer !== ui.Button.OK) return;
  const sheets = classSheets_();
  sheets.forEach(function (sheet) {
    const already = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET)
      .some(function (p) { return p.getDescription() === LOCK_NOTE; });
    if (!already) protect_(sheet, LOCK_NOTE);
  });
  ui.alert('반 시트 ' + sheets.length + '개를 잠갔습니다.');
}

function menuUnlockClassSheets() {
  const ui = SpreadsheetApp.getUi();
  let count = 0;
  classSheets_().forEach(function (sheet) {
    sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach(function (p) {
      if (p.getDescription() === LOCK_NOTE) { p.remove(); count += 1; }
    });
  });
  ui.alert('반 시트 ' + count + '개의 잠금을 풀었습니다.');
}

// ---------- 설치: 반 시트 읽기 ----------

function setup_() {
  Object.keys(SHEET).forEach(function (key) { ensureSheet_(key); });
  const subjects = [];
  const students = [];
  const found = [];
  const skipped = [];
  let classes = 0;
  classSheets_().forEach(function (sheet) {
    const parsed = parseClassSheet_(sheet.getName(), sheet.getDataRange().getDisplayValues());
    if (!parsed) { skipped.push(sheet.getName()); return; }
    classes += 1;
    parsed.subjects.forEach(function (s) { subjects.push(s); });
    parsed.students.forEach(function (s) { students.push(s); });
    parsed.requests.forEach(function (r) { found.push(r); });
  });
  if (!classes) throw new Error("'3-1'처럼 이름 붙인 반 시트를 찾지 못했습니다.");
  replaceRows_('subjects', subjects);
  replaceRows_('students', students);

  // 이미 가져온 줄(출처가 같은 줄)은 다시 가져오지 않는다. 웹앱에서 고친 내용을 덮어쓰지 않기 위해서다.
  const known = {};
  readRows_('requests').forEach(function (r) { if (r['출처']) known[r['출처']] = true; });
  const fresh = found.filter(function (r) { return !known[r['출처']]; });
  const now = now_();
  fresh.forEach(function (r) {
    r.id = Utilities.getUuid();
    r['요청시각'] = now;
    r['버전'] = '1';
  });
  appendRows_('requests', fresh);
  appendRows_('log', fresh.map(function (r) { return logRow_(now, r.id, '시트에서 가져옴', '', null, r); }));
  formatRequests_();
  getCode_();
  return { classes: classes, subjects: subjects.length, students: students.length, imported: fresh.length, skipped: skipped };
}

// 머리글 이름으로 열을 찾는다. 한 줄에 요청 표, 교과 표, 학생 표가 왼쪽부터 나란히 있다.
function parseClassSheet_(className, values) {
  const clean = function (v) { return String(v == null ? '' : v).replace(/\s+/g, ''); };
  let top = -1;
  let head = null;
  for (let i = 0; i < values.length && top < 0; i++) {
    const row = values[i].map(clean);
    if (row.indexOf('수정전') >= 0 && row.indexOf('수정후') >= 0) { top = i; head = row; }
  }
  if (top < 0) return null;
  const after = head.indexOf('수정후');
  const col = {
    subject: head.indexOf('교과'), teacher: head.indexOf('담당교사'), no: head.indexOf('학번'), name: head.indexOf('이름'),
    before: head.indexOf('수정전'), after: after, done: after + 1,
    subject2: head.indexOf('교과', after + 1),
  };
  col.teacher2 = head.indexOf('담당교사', col.subject2 + 1);
  col.no2 = head.indexOf('학번', after + 1);
  col.name2 = head.indexOf('이름', col.no2 + 1);
  if (Object.keys(col).some(function (k) { return col[k] < 0; })) return null;

  const cell = function (row, c) { return String(row[c] == null ? '' : row[c]).trim(); };
  const subjects = [];
  const students = [];
  const requests = [];
  const body = values.slice(top + 1);
  body.forEach(function (row) {
    if (cell(row, col.subject2)) {
      subjects.push({ '반': className, '구분': cell(row, col.subject2 - 1), '교과': cell(row, col.subject2), '담당교사': cell(row, col.teacher2) });
    }
    if (/^\d+$/.test(cell(row, col.no2))) {
      students.push({ '반': className, '학번': cell(row, col.no2), '이름': cell(row, col.name2) });
    }
  });
  body.forEach(function (row, i) {
    const subject = cell(row, col.subject);
    const no = cell(row, col.no);
    const before = cell(row, col.before);
    const after2 = cell(row, col.after);
    if (!subject && !no && !before && !after2) return;
    const s = subjects.filter(function (x) { return x['교과'] === subject; })[0];
    const st = students.filter(function (x) { return x['학번'] === no; })[0];
    const done = cell(row, col.done).indexOf('완료') === 0;
    requests.push({
      '반': className, '구분': s ? s['구분'] : '', '교과': subject,
      '담당교사': s ? s['담당교사'] : cell(row, col.teacher),
      '학번': no, '이름': st ? st['이름'] : cell(row, col.name),
      '수정전': before, '수정후': after2, '상태': done ? STATUS.done : STATUS.open,
      '요청자': '', '처리자': '', '처리시각': '', '출처': className + '!' + (top + 2 + i),
    });
  });
  return { subjects: subjects, students: students, requests: requests };
}

// ---------- 웹앱 ----------

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('생기부 수정요청')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL); // 알림 페이지(ALERT_PAGE) 안에서 열리게 한다
}

// 웹앱 주소를 담은 알림 페이지 주소. #뒤는 서버로 보내지지 않는다.
function alertPage_(url) {
  const m = /^https:\/\/script\.google\.com\/(?:a\/macros\/([\w.-]+)|a\/([\w.-]+)\/macros|macros)\/s\/([\w-]+)\/exec$/.exec(url || '');
  if (!m) return '';
  const domain = m[1] || m[2];
  return ALERT_PAGE + '#' + m[3] + (domain ? '@' + domain : '');
}

// 화면이 부르는 하나뿐인 입구. 오류도 값으로 돌려준다.
function api(action, auth, payload) {
  try {
    const actions = { load: apiLoad_, list: apiList_, create: apiCreate_, update: apiUpdate_, status: apiStatus_, history: apiHistory_ };
    if (!Object.prototype.hasOwnProperty.call(actions, action)) throw fail_('bad_request', '알 수 없는 요청입니다.');
    const a = auth || {};
    if (String(a.code || '').trim().toUpperCase() !== getCode_()) throw fail_('bad_code', '입장 코드가 맞지 않습니다.');
    const who = text_(a.name, '이름', MAX_NAME, true);
    return { ok: true, data: actions[action](payload || {}, who) };
  } catch (e) {
    if (e && e.code) return { ok: false, code: e.code, message: e.message, current: e.current || null };
    console.error(e && e.stack ? e.stack : e);
    return { ok: false, code: 'server', message: '저장소에서 오류가 났습니다. 잠시 뒤 다시 해 보세요.' };
  }
}

function apiLoad_() {
  return { subjects: readRows_('subjects'), students: readRows_('students'), requests: apiList_().requests, url: alertPage_(ScriptApp.getService().getUrl()) };
}

function apiList_() {
  return { requests: readRows_('requests').map(public_), at: now_() };
}

// 같은 수정을 학생 여러 명에게 한 번에 등록한다. batch는 화면이 만든 값으로, 다시 보내도 두 번 저장되지 않게 한다.
function apiCreate_(p, who) {
  const batch = String(p.batch || '');
  if (!/^[a-z0-9]{12,40}$/.test(batch)) throw fail_('bad_request', '요청 번호가 올바르지 않습니다.');
  const numbers = Array.isArray(p.students) ? p.students.map(String) : [];
  if (!numbers.length) throw fail_('invalid', '학생을 한 명 이상 고르세요.');
  if (numbers.length > MAX_STUDENTS) throw fail_('invalid', '한 번에 ' + MAX_STUDENTS + '명까지 등록할 수 있습니다.');
  const texts = requestTexts_(p);
  return withLock_(function () {
    const subject = findSubject_(p.className, p.subject);
    const roster = readRows_('students').filter(function (s) { return s['반'] === subject['반']; });
    const existing = {};
    readRows_('requests').forEach(function (r) { existing[r.id] = r; });
    const now = now_();
    const result = [];
    const fresh = [];
    numbers.filter(function (n, i) { return numbers.indexOf(n) === i; }).forEach(function (no) {
      const student = roster.filter(function (s) { return s['학번'] === no; })[0];
      if (!student) throw fail_('invalid', '학번 ' + no + ' 학생이 ' + subject['반'] + '반 명단에 없습니다.');
      const id = batch + '-' + no;
      if (existing[id]) { result.push(existing[id]); return; }
      const r = {
        id: id, '반': subject['반'], '구분': subject['구분'], '교과': subject['교과'], '담당교사': subject['담당교사'],
        '학번': no, '이름': student['이름'], '수정전': texts.before, '수정후': texts.after, '상태': STATUS.open,
        '요청자': who, '요청시각': now, '처리자': '', '처리시각': '', '버전': '1', '출처': '',
      };
      fresh.push(r);
      result.push(r);
    });
    appendRows_('log', fresh.map(function (r) { return logRow_(now, r.id, '등록', who, null, r); }));
    appendRows_('requests', fresh);
    return { requests: result.map(public_) };
  });
}

function apiUpdate_(p, who) {
  const texts = requestTexts_(p);
  return change_(p, who, '내용 고침', function (r) {
    if (r['상태'] !== STATUS.open) throw fail_('invalid', '완료했거나 삭제한 요청은 고칠 수 없습니다. 먼저 되돌리세요.');
    const subject = findSubject_(r['반'], p.subject);
    r['구분'] = subject['구분'];
    r['교과'] = subject['교과'];
    r['담당교사'] = subject['담당교사'];
    r['수정전'] = texts.before;
    r['수정후'] = texts.after;
  });
}

function apiStatus_(p, who) {
  const names = {};
  names[STATUS.open] = '되돌림';
  names[STATUS.done] = '완료';
  names[STATUS.deleted] = '삭제';
  if (!Object.prototype.hasOwnProperty.call(names, p.status)) throw fail_('bad_request', '알 수 없는 상태입니다.');
  return change_(p, who, names[p.status], function (r) {
    r['상태'] = p.status;
    r['처리자'] = p.status === STATUS.open ? '' : who;
    r['처리시각'] = p.status === STATUS.open ? '' : now_();
  });
}

function apiHistory_(p) {
  const id = String(p.id || '');
  const rows = readRows_('log').filter(function (r) { return r['요청id'] === id; });
  return {
    history: rows.map(function (r) {
      return { at: r['시각'], action: r['동작'], who: r['한 사람'], before: parse_(r['바꾸기 전']), after: parse_(r['바꾼 뒤']) };
    }).reverse(),
  };
}

// 한 건을 고친다. 화면이 본 버전과 지금 버전이 다르면 덮어쓰지 않고 지금 내용을 돌려준다.
function change_(p, who, action, edit) {
  return withLock_(function () {
    const sheet = ensureSheet_('requests');
    const rows = readRows_('requests');
    const index = rows.findIndex(function (r) { return r.id === String(p.id || ''); });
    if (index < 0) throw fail_('not_found', '요청을 찾지 못했습니다.');
    const before = rows[index];
    if (String(p.version) !== before['버전']) {
      throw fail_('conflict', '다른 선생님이 먼저 바꾼 요청입니다. 바뀐 내용을 확인한 뒤 다시 하세요.', public_(before));
    }
    const after = Object.assign({}, before);
    edit(after);
    after['버전'] = String(Number(before['버전']) + 1);
    appendRows_('log', [logRow_(now_(), after.id, action, who, before, after)]);
    writeRow_(sheet, index + 2, 'requests', after);
    return { request: public_(after) };
  });
}

function findSubject_(className, subject) {
  const s = readRows_('subjects').filter(function (x) { return x['반'] === String(className) && x['교과'] === String(subject); })[0];
  if (!s) throw fail_('invalid', '교과·동아리를 고르세요.');
  return s;
}

function requestTexts_(p) {
  const before = text_(p.before, '수정 전', MAX_TEXT, false);
  const after = text_(p.after, '수정 후', MAX_TEXT, false);
  if (!before && !after) throw fail_('invalid', '수정 전이나 수정 후 내용을 적으세요.');
  return { before: before, after: after };
}

function text_(value, label, max, required) {
  const t = String(value == null ? '' : value).replace(/\r\n?/g, '\n').trim();
  if (required && !t) throw fail_('invalid', label + '을 적으세요.');
  if (t.length > max) throw fail_('invalid', label + '은 ' + max + '자까지 적을 수 있습니다.');
  return t;
}

function public_(r) {
  return {
    id: r.id, className: r['반'], kind: r['구분'], subject: r['교과'], teacher: r['담당교사'], no: r['학번'], name: r['이름'],
    before: r['수정전'], after: r['수정후'], status: r['상태'], by: r['요청자'], at: r['요청시각'],
    doneBy: r['처리자'], doneAt: r['처리시각'], version: r['버전'],
  };
}

function fail_(code, message, current) {
  const e = new Error(message);
  e.code = code;
  e.current = current;
  return e;
}

// ---------- 저장소 ----------

function withLock_(work) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw fail_('busy', '지금 저장하는 사람이 많습니다. 잠시 뒤 다시 해 보세요.');
  try {
    const result = work();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

function classSheets_() {
  return SpreadsheetApp.getActiveSpreadsheet().getSheets().filter(function (s) { return CLASS_SHEET.test(s.getName()); });
}

function ensureSheet_(key) {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = book.getSheetByName(SHEET[key]);
  if (sheet) return sheet;
  sheet = book.insertSheet(SHEET[key], book.getSheets().length);
  const range = sheet.getRange(1, 1, 1, COLUMNS[key].length);
  range.setValues([COLUMNS[key]]);
  range.setFontWeight('bold');
  sheet.setFrozenRows(1);
  protect_(sheet, '생기부 수정요청 웹앱 저장소: 직접 고치지 마세요');
  return sheet;
}

// 사람이 읽기 좋게 모양만 바꾼다. 열 순서와 값은 웹앱이 쓰므로 그대로 두고, 볼 필요 없는 열은 숨긴다.
function formatRequests_() {
  const sheet = ensureSheet_('requests');
  const columns = COLUMNS.requests;
  const widths = { '반': 55, '구분': 85, '교과': 140, '담당교사': 100, '학번': 65, '이름': 75, '수정전': 330, '수정후': 330, '상태': 60, '요청시각': 125, '처리자': 75, '처리시각': 125 };
  columns.forEach(function (c, i) {
    if (widths[c]) sheet.setColumnWidth(i + 1, widths[c]);
    else sheet.hideColumns(i + 1); // id, 요청자, 버전, 출처
  });
  const rows = sheet.getMaxRows();
  sheet.getRange(1, 1, rows, columns.length).setWrap(true).setVerticalAlignment('middle')
    .setBorder(true, true, true, true, true, true, '#B8AD9A', SpreadsheetApp.BorderStyle.SOLID);
  sheet.getRange(1, 1, 1, columns.length).setBackground('#6B4410').setFontColor('#FFFFFF').setHorizontalAlignment('center');
  const all = sheet.getRange(2, 1, rows - 1, columns.length);
  const letter = String.fromCharCode(65 + columns.indexOf('상태'));
  const status = sheet.getRange(2, columns.indexOf('상태') + 1, rows - 1, 1);
  const rule = function (value) { return SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$' + letter + '2="' + value + '"'); };
  sheet.setConditionalFormatRules([
    rule(STATUS.open).setBackground('#FFE3A3').setRanges([status]).build(),
    rule(STATUS.done).setBackground('#EEF3E4').setFontColor('#4A6326').setRanges([all]).build(),
    rule(STATUS.deleted).setBackground('#EFEBE4').setFontColor('#6E604E').setStrikethrough(true).setRanges([all]).build(),
  ]);
}

function protect_(sheet, note) {
  const p = sheet.protect().setDescription(note);
  p.removeEditors(p.getEditors()); // 시트 주인은 빠지지 않는다
  if (p.canDomainEdit()) p.setDomainEdit(false);
}

function readRows_(key) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET[key]);
  if (!sheet) throw fail_('not_ready', "아직 설치하지 않았습니다. 시트의 [수정요청 웹앱] 메뉴에서 '처음 설치'를 누르세요.");
  const count = sheet.getLastRow() - 1;
  if (count < 1) return [];
  const columns = COLUMNS[key];
  return sheet.getRange(2, 1, count, columns.length).getValues().map(function (row) {
    const r = {};
    columns.forEach(function (c, i) { r[c] = decode_(row[i]); });
    return r;
  });
}

function appendRows_(key, rows) {
  if (!rows.length) return;
  const sheet = ensureSheet_(key);
  const columns = COLUMNS[key];
  const start = sheet.getLastRow() + 1;
  const missing = start + rows.length - 1 - sheet.getMaxRows();
  if (missing > 0) sheet.insertRowsAfter(sheet.getMaxRows(), missing);
  sheet.getRange(start, 1, rows.length, columns.length).setNumberFormat('@').setValues(rows.map(function (r) {
    return columns.map(function (c) { return encode_(r[c]); });
  }));
}

function writeRow_(sheet, rowNumber, key, r) {
  sheet.getRange(rowNumber, 1, 1, COLUMNS[key].length).setNumberFormat('@')
    .setValues([COLUMNS[key].map(function (c) { return encode_(r[c]); })]);
}

function replaceRows_(key, rows) {
  const sheet = ensureSheet_(key);
  const count = sheet.getLastRow() - 1;
  if (count > 0) sheet.getRange(2, 1, count, COLUMNS[key].length).clearContent();
  SpreadsheetApp.flush();
  appendRows_(key, rows);
}

// 시트는 맨 앞의 ' 를 지우고 = 와 + 는 수식으로 읽는다. 생기부 글에는 '로 시작하는 문구가 흔하므로
// 보이지 않는 글자 하나를 앞에 붙여 저장하고, 읽을 때 뗀다.
function encode_(value) {
  const t = String(value == null ? '' : value);
  return /^['=+\u200B]/.test(t) ? GUARD + t : t;
}

function decode_(value) {
  const t = String(value == null ? '' : value);
  return t.charAt(0) === GUARD ? t.slice(1) : t;
}

function logRow_(at, id, action, who, before, after) {
  let email = '';
  try { email = Session.getActiveUser().getEmail() || ''; } catch (e) { /* 다른 도메인이면 알 수 없다 */ }
  return {
    '시각': at, '요청id': id, '동작': action, '한 사람': who, '접속 계정': email,
    '바꾸기 전': before ? JSON.stringify(before) : '', '바꾼 뒤': JSON.stringify(after),
  };
}

function parse_(json) {
  if (!json) return null;
  try { return public_(JSON.parse(json)); } catch (e) { return null; }
}

function now_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm');
}

function getCode_() {
  const props = PropertiesService.getScriptProperties();
  let code = props.getProperty('code');
  if (!code) { code = newCode_(); props.setProperty('code', code); }
  return code;
}

// 헷갈리는 글자(0 O 1 I L)를 뺀 8자리. UUID의 무작위 값에서 만든다.
function newCode_() {
  const letters = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid());
  return digest.slice(0, 8).map(function (b) { return letters.charAt((b + 256) % 256 % letters.length); }).join('');
}
