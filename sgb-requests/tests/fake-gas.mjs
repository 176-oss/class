// Code.gs를 Node에서 그대로 돌리기 위한 가짜 구글 시트. 자료는 모두 지어낸 것이다.
import { readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import vm from 'node:vm';

// 시트에 값을 넣을 때 일어나는 변환을 흉내 낸다: 맨 앞 ' 는 사라지고, = 와 + 는 수식이 되고, 글자 서식이 아니면 숫자가 바뀐다
function typed(value, format) {
  if (typeof value !== 'string') return value;
  if (value.startsWith("'")) return value.slice(1);
  if (/^[=+]./.test(value)) return '#ERROR!';
  if (format !== '@' && /^\d+$/.test(value)) return Number(value);
  return value;
}

class Sheet {
  constructor(name, rows = []) { this.name = name; this.rows = rows.map((r) => [...r]); this.formats = {}; this.max = 1000; this.protections = []; }
  getName() { return this.name; }
  getMaxRows() { return this.max; }
  insertRowsAfter(_, n) { this.max += n; }
  setFrozenRows() {}
  setColumnWidth() {}
  hideColumns(c) { (this.hidden ??= new Set()).add(c); }
  setConditionalFormatRules(r) { this.rules = r; }
  getLastRow() { let n = this.rows.length; while (n && !this.rows[n - 1].some((v) => v !== '' && v != null)) n--; return n; }
  getDataRange() { return this.getRange(1, 1, Math.max(1, this.rows.length), Math.max(1, ...this.rows.map((r) => r.length))); }
  getProtections() { return [...this.protections]; }
  protect() {
    const p = { setDescription(d) { p.d = d; return p; }, setWarningOnly(v) { p.warningOnly = v; }, getDescription: () => p.d, getEditors: () => ['a'], removeEditors() {}, canDomainEdit: () => false, remove: () => { this.protections = this.protections.filter((x) => x !== p); } };
    this.protections.push(p);
    return p;
  }
  getRange(row, col, h = 1, w = 1) {
    if (h < 1 || w < 1) throw new Error('빈 범위');
    if (row + h - 1 > this.max) throw new Error('시트 밖의 범위');
    const sheet = this;
    const each = (fn) => Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => fn(row - 1 + i, col - 1 + j, i, j)));
    const get = (r, c) => sheet.rows[r]?.[c] ?? '';
    const set = (r, c, v) => { while (sheet.rows.length <= r) sheet.rows.push([]); sheet.rows[r][c] = v; };
    const range = {
      getValues: () => each(get),
      getDisplayValues: () => each((r, c) => String(get(r, c))),
      setNumberFormat(f) { each((r, c) => { sheet.formats[r + ',' + c] = f; }); return range; },
      setValues(v) {
        if (v.length !== h || v.some((x) => x.length !== w)) throw new Error('크기가 다름');
        each((r, c, i, j) => set(r, c, typed(v[i][j], sheet.formats[r + ',' + c])));
        return range;
      },
      clearContent() { each((r, c) => set(r, c, '')); return range; },
      setFontWeight: () => range,
    };
    // 모양만 바꾸는 것은 받기만 한다
    ['setWrap', 'setVerticalAlignment', 'setHorizontalAlignment', 'setBorder', 'setBackground', 'setFontColor'].forEach((k) => { range[k] = () => range; });
    return range;
  }
}
function conditionalRule() {
  const rule = { build: () => rule, whenFormulaSatisfied: (f) => { rule.formula = f; return rule; } };
  ['setBackground', 'setFontColor', 'setStrikethrough', 'setRanges'].forEach((k) => { rule[k] = () => rule; });
  return rule;
}

const NAMES = ['가나다', '고길동', '김철수', '나미리', '박영희', '신짱구', '이훈이', '한유리'];
export const students = (grade, cls) => NAMES.map((n, i) => [`${grade}${String(cls).padStart(2, '0')}${String(i + 1).padStart(2, '0')}`, n]);

export function sampleBook() {
  return [
    new Sheet('학생 명단', [['학번', '이름'], ...students(3, 1), ['', ''], ...students(3, 2)]),
    new Sheet('담당교사', [['반', '구분', '교과', '담당교사'],
      ['3-1', '교과', '국어', '가국어'], ['3-2', '교과', '국어', '사국어'], ['3학년', '교과', '영어', '나영어'],
      ['3-1, 3-2', '스포츠클럽', '(3-2) 요가-B', '다체육'], ['3학년', '동아리', '직업생활반', '라하나, 마두리, 바세찌']]),
  ];
}

// 명단을 읽고 요청 세 건을 넣는다
export function seed(app) {
  app.fn.menuSetup();
  const add = (i, subject, no, before, after) => app.api('create', { batch: 'sample00000' + i, className: '3-1', subject, students: [no], before, after }).data.requests[0];
  add(1, '국어', '30101', "' 작은 따옴표", '따옴표 삭제');
  const done = add(2, '영어', '30102', '크롬북으로~', '=크롬북');
  add(3, '직업생활반', '30103', '노력하는 모습을 보임', '마침표 추가');
  app.api('status', { id: done.id, version: done.version, status: '완료' });
  return app;
}

const bookOf = (sheets, owner, id = 'book') => ({
  getId: () => id,
  getUrl: () => 'https://docs.example.test/' + id,
  deleteSheet: (s) => { sheets.splice(sheets.indexOf(s), 1); },
  addEditor: (e) => { (sheets.editors ??= []).push(e); },
  getSheets: () => [...sheets],
  getSheetByName: (n) => sheets.find((s) => s.name === n) || null,
  insertSheet: (n, i) => { const s = new Sheet(n); sheets.splice(i, 0, s); return s; },
  setActiveSheet: (x) => { sheets.active = x.name; },
  getOwner: () => (owner ? { getEmail: () => owner } : null),
});

export const OWNER = 'owner@example.test';

// central: 시트에 붙지 않은 학교용 스크립트. 시트는 담당자가 시작할 때 만든다.
export function makeApp(sheets = sampleBook(), central = false) {
  const props = {};
  const alerts = [];
  const app = { sheets, props, alerts, uiAllowed: true, lockBusy: false, email: '', answers: [], prompts: [], books: {}, cache: {}, visitor: '', canShare: true, url: 'https://example.test/exec' };
  const book = central ? null : bookOf(sheets, OWNER);
  const ui = { prompt: (title) => { const t = app.answers.shift(); app.prompts.push(title); return { getSelectedButton: () => (t == null ? 2 : 1), getResponseText: () => t ?? '' }; }, ButtonSet: { OK: 1, OK_CANCEL: 2 }, Button: { OK: 1 }, alert: (...a) => { alerts.push(a); return 1; } };
  const context = {
    console: { error: (...a) => { app.lastError = a.join(' '); } },
    SpreadsheetApp: { ProtectionType: { SHEET: 1 }, BorderStyle: { SOLID: 1 }, newConditionalFormatRule: conditionalRule, getActiveSpreadsheet: () => book, flush() {},
      openById: (id) => { const b = app.books[id]; if (!b || b.trashed || (b.owner !== OWNER && !b.editors?.includes(OWNER))) throw new Error('없는 시트'); return bookOf(b, b.owner, id); },
      getUi() { if (!app.uiAllowed) throw new Error('Cannot call SpreadsheetApp.getUi() from this context.'); return ui; } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, getProperties: () => ({ ...props }), setProperty: (k, v) => { props[k] = v; } }) },
    CacheService: { getScriptCache: () => ({ get: (k) => app.cache[k] ?? null, put: (k, v) => { app.cache[k] = v; } }) },
    // 구글의 확인증 검사. 시험에서는 서명 자리에 good이라고 적힌 것만 구글이 서명한 것으로 본다.
    UrlFetchApp: { fetch: (url, o) => {
      const [, body, sign] = o.payload.id_token.split('.');
      const ok = url === 'https://oauth2.googleapis.com/tokeninfo' && o.method === 'post' && sign === 'good';
      return { getResponseCode: () => (ok ? 200 : 400), getContentText: () => (ok ? Buffer.from(body, 'base64url').toString() : '{}') };
    } },
    LockService: { getScriptLock: () => ({ tryLock: () => !app.lockBusy, releaseLock() {} }) },
    ScriptApp: { getService: () => ({ getUrl: () => app.url }) },
    Session: { getActiveUser: () => ({ getEmail: () => app.email }), getEffectiveUser: () => ({ getEmail: () => OWNER }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 }, getUuid: randomUUID,
      computeDigest: (_, s) => [...createHash('sha256').update(s).digest()].map((b) => (b > 127 ? b - 256 : b)),
      formatDate: (d) => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' '),
    },
  };
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL('../gas/Code.gs', import.meta.url), 'utf8').replace(/const LOGIN_CLIENT = '.*?'/, () => "const LOGIN_CLIENT = 'client'"), context);
  app.fn = context;
  app.api = (action, payload, name = '가국어', code = props.code) => JSON.parse(JSON.stringify(context.api(action, { code, name }, payload)));
  app.sheet = (n) => book.getSheetByName(n);
  return app;
}

export function idToken(email, change = {}, sign = 'good') {
  const claims = { iss: 'https://accounts.google.com', aud: 'client', email, email_verified: 'true', exp: String(Math.floor(Date.now() / 1000) + 3600), ...change };
  return ['head', Buffer.from(JSON.stringify(claims)).toString('base64url'), sign].join('.');
}

// 로그인용 웹앱. 접속한 사람(app.visitor)의 계정으로 돌고, 시트는 그 사람의 드라이브에 생긴다.
export function makeLogin(app) {
  const props = {};
  const me = { getEmail: () => app.visitor };
  const context = {
    console: { error: (...a) => { app.lastError = a.join(' '); }, log: (t) => { app.logged = t; } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    Session: { getEffectiveUser: () => me },
    ScriptApp: { getIdentityToken: () => idToken(app.visitor) },
    Utilities: { base64DecodeWebSafe: (t) => Buffer.from(t, 'base64url'), newBlob: (b) => ({ getDataAsString: () => b.toString() }) },
    Drive: {
      Files: {
        create: (f) => { if (app.noDrive) throw new Error('권한 없음'); const id = 'book' + Object.keys(app.books).length; app.books[id] = Object.assign([new Sheet('시트1')], { title: f.name, owner: app.visitor }); return { id }; },
        update: (f, id) => { app.books[id].trashed = f.trashed; },
      },
      Permissions: { create: (p, id) => { if (!app.canShare) throw new Error('막힘'); if (p.role !== 'writer') throw new Error('편집자가 아님'); (app.books[id].editors ??= []).push(p.emailAddress); } },
    },
  };
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL('../gas-login/Login.gs', import.meta.url), 'utf8'), context);
  app.visitor = OWNER;
  context.install();
  return { fn: context, props, make: (email, name) => { app.visitor = email; return JSON.parse(JSON.stringify(context.createBook(name))); } };
}
