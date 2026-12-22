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
    const p = { setDescription(d) { p.d = d; return p; }, getDescription: () => p.d, getEditors: () => ['a'], removeEditors() {}, canDomainEdit: () => false, remove: () => { this.protections = this.protections.filter((x) => x !== p); } };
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

export function sampleClass(cls, teacherOfKorean, requests = []) {
  const subjects = [['교과', '국어', teacherOfKorean], ['교과', '영어', '나영어'], ['', '', ''], ['스포츠클럽', '(3-2) 요가-B', '다체육'], ['', '', ''], ['동아리', '직업생활반', '라하나, 마두리, 바세찌']];
  const names = ['가나다', '고길동', '김철수', '나미리', '박영희', '신짱구', '이훈이', '한유리'];
  const students = names.map((n, i) => [`3${String(cls).padStart(2, '0')}${String(i + 1).padStart(2, '0')}`, n]);
  const rows = [[], ['', '생활기록부 수정요청'], ['', '교과와 학번만 입력'],
    ['', '순', '교과', '담당교사', '학번', '이름', '수정전', '수정후', '교과교사\n완료입력', '', '', '교과', '담당교사', '입력여부', '', '순', '학번', '이름']];
  for (let i = 0; i < 12; i++) {
    const q = requests[i] || ['', '', '', '', '', '', ''];
    const s = subjects[i] || ['', '', ''];
    const t = students[i] || ['', ''];
    rows.push(['', i + 1, ...q, '', ...s, '', '', t[0] ? i + 1 : '', ...t]);
  }
  return rows;
}

export function sampleBook() {
  return [
    new Sheet('사용법&취합표', [['진행 순서']]),
    new Sheet('3-1', sampleClass(1, '가국어', [
      ['국어', '가국어', '30101', '가나다', "' 작은 따옴표", '따옴표 삭제', ''],
      ['영어', '', '30102', '', '크롬북으로~', '=크롬북', '완료'],
      ['직업생활반', '라하나, 마두리, 바세찌', '30103', '김철수', '노력하는 모습을 보임', '마침표 추가', ''],
    ])),
    new Sheet('3-2', sampleClass(2, '사국어')),
    new Sheet('예시', sampleClass(9, '예시', [['국어', '예시', '20901', '예시', '예시', '예시', '']])),
  ];
}

export function makeApp(sheets = sampleBook()) {
  const props = {};
  const alerts = [];
  const app = { sheets, props, alerts, uiAllowed: true, lockBusy: false, email: '' };
  const book = {
    getSheets: () => sheets,
    getSheetByName: (n) => sheets.find((s) => s.name === n) || null,
    insertSheet: (n, i) => { const s = new Sheet(n); sheets.splice(i, 0, s); return s; },
  };
  const ui = { ButtonSet: { OK: 1, OK_CANCEL: 2 }, Button: { OK: 1 }, alert: (...a) => { alerts.push(a); return 1; } };
  const context = {
    console: { error: (...a) => { app.lastError = a.join(' '); } },
    SpreadsheetApp: { ProtectionType: { SHEET: 1 }, BorderStyle: { SOLID: 1 }, newConditionalFormatRule: conditionalRule, getActiveSpreadsheet: () => book, flush() {}, getUi() { if (!app.uiAllowed) throw new Error('Cannot call SpreadsheetApp.getUi() from this context.'); return ui; } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    LockService: { getScriptLock: () => ({ tryLock: () => !app.lockBusy, releaseLock() {} }) },
    ScriptApp: { getService: () => ({ getUrl: () => 'https://example.test/exec' }) },
    Session: { getActiveUser: () => ({ getEmail: () => app.email }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 1 }, getUuid: randomUUID,
      computeDigest: (_, s) => [...createHash('sha256').update(s).digest()].map((b) => (b > 127 ? b - 256 : b)),
      formatDate: (d) => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' '),
    },
  };
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL('../gas/Code.gs', import.meta.url), 'utf8'), context);
  app.fn = context;
  app.api = (action, payload, name = '가국어', code = props.code) => JSON.parse(JSON.stringify(context.api(action, { code, name }, payload)));
  app.sheet = (n) => book.getSheetByName(n);
  return app;
}
