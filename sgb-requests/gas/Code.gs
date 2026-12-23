/** @OnlyCurrentDoc */
// 생기부 수정요청 웹앱 (Apps Script)
//
// 두 가지로 쓴다.
//  - 학교용: 시트에 붙지 않은 스크립트 하나. 담당자가 로그인용 웹앱(gas-login)에서 자기 드라이브에 만든 시트를 방으로 등록하고, 주소의 ?r=방번호로 구별한다.
//  - 시트용: 저장용 시트 하나에 붙인 스크립트. 메뉴로 명단과 코드를 정한다.
// 시트는 저장소로만 쓴다. 선생님들은 웹앱 화면에서 한 건씩 등록하고 완료한다.
// 이름이 _로 끝나지 않는 함수는 웹앱을 연 사람이 직접 부를 수 있다. 그래서
//  - 웹앱용 입구는 doGet, api 두 개뿐이다. api는 입장 코드를 확인하고, 관리 기능은 시트 주인의 구글 계정이나 담당자 코드를 확인한다.
//  - 메뉴 함수는 첫 줄에서 SpreadsheetApp.getUi()를 부른다. 웹앱에서는 이 호출이 실패하므로 실행되지 않는다.

const SHEET = { requests: '웹앱_요청', log: '웹앱_기록', subjects: '웹앱_교과', students: '웹앱_학생' };
const COLUMNS = {
  requests: ['id', '반', '구분', '교과', '담당교사', '학번', '이름', '수정전', '수정후', '상태', '요청자', '요청시각', '처리자', '처리시각', '버전', '출처'],
  log: ['시각', '요청id', '동작', '한 사람', '접속 계정', '바꾸기 전', '바꾼 뒤'],
  subjects: ['반', '구분', '교과', '담당교사'],
  students: ['반', '학번', '이름'],
};
const STATUS = { open: '요청', done: '완료', deleted: '삭제' };
// 담당자가 명단을 붙여넣는 탭. 읽을 때 검사해서 웹앱_학생, 웹앱_교과로 옮긴다.
const INPUT = { students: '학생 명단', subjects: '담당교사' };
const INPUT_COLUMNS = { students: ['학번', '이름'], subjects: ['반', '구분', '교과', '담당교사'] };
const GRADES = ['1', '2', '3'];
const MAX_ROWS = 3000;
const MAX_TEXT = 2000;
const MAX_NAME = 20;
const MAX_STUDENTS = 50;
const GUARD = '\u200B';
const MAX_ROOMS = 20;
const ROOM_ID = /^[A-Z0-9]{12}$/;
const ALERT_PAGE = 'https://176-oss.github.io/class/sgb-requests/';
const LOGIN_CLIENT = '155721768044-cpnsqvu3rvu1pj25jhg9tlo48jhe82di.apps.googleusercontent.com'; // 로그인용 웹앱의 번호. gas-login의 install을 실행하면 나온다. 비어 있으면 로그인을 받지 않는다.
const SESSION_SECONDS = 6 * 60 * 60;

// ---------- 메뉴 (시트 주인이 쓰는 것) ----------

function onOpen() {
  SpreadsheetApp.getUi().createMenu('수정요청 웹앱')
    .addItem('1. 명단 붙여넣는 탭 열기', 'menuRoster')
    .addItem('2. 명단 읽기', 'menuSetup')
    .addItem('3. 입장 코드 정하기', 'menuCode')
    .addItem('4. 선생님들께 보낼 글 보기', 'menuInvite')
    .addSeparator()
    .addItem('담당자 코드 만들기', 'menuAdminCode')
    .addItem('요청 탭 보기 좋게 정리', 'menuFormat')
    .addToUi();
}

// 메뉴는 구글의 기본 창만 쓴다. HTML 창 안의 호출은 크롬의 기본 구글 계정으로 나가서,
// 시트를 다른 계정으로 열었으면 실패한다. 기본 창은 늘 시트를 연 계정으로 돌아간다.
function menuRoster() {
  const ui = SpreadsheetApp.getUi();
  const book = book_();
  withLock_(function () { ensureInput_('subjects'); ensureInput_('students'); });
  book.setActiveSheet(book.getSheetByName(INPUT.students));
  ui.alert('명단 붙여넣기', [
    "'" + INPUT.students + "' 탭: 학번(예: 30101)과 이름. 반은 학번에서 저절로 정해집니다.",
    "'" + INPUT.subjects + "' 탭: 반, 구분, 교과, 담당교사.",
    '반 칸에는 3-1 이나 3-1, 3-2 처럼 적습니다. 그 학년 모든 반이면 3학년 이라고 적습니다.',
    '',
    '첫 줄 제목은 그대로 두고 둘째 줄부터 Ctrl+Shift+V로 붙여넣은 뒤, 메뉴의 [2. 명단 읽기]를 누르세요.',
  ].join('\n'), ui.ButtonSet.OK);
}

function menuSetup() {
  const ui = SpreadsheetApp.getUi();
  tell_(ui, '명단 읽기', function () { return summary_(setup_()); });
}

function menuCode() {
  const ui = SpreadsheetApp.getUi();
  const answer = ui.prompt('입장 코드 정하기', '글자와 숫자를 섞어 6~20자로 적으세요. 비워 두면 무작위로 만듭니다.\n바꾸면 이전 코드는 바로 막히고, 선생님들이 새 코드를 다시 넣어야 합니다.', ui.ButtonSet.OK_CANCEL);
  if (answer.getSelectedButton() !== ui.Button.OK) return;
  tell_(ui, '입장 코드', function () { return '입장 코드를 정했습니다: ' + saveCode_(answer.getResponseText().trim() || newCode_()); });
}

// 크롬의 기본 구글 계정이 시트 주인이 아니어도 웹앱에서 관리할 수 있게 하는 코드. 만들기 전에는 없다.
function menuAdminCode() {
  const ui = SpreadsheetApp.getUi();
  const answer = ui.alert('담당자 코드 만들기', '웹앱의 [담당자 관리]에 넣는 코드를 새로 만듭니다. 전에 만든 코드는 쓸 수 없게 됩니다. 계속할까요?', ui.ButtonSet.OK_CANCEL);
  if (answer !== ui.Button.OK) return;
  const code = newCode_() + newCode_().slice(0, 4);
  PropertiesService.getScriptProperties().setProperty('adminCode', code);
  ui.alert('담당자 코드', code + '\n\n명단과 입장 코드를 바꿀 수 있는 코드입니다. 다른 선생님께 알려 주지 마세요.', ui.ButtonSet.OK);
}

function menuInvite() {
  const ui = SpreadsheetApp.getUi();
  tell_(ui, '선생님들께 보낼 글', function () {
    return invite_() || '아직 주소가 없습니다. 확장 프로그램 > Apps Script에서 배포 > 새 배포 > 웹 앱으로 배포한 뒤 다시 누르세요.';
  });
}

function tell_(ui, title, work) {
  let message;
  try { message = work(); } catch (e) {
    if (!e || !e.code) throw e;
    message = e.message;
  }
  ui.alert(title, message, ui.ButtonSet.OK);
}

function summary_(r) {
  const lines = ['반 ' + r.classes + '개, 학생 ' + r.students + '명, 교과·동아리 ' + r.subjects + '줄을 읽었습니다.'];
  if (r.unnamed.length) lines.push('이름이 없는 번호 ' + r.unnamed.length + '개는 뺐습니다: ' + r.unnamed.slice(0, 10).join(', ') + (r.unnamed.length > 10 ? ' 등' : ''));
  if (r.repeated) lines.push('같은 반에 같은 교과가 두 번 나온 ' + r.repeated + '줄은 먼저 나온 줄만 썼습니다.');
  if (r.noTeacher) lines.push('담당교사가 비어 있는 것이 ' + r.noTeacher + '줄 있습니다. 그 교과의 요청은 아무에게도 알림이 가지 않습니다.');
  return lines.join('\n');
}

function invite_() {
  const page = alertPage_(ScriptApp.getService().getUrl());
  return page && ['생기부 수정요청은 아래 주소에서 해 주세요.', page, '입장 코드: ' + getCode_(), '',
    '크롬이나 엣지로 열고 구글에 로그인한 뒤 이름과 입장 코드를 넣으면 됩니다.',
    '[알림 켜기]를 누르고 탭을 열어 두면 내게 온 요청을 알려 줍니다.'].join('\n');
}

function menuFormat() {
  const ui = SpreadsheetApp.getUi();
  withLock_(formatRequests_);
  ui.alert("'" + SHEET.requests + "' 탭을 정리했습니다.");
}

// ---------- 명단 읽기 ----------

// 잘못된 줄이 하나라도 있으면 줄 번호를 알려 주고 아무것도 바꾸지 않는다.
// given은 웹앱에서 보낸 표다. 없으면 시트의 붙여넣는 탭을 읽는다.
function setup_(given, stamp) {
  const errors = [];
  const source = {};
  Object.keys(INPUT).forEach(function (key) {
    source[key] = given ? given[key] : inputRows_(key);
    if (!source[key].length) throw fail_('invalid', "'" + INPUT[key] + "'에 내용이 없습니다.");
  });
  const roster = readStudents_(source.students, errors);
  const students = roster.rows;
  const subjects = readSubjects_(source.subjects, students, errors);
  if (errors.length) {
    throw fail_('invalid', '명단을 바꾸지 않았습니다. 아래를 고치고 다시 하세요.\n' + errors.slice(0, 8).join('\n')
      + (errors.length > 8 ? '\n그 밖에 ' + (errors.length - 8) + '줄 더 있습니다.' : ''));
  }
  return withLock_(function () {
    if (given) {
      if (roster_().stamp !== stamp) throw fail_('conflict', '그사이 명단이 바뀌었습니다. 관리 화면을 닫았다가 다시 열고 고치세요.');
      ['subjects', 'students'].forEach(function (key) { writeInput_(key, given[key]); });
    }
    Object.keys(SHEET).forEach(function (key) { ensureSheet_(key); });
    replaceRows_('students', students);
    replaceRows_('subjects', subjects.rows);
    formatRequests_();
    getCode_();
    return {
      classes: classesOf_(students).length, students: students.length, subjects: subjects.rows.length, repeated: subjects.repeated, unnamed: roster.unnamed,
      noTeacher: subjects.rows.filter(function (r) { return !r['담당교사']; }).length,
    };
  });
}

function classesOf_(students) {
  return Array.from(new Set(students.map(function (s) { return s['반']; })));
}

// 제목으로 열을 찾는다. 빈 줄과 함께 붙여넣은 제목 줄은 건너뛴다.
function inputRows_(key) {
  const sheet = book_().getSheetByName(INPUT[key]);
  if (!sheet) throw fail_('invalid', "'" + INPUT[key] + "' 탭이 없습니다. 시트 메뉴의 [1. 명단 붙여넣는 탭 열기]를 먼저 누르세요.");
  const values = sheet.getDataRange().getDisplayValues();
  const at = inputColumns_(key, values[0]);
  return labeled_(key, values.slice(1).map(function (row) {
    return at.map(function (c) { return decode_(String(row[c]).trim()); });
  }), function (i) { return "'" + INPUT[key] + "' " + (i + 2) + '행: '; });
}

function inputColumns_(key, titles) {
  const head = titles.map(function (v) { return String(v).replace(/\s+/g, ''); });
  const missing = INPUT_COLUMNS[key].filter(function (c) { return head.indexOf(c) < 0; });
  if (missing.length) throw fail_('invalid', "'" + INPUT[key] + "' 탭의 첫 줄에 제목이 없습니다: " + missing.join(', '));
  return INPUT_COLUMNS[key].map(function (c) { return head.indexOf(c); });
}

function labeled_(key, rows, label) {
  const columns = INPUT_COLUMNS[key];
  return rows.map(function (row, i) {
    const r = { at: label(i) };
    columns.forEach(function (c, j) { r[c] = String(row[j] == null ? '' : row[j]).trim(); });
    return r;
  }).filter(function (r) {
    return columns.some(function (c) { return r[c]; }) && columns.some(function (c) { return r[c] !== c; });
  });
}

// 관리 화면에 보일 표. 탭이 없으면 이미 읽어 둔 명단으로 만든다.
function roster_() {
  const book = book_();
  const result = {};
  Object.keys(INPUT).forEach(function (key) {
    const rows = book.getSheetByName(INPUT[key]) ? inputRows_(key) : stored_(key);
    result[key] = rows.map(function (r) { return INPUT_COLUMNS[key].map(function (c) { return r[c]; }); });
  });
  result.stamp = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(result), Utilities.Charset.UTF_8).join('.');
  return result;
}

function writeInput_(key, rows) {
  ensureInput_(key);
  const sheet = book_().getSheetByName(INPUT[key]);
  const at = inputColumns_(key, sheet.getDataRange().getDisplayValues()[0]);
  const old = sheet.getLastRow() - 1;
  const missing = rows.length + 1 - sheet.getMaxRows();
  if (missing > 0) sheet.insertRowsAfter(sheet.getMaxRows(), missing);
  INPUT_COLUMNS[key].forEach(function (c, i) {
    if (old > 0) sheet.getRange(2, at[i] + 1, old, 1).clearContent();
    sheet.getRange(2, at[i] + 1, rows.length, 1).setNumberFormat('@').setValues(rows.map(function (r) { return [encode_(r[c])]; }));
  });
}

function readStudents_(source, errors) {
  const seen = {};
  const students = [];
  const unnamed = []; // 전출 등으로 비어 있는 번호
  source.forEach(function (r) {
    const no = r['학번'];
    if (!/^[1-3](?!00)\d\d(?!00)\d\d$/.test(no)) errors.push(r.at + "학번 '" + no + "'이 30101 같은 다섯 자리가 아닙니다.");
    else if (seen[no]) errors.push(r.at + '학번 ' + no + '이 두 번 나옵니다.');
    else if (!r['이름']) unnamed.push(no);
    else students.push({ '반': no.charAt(0) + '-' + Number(no.slice(1, 3)), '학번': no, '이름': r['이름'] });
    seen[no] = true;
  });
  return { rows: students, unnamed: unnamed };
}

function readSubjects_(source, students, errors) {
  const all = classesOf_(students);
  const seen = {};
  const rows = [];
  let repeated = 0;
  source.forEach(function (r) {
    const classes = expand_(r['반'], all);
    if (!classes) { errors.push(r.at + "반 '" + r['반'] + "'을 읽지 못했거나 학생 명단에 없는 반입니다."); return; }
    if (!r['교과']) { errors.push(r.at + '교과가 비어 있습니다.'); return; }
    classes.forEach(function (c) {
      const key = c + '\n' + r['교과'];
      if (seen[key]) { repeated += 1; return; }
      seen[key] = true;
      rows.push({ '반': c, '구분': r['구분'], '교과': r['교과'], '담당교사': r['담당교사'] });
    });
  });
  return { rows: rows, repeated: repeated };
}

// '3-1', '3-1, 3-2', '3학년'을 반 목록으로 바꾼다. 하나라도 모르는 반이면 null이다.
function expand_(text, all) {
  const result = [];
  const words = String(text).split(/[,\s·\/]+/).filter(Boolean);
  const known = words.every(function (word) {
    const grade = /^([1-3])학년$/.exec(word);
    const one = /^([1-3])-0?(\d+)반?$/.exec(word);
    const found = all.filter(function (c) { return grade ? c.charAt(0) === grade[1] : !!one && c === one[1] + '-' + one[2]; });
    found.forEach(function (c) { if (result.indexOf(c) < 0) result.push(c); });
    return found.length > 0;
  });
  return known && result.length ? result : null;
}

// 붙여넣는 탭을 만든다. 이미 읽어 둔 명단이 있으면 그대로 채워 준다.
function ensureInput_(key) {
  const book = book_();
  if (book.getSheetByName(INPUT[key])) return;
  const rows = stored_(key);
  const sheet = book.insertSheet(INPUT[key], 0);
  const columns = INPUT_COLUMNS[key];
  // 글자 서식으로 두지 않으면 3-1이 날짜로 바뀐다
  sheet.getRange(1, 1, sheet.getMaxRows(), columns.length).setNumberFormat('@');
  sheet.getRange(1, 1, 1, columns.length).setValues([columns]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  if (!rows.length) return;
  const missing = rows.length + 1 - sheet.getMaxRows();
  if (missing > 0) sheet.insertRowsAfter(sheet.getMaxRows(), missing);
  sheet.getRange(2, 1, rows.length, columns.length).setNumberFormat('@').setValues(rows.map(function (r) {
    return columns.map(function (c) { return encode_(r[c]); });
  }));
}

function stored_(key) {
  const rows = readRowsIfAny_(key);
  return key === 'subjects' ? group_(rows, classesOf_(readRowsIfAny_('students'))) : rows;
}

function readRowsIfAny_(key) {
  return book_().getSheetByName(SHEET[key]) ? readRows_(key) : [];
}

// 교과와 담당교사가 같은 반을 한 줄로 묶는다. 묶어서 담당교사가 달라지는 반이 생기면 묶지 않는다.
function group_(rows, all) {
  const groups = [];
  const index = {};
  rows.forEach(function (r) {
    const key = [r['구분'], r['교과'], r['담당교사']].join('\n');
    if (!index[key]) { index[key] = { classes: [], row: r }; groups.push(index[key]); }
    if (index[key].classes.indexOf(r['반']) < 0) index[key].classes.push(r['반']);
  });
  const first = function (list) {
    const map = {};
    list.forEach(function (x) { const k = x[0] + '\n' + x[1]['교과']; if (!map[k]) map[k] = x[1]['구분'] + '\n' + x[1]['담당교사']; });
    return map;
  };
  const before = first(rows.map(function (r) { return [r['반'], r]; }));
  const after = first([].concat.apply([], groups.map(function (g) { return g.classes.map(function (c) { return [c, g.row]; }); })));
  if (Object.keys(before).some(function (k) { return before[k] !== after[k]; })) return rows;
  return groups.map(function (g) {
    const words = [];
    GRADES.forEach(function (grade) {
      const mine = g.classes.filter(function (c) { return c.charAt(0) === grade; });
      const whole = all.filter(function (c) { return c.charAt(0) === grade; });
      if (mine.length > 1 && whole.every(function (c) { return mine.indexOf(c) >= 0; })) words.push(grade + '학년');
      else mine.forEach(function (c) { words.push(c); });
    });
    return Object.assign({}, g.row, { '반': words.join(', ') });
  });
}

// ---------- 방: 학교용에서 담당자마다 하나씩 만드는 저장용 시트 ----------

let room = null; // 지금 요청의 방 { id, book, owner, name }. 시트용에서는 늘 null이다.
let opened = null;

function isCentral_() {
  return !SpreadsheetApp.getActiveSpreadsheet();
}

function useRoom_(id) {
  room = opened = null;
  if (!isCentral_() || !id) return;
  const saved = ROOM_ID.test(id) ? PropertiesService.getScriptProperties().getProperty('room:' + id) : null;
  if (!saved) throw fail_('no_room', '없는 수정요청 주소입니다. 담당 선생님께 받은 주소가 맞는지 확인하세요.');
  room = Object.assign(JSON.parse(saved), { id: id });
}

function book_() {
  if (!isCentral_()) return SpreadsheetApp.getActiveSpreadsheet();
  if (!room) throw fail_('no_room', '수정요청 주소가 없습니다. 담당 선생님께 받은 주소로 여세요.');
  if (!opened) {
    try { opened = SpreadsheetApp.openById(room.book); } catch (e) {
      throw fail_('no_book', '저장용 시트를 열지 못했습니다. 담당 선생님이 시트를 지웠거나 공유를 바꿨는지 확인하세요.');
    }
  }
  return opened;
}

function codeKey_() {
  return room ? 'code:' + room.id : 'code';
}

function email_(user) {
  try { return String(user.getEmail() || '').toLowerCase(); } catch (e) { return ''; }
}

// 구글은 이 스크립트를 가진 계정과 같은 학교의 계정만 알려 준다. 다른 계정은 로그인용 웹앱을 거쳐야 알 수 있다.
function schoolVisitor_() {
  const mine = email_(Session.getEffectiveUser());
  const visitor = email_(Session.getActiveUser());
  if (!visitor) return '';
  return visitor === mine || (!/@gmail\.com$/.test(mine) && visitor.split('@')[1] === mine.split('@')[1]) ? visitor : '';
}

let session = ''; // 지금 요청이 보낸 로그인 번호

function visitor_() {
  const cache = CacheService.getScriptCache();
  const email = /^[0-9a-f-]{72}$/.test(session) ? cache.get('login:' + session) : '';
  if (!email) return schoolVisitor_();
  cache.put('login:' + session, email, SESSION_SECONDS); // 쓰는 동안에는 끊기지 않게 한다
  return email;
}

// 로그인용 웹앱이 건넨 확인증이 구글이 서명한 것이고 그 웹앱에서 나온 것인지 구글에 물어본다.
function verify_(token) {
  const bad = fail_('bad_login', '로그인을 확인하지 못했습니다. 담당자 로그인을 다시 하세요.');
  if (!LOGIN_CLIENT || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token) || token.length > 5000) throw bad;
  const res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo', { method: 'post', payload: { id_token: token }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw bad;
  const c = JSON.parse(res.getContentText());
  const issued = c.iss === 'https://accounts.google.com' || c.iss === 'accounts.google.com';
  if (c.aud !== LOGIN_CLIENT || !issued || String(c.email_verified) !== 'true' || !c.email || !(Number(c.exp) * 1000 > Date.now())) throw bad;
  return String(c.email).toLowerCase();
}

function roomsOf_(email) {
  const all = PropertiesService.getScriptProperties().getProperties();
  return Object.keys(all).filter(function (k) { return k.indexOf('room:') === 0; }).map(function (k) {
    return Object.assign(JSON.parse(all[k]), { id: k.slice(5) });
  }).filter(function (r) { return r.owner === email; }).sort(function (a, b) { return a.at < b.at ? 1 : -1; });
}

function startInfo_() {
  const email = visitor_();
  return {
    start: true, email: email, login: ALERT_PAGE + '#start',
    rooms: email ? roomsOf_(email).map(function (r) { return { id: r.id, name: r.name, at: r.at }; }) : [],
  };
}

function apiStart_(p) {
  const email = verify_(String(p.token || ''));
  const made = p.book ? register_(email, String(p.book), text_(p.name, '이름', 40, true)) : null;
  session = Utilities.getUuid() + Utilities.getUuid();
  CacheService.getScriptCache().put('login:' + session, email, SESSION_SECONDS);
  return Object.assign(startInfo_(), { session: session, made: made });
}

// 담당자가 자기 드라이브에 만든 시트를 방으로 등록한다. 같은 시트를 다시 보내면 전에 만든 방을 돌려준다.
function register_(email, book, name) {
  return withLock_(function () {
    const mine = roomsOf_(email);
    const old = mine.filter(function (r) { return r.book === book; })[0];
    if (old) return { id: old.id, name: old.name };
    if (mine.length >= MAX_ROOMS) throw fail_('invalid', '한 계정으로 ' + MAX_ROOMS + '개까지 만들 수 있습니다.');
    const id = newCode_() + newCode_().slice(0, 4);
    room = { id: id, book: book, owner: email, name: name, at: now_() };
    const owner = book_().getOwner();
    if (!owner || email_(owner) !== email) throw fail_('not_admin', '로그인한 계정의 시트가 아닙니다.');
    const first = opened.getSheets();
    ['subjects', 'students'].forEach(function (key) { ensureInput_(key); });
    if (first.length === 1 && !first[0].getLastRow()) opened.deleteSheet(first[0]);
    SpreadsheetApp.flush();
    PropertiesService.getScriptProperties().setProperty('room:' + id, JSON.stringify({ book: book, owner: email, name: name, at: room.at }));
    getCode_();
    return { id: id, name: name };
  });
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
  if (room) return ALERT_PAGE + '#' + m[3] + '/' + room.id;
  const domain = m[1] || m[2];
  return ALERT_PAGE + '#' + m[3] + (domain ? '@' + domain : '');
}

// 화면이 부르는 하나뿐인 입구. 오류도 값으로 돌려준다.
function api(action, auth, payload) {
  try {
    const admin = { adminLoad: apiAdminLoad_, adminRoster: roster_, adminSave: apiAdminSave_, adminCode: apiAdminCode_ };
    session = String((auth || {}).session || '');
    useRoom_(String((auth || {}).room || ''));
    if (isCentral_() && !room) {
      if (action === 'hello') return { ok: true, data: startInfo_() };
      if (action === 'start') return { ok: true, data: apiStart_(payload || {}) };
    }
    if (action === 'hello') return { ok: true, data: { admin: isOwner_(), byCode: !room && !!adminCode_(), name: room ? room.name : '', login: room ? ALERT_PAGE + '#start/' + room.id : '' } };
    if (Object.prototype.hasOwnProperty.call(admin, action)) {
      const given = cleanCode_((auth || {}).admin);
      if (!isOwner_() && !(given && !isCentral_() && given === adminCode_())) throw fail_('not_admin', room ? '담당자로 로그인한 지 오래되었습니다. 새 탭에서 담당자 로그인을 다시 한 뒤 여기서 한 번 더 누르세요.'
        : given ? '담당자 코드가 맞지 않습니다.' : '담당자만 쓸 수 있습니다.');
      return { ok: true, data: admin[action](payload || {}) };
    }
    const actions = { load: apiLoad_, list: apiList_, create: apiCreate_, update: apiUpdate_, status: apiStatus_, history: apiHistory_ };
    if (!Object.prototype.hasOwnProperty.call(actions, action)) throw fail_('bad_request', '알 수 없는 요청입니다.');
    const a = auth || {};
    if (cleanCode_(a.code) !== getCode_()) throw fail_('bad_code', '입장 코드가 맞지 않습니다.');
    const who = text_(a.name, '이름', MAX_NAME, true);
    return { ok: true, data: actions[action](payload || {}, who) };
  } catch (e) {
    if (e && e.code) return { ok: false, code: e.code, message: e.message, current: e.current || null };
    console.error(e && e.stack ? e.stack : e);
    return { ok: false, code: 'server', message: '저장소에서 오류가 났습니다. 잠시 뒤 다시 해 보세요.' };
  }
}

// 구글이 알려 준 접속 계정이 이 시트의 주인인지 본다. 다른 사람의 계정은 빈 값이거나 주인과 다르다.
function isOwner_() {
  if (isCentral_()) return !!room && visitor_() === room.owner;
  try {
    const owner = book_().getOwner();
    const mine = owner ? String(owner.getEmail() || '').toLowerCase() : '';
    return !!mine && String(Session.getActiveUser().getEmail() || '').toLowerCase() === mine;
  } catch (e) {
    return false;
  }
}

function adminCode_() {
  return PropertiesService.getScriptProperties().getProperty('adminCode') || '';
}

function apiAdminLoad_() {
  const classes = {};
  readRowsIfAny_('students').forEach(function (s) { classes[s['반']] = (classes[s['반']] || 0) + 1; });
  return { code: getCode_(), classes: classes, invite: invite_(), sheet: book_().getUrl() };
}

function apiAdminSave_(p) {
  const given = {};
  Object.keys(INPUT).forEach(function (key) {
    const rows = p[key];
    if (!Array.isArray(rows) || !rows.every(Array.isArray)) throw fail_('bad_request', '명단의 모양이 올바르지 않습니다.');
    if (rows.length > MAX_ROWS) throw fail_('invalid', INPUT[key] + '은 ' + MAX_ROWS + '줄까지 넣을 수 있습니다.');
    given[key] = labeled_(key, rows, function (i) { return INPUT[key] + ' ' + (i + 1) + '번째 줄: '; });
    given[key].forEach(function (r) {
      if (INPUT_COLUMNS[key].some(function (c) { return r[c].length > 200; })) throw fail_('invalid', r.at + '한 칸에 200자까지 적을 수 있습니다.');
    });
  });
  const message = summary_(setup_(given, p.stamp));
  return { message: message, admin: apiAdminLoad_(), roster: roster_() };
}

function apiAdminCode_(p) {
  saveCode_(p.code);
  return apiAdminLoad_();
}

function saveCode_(value) {
  const code = cleanCode_(value);
  if (!/^[A-Z0-9가-힣]{6,20}$/.test(code) || !/\d/.test(code) || !/[A-Z가-힣]/.test(code)) {
    throw fail_('invalid', '입장 코드는 글자와 숫자를 섞어 6~20자로 적으세요. 띄어쓰기와 기호는 쓸 수 없습니다.');
  }
  PropertiesService.getScriptProperties().setProperty(codeKey_(), code);
  return code;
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

function ensureSheet_(key) {
  const book = book_();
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
  if (room) { p.setWarningOnly(true); return; } // 시트를 담당자에게 넘긴 뒤에도 이 스크립트가 쓸 수 있어야 한다
  p.removeEditors(p.getEditors()); // 시트 주인은 빠지지 않는다
  if (p.canDomainEdit()) p.setDomainEdit(false);
}

function readRows_(key) {
  const sheet = book_().getSheetByName(SHEET[key]);
  if (!sheet) throw fail_('not_ready', '아직 명단이 없습니다. 담당 선생님이 먼저 명단을 넣어야 합니다.');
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

function cleanCode_(value) {
  return String(value == null ? '' : value).normalize('NFC').trim().toUpperCase();
}

function getCode_() {
  const props = PropertiesService.getScriptProperties();
  let code = props.getProperty(codeKey_());
  if (!code) { code = newCode_(); props.setProperty(codeKey_(), code); }
  return code;
}

// 헷갈리는 글자(0 O 1 I L)를 뺀 8자리. UUID의 무작위 값에서 만든다.
function newCode_() {
  const letters = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid());
  const code = digest.slice(0, 8).map(function (b) { return letters.charAt((b + 256) % 256 % letters.length); }).join('');
  return /\d/.test(code) && /[A-Z]/.test(code) ? code : newCode_(); // 직접 정할 때와 같은 규칙: 글자와 숫자를 섞는다
}
