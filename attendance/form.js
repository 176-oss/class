// 출결 입력 폼 (오늘 탭 빠른 입력, 기록 수정 시트 공용)
import {
  KINDS, KIND_ORDER, DIVS, orderedDivs, DOC_TYPES, ILL_DOC_TYPES, createRecord, newId, todayStr,
  weekdayKo, yearMonthOf, formatDateKo, isDateStr, describeKind,
  PERIOD_JO, PERIOD_JONG, PERIOD_UNDECIDED, periodLabel, periodChoices, periodsText,
} from './shared/model.js';
import {
  requiredDocs, checkParentNoteLimit, checkPeriodPainLimit, countParentNotes, parentNoteRecords,
  countPeriodPain, expandRange, validateRecord, parentNoteLimitIssues, periodPainLimitIssues,
} from './shared/rules.js';
import { searchStudents } from './shared/model.js';
import { store, addRecords, updateRecord, deleteRecords } from './store.js';
import { esc, icon, seg, quota, toast, josa } from './ui.js';
import { getRoster, rosterOn, nameFor, stuLabel } from './roster.js';

// 교시 안내: 고르기 전에는 규칙, 고른 뒤에는 실제로 표시될 범위
function periodHint(kind, period, periods, n) {
  const has = period != null;
  if (kind === 'late') {
    if (!has) return '지각: 고른 칸까지 없음 (조회만도 가능)';
    if (period === PERIOD_UNDECIDED) return '교시 미정 · 나이스 입력 전에 정해야 합니다';
    return period === PERIOD_JO ? '조회만 없음 (조회까지)' : `조회~${period}교시 없음 (${period}교시까지)`;
  }
  if (kind === 'early') {
    if (!has) return '조퇴: 고른 칸부터 없음 (종례만도 가능)';
    return period === PERIOD_JONG ? '종례만 없음 (종례부터)' : `${period}교시~종례 없음 (${period}교시부터)`;
  }
  if (kind === 'result') return periods.length ? `${periodsText(periods)}만 없음` : '결과: 빠진 칸을 모두 고르세요 (조회·종례 포함)';
  return '';
}

// 구분·태그가 바뀔 때 서류 배열을 다시 만들되, 이전에 고른 종류·제출 여부는 최대한 유지
export function docsFor(div, tag, prev = []) {
  const req = requiredDocs(div, tag);
  if (div === 'ill' && !tag && prev[0] && ILL_DOC_TYPES.includes(prev[0].type)) return [{ ...prev[0] }];
  return req.map((d) => {
    const same = prev.find((p) => p.type === d.type);
    return same ? { ...d, ...same } : d;
  });
}

// 번호 붙여넣기: '3, 7, 12-15' / '3 7 12~15' → {nos: [3, 7, 12, 13, 14, 15], bad: ['...']}
// max 를 넘거나 숫자가 아닌 조각은 bad 로 돌려준다
export function parseNoList(text, max) {
  const nos = [];
  const bad = [];
  for (const part of String(text || '').split(/[\s,，、;/]+/).filter(Boolean)) {
    const m = part.match(/^(\d{1,3})(?:번)?(?:\s*[-~]\s*(\d{1,3})(?:번)?)?$/);
    if (!m) { bad.push(part); continue; }
    let a = Number(m[1]);
    let b = m[2] ? Number(m[2]) : a;
    if (a > b) [a, b] = [b, a];
    if (a < 1 || b > max || b - a > 99) { bad.push(part); continue; }
    for (let n = a; n <= b; n++) if (!nos.includes(n)) nos.push(n);
  }
  return { nos, bad };
}

export function monthWord(date) {
  return yearMonthOf(date) === yearMonthOf(todayStr()) ? '이번 달' : `${Number(date.slice(5, 7))}월`;
}

export class RecordForm {
  constructor(el, { prefix = 't', record = null, onDone = null, keepNo = false, search = false } = {}) {
    this.el = el;
    this.p = prefix;
    this.search = search; // 번호 또는 이름 검색칸 (오늘 탭 입력 폼만)
    this.q = '';          // 검색어 (입력 중 글자는 상태로만 두고 입력칸은 다시 그리지 않음)
    this.sIdx = -1;       // 결과 목록에서 방향키로 고른 항목
    this.live = '';       // 화면 읽기용 안내 (검색 결과 수, 선택한 학생)
    this.onDone = onDone;
    this.keepNo = keepNo;
    this.editId = record?.id || null;
    this.multiOk = search && !record; // 여러 명 한 번에 입력 (오늘 탭 새 기록만)
    this.state = record ? this.fromRecord(record) : this.blank();
    this.showErrors = false;
    el.addEventListener('click', (e) => this.onClick(e));
    el.addEventListener('input', (e) => this.onInput(e));
    el.addEventListener('change', (e) => this.onChange(e));
    el.addEventListener('submit', (e) => { e.preventDefault(); this.save(); });
    el.addEventListener('keydown', (e) => {
      if (e.target.matches('[data-f="nsearch"]')) { this.onSearchKey(e); return; }
      if (e.key === 'Enter' && e.target.matches('input[type=text], input[inputmode]')) { e.preventDefault(); e.target.blur(); }
    });
    // 휴대폰에서 검색칸을 누르면 키보드가 결과를 가리지 않도록 입력칸을 위쪽으로
    el.addEventListener('focusin', (e) => {
      if (!e.target.matches('[data-f="nsearch"]') || !window.matchMedia('(max-width: 1023px)').matches) return;
      setTimeout(() => { if (e.target.isConnected) (e.target.closest('.combo-field') || e.target).scrollIntoView({ block: 'start', behavior: 'smooth' }); }, 50);
    });
  }

  get settings() { return store.data.settings; }

  blank(prev) {
    return {
      date: prev?.date || todayStr(),
      range: false,
      endDate: '',
      no: prev && this.keepNo ? prev.no : '',
      multi: !!prev?.multi,
      board: !!prev?.board,
      nos: [],
      kind: 'absent',
      div: 'ill',
      period: null,
      periods: [],
      reason: '',
      tag: null,
      docs: requiredDocs('ill', null),
      confirmPain: false,
      confirmDup: false,
    };
  }

  fromRecord(r) {
    let docs = (r.docs || []).map((d) => ({ ...d }));
    // v0.3.3 이전 생리통 기록(서류 없음): 수정 시트에 학부모확인서 체크를 보여 주고, 저장하면 서류가 추가됨
    if (r.tag === 'periodPain' && r.div === 'injung' && !docs.length) docs = requiredDocs(r.div, r.tag);
    return {
      date: r.date, range: false, endDate: '', no: r.no, multi: false, nos: [], kind: r.kind, div: r.div,
      period: r.period, periods: [...(r.periods || [])], reason: r.reason || '', tag: r.tag || null,
      docs, confirmPain: false, confirmDup: false,
    };
  }

  id(name) { return `${this.p}-${name}`; }

  get isMulti() { return this.multiOk && !this.editId && !!this.state.multi; }

  // 저장할 학생 번호들 (여러 명이면 고른 번호, 학생 수를 넘는 번호는 뺌)
  targetNos() {
    const s = this.state;
    if (!this.isMulti) return [Number(s.no)];
    const max = Number(this.settings.studentCount) || 99;
    return [...s.nos].filter((n) => n >= 1 && n <= max).sort((a, b) => a - b);
  }

  // 저장할 기록들 (기간이면 날짜별로, 여러 명이면 학생별로)
  // groupId 는 학생마다 따로 만든다: 서류 탭(missingDocs)이 groupId 로 한 학생의 기간 서류를 한 줄로 묶기 때문
  drafts() {
    const s = this.state;
    const dates = s.range && !this.editId ? expandRange(s.date, s.endDate) : [s.date];
    const original = this.editId ? store.data.records.find((r) => r.id === this.editId) : null;
    return this.targetNos().flatMap((no) => {
      const groupId = dates.length > 1 ? newId('g') : null;
      return dates.map((date) => createRecord({
        id: this.editId || undefined,
        date, no, kind: s.kind, div: s.div,
        period: s.period, periods: s.periods, reason: s.reason, tag: s.tag,
        docs: s.docs.map((d) => ({ ...d })),
        groupId: original ? original.groupId : groupId,
      }));
    });
  }

  checks() {
    const records = store.data.records;
    const drafts = this.drafts().filter((d) => d.no >= 1);
    // 기간이 여러 달에 걸치면 문구에 '이번 달' 대신 'N월'로 어느 달인지 표시
    const months = new Set(drafts.map((d) => yearMonthOf(d.date)));
    const today = months.size > 1 ? null : todayStr();
    if (this.isMulti) return { drafts, ...this.multiChecks(records, drafts, today) };
    return {
      drafts,
      parent: checkParentNoteLimit(records, drafts, this.settings, today),
      pain: checkPeriodPainLimit(records, drafts, this.settings, today),
      dup: this.duplicates(drafts),
    };
  }

  // 여러 명: 한도·같은 날 기록을 학생마다 검사해 걸린 학생을 모두 모은다
  multiChecks(records, drafts, today) {
    const set = this.settings;
    const who = (list) => list.map((x) => stuLabel(x.no)).join(', ');
    const pIssues = parentNoteLimitIssues(records, drafts, set, today);
    const ppIssues = periodPainLimitIssues(records, drafts, set, today);
    const pNos = [...new Set(pIssues.map((x) => x.no))];
    const ppNos = [...new Set(ppIssues.map((x) => x.no))];
    const parent = pIssues.length
      ? { ok: false, nos: pNos, message: `학부모확인서 한도(${Number(set.parentNoteLimit ?? 2)}회)를 넘는 학생: ${who(pIssues)}. 처방전·진료확인서로 바꾸거나 이 학생을 빼고 저장하세요.` }
      : { ok: true, nos: [] };
    const pain = ppIssues.length
      ? { ok: false, nos: ppNos, message: `생리통 출석인정 한도(${Number(set.periodPainLimit ?? 1)}회)를 이미 쓴 학생: ${who(ppIssues)}.` }
      : { ok: true, nos: [] };
    const dup = this.duplicates(drafts);
    return { parent, pain, dup };
  }

  // 같은 학생·같은 날짜의 다른 기록 (나이스는 하루 한 가지 마감 구분만 입력됨)
  duplicates(drafts) {
    const out = [];
    const original = this.editId ? store.data.records.find((r) => r.id === this.editId) : null;
    for (const d of drafts) {
      if (original && original.no === d.no && original.date === d.date) continue; // 원래 있던 상태는 다시 묻지 않음
      const same = store.data.records.filter((r) => r.id !== this.editId && r.no === d.no && r.date === d.date);
      if (same.length) out.push({ no: d.no, date: d.date, kinds: [...new Set(same.map((r) => KINDS[r.kind].ko))] });
    }
    return out;
  }

  dupMessage(dup) {
    if (this.isMulti) {
      const nos = [...new Set(dup.map((x) => x.no))];
      return `${josa(nos.map((n) => stuLabel(n)).join(', '), '은', '는')} 같은 날 이미 기록이 있습니다. 나이스에는 한 가지 구분만 입력됩니다. 그래도 저장하거나 이 학생을 빼세요.`;
    }
    const first = dup[0];
    const kinds = first.kinds.join('·');
    const when = dup.length > 1 ? `${formatDateKo(first.date, false)} 등 ${dup.length}일에` : (first.date === this.state.date && !this.state.range ? '같은 날' : `${formatDateKo(first.date, false)}에`);
    return `${when} 이미 ${kinds} 기록이 있습니다. 나이스에는 한 가지 구분만 입력됩니다. 그래도 저장할까요?`;
  }

  // ---------- 번호 또는 이름 검색 ----------
  // 학생 수를 넘는 번호는 고를 수 없으므로 결과에서 뺀다
  searchResults() {
    const r = getRoster();
    const max = Number(this.settings.studentCount) || 99;
    return searchStudents({ students: (r ? r.students : []).filter((st) => st.no <= max) }, this.q, 8);
  }

  resultsHtml() {
    const q = this.q.trim();
    const res = q ? this.searchResults() : [];
    const lid = this.id('sres');
    const opts = res.map((st, i) => `<li role="option" class="combo-opt${i === this.sIdx ? ' is-active' : ''}" id="${this.id('sopt-' + st.no)}" data-pick="${st.no}" aria-selected="${i === this.sIdx}">
        <span class="combo-no num">${st.no}번</span><span class="combo-name">${esc(st.name)}</span></li>`).join('');
    return `<ul class="combo-list" role="listbox" id="${lid}" aria-label="검색 결과"${res.length ? '' : ' hidden'}>${opts}</ul>
      ${q && !res.length ? '<div class="hint" data-testid="search-empty">일치하는 학생이 없습니다. 번호를 직접 입력할 수도 있습니다.</div>' : ''}`;
  }

  // 결과 영역과 입력칸의 접근성 속성만 갱신 (입력칸은 다시 그리지 않아 한글 입력이 끊기지 않음)
  updateSearch() {
    const wrap = this.el.querySelector(`#${this.id('swrap')}`);
    const input = this.el.querySelector(`#${this.id('search')}`);
    if (!wrap || !input) return;
    wrap.innerHTML = this.resultsHtml();
    this.syncCombo(input);
    const n = this.q.trim() ? this.searchResults().length : 0;
    this.say(this.q.trim() ? (n ? `검색 결과 ${n}명` : '일치하는 학생이 없습니다') : '');
    this.ensureVisible(wrap, input);
  }

  syncCombo(input) {
    const res = this.q.trim() ? this.searchResults() : [];
    input.setAttribute('aria-expanded', String(res.length > 0));
    const cur = res[this.sIdx];
    if (cur) input.setAttribute('aria-activedescendant', this.id('sopt-' + cur.no)); else input.removeAttribute('aria-activedescendant');
  }

  say(msg) {
    this.live = msg;
    const el = this.el.querySelector(`#${this.id('slive')}`);
    if (el) el.textContent = msg;
  }

  // 결과 목록이 화면(키보드를 뺀 보이는 영역) 아래로 넘치면 입력칸이 가려지지 않는 선에서 위로 스크롤
  ensureVisible(wrap, input) {
    requestAnimationFrame(() => {
      const list = wrap.querySelector('[role=listbox]');
      if (!list || list.hidden || !input.isConnected) return;
      const vv = window.visualViewport;
      const vh = vv ? vv.height : window.innerHeight;
      const bottom = list.getBoundingClientRect().bottom;
      const over = bottom - (vh - 8);
      if (over <= 0) return;
      const head = (document.getElementById('appbar')?.offsetHeight || 56) + 8;
      const room = input.getBoundingClientRect().top - head;
      if (room > 0) window.scrollBy({ top: Math.min(over, room), behavior: 'auto' });
    });
  }

  setActive(i) {
    const res = this.q.trim() ? this.searchResults() : [];
    if (!res.length) { this.sIdx = -1; return; }
    this.sIdx = (i + res.length) % res.length;
    this.el.querySelectorAll('.combo-opt').forEach((o, k) => {
      const on = k === this.sIdx;
      o.classList.toggle('is-active', on);
      o.setAttribute('aria-selected', String(on));
      if (on) o.scrollIntoView({ block: 'nearest' });
    });
    this.syncCombo(this.el.querySelector(`#${this.id('search')}`));
  }

  pick(no, { keepFocus = false } = {}) {
    const s = this.state;
    if (this.isMulti) {
      const n = Number(no);
      if (!s.nos.includes(n)) s.nos = [...s.nos, n];
      s.confirmPain = false; s.confirmDup = false;
      this.q = ''; this.sIdx = -1;
      this.live = `${josa(stuLabel(n), '을', '를')} 추가했습니다. ${s.nos.length}명 선택`;
      this.render();
      if (keepFocus) document.getElementById(this.id('search'))?.focus({ preventScroll: true });
      return;
    }
    s.no = Number(no);
    s.confirmPain = false; s.confirmDup = false;
    this.q = '';
    this.sIdx = -1;
    this.live = `${josa(stuLabel(s.no), '을', '를')} 선택했습니다`;
    this.render();
    if (keepFocus) document.getElementById(this.id('search'))?.focus({ preventScroll: true });
  }

  onSearchKey(e) {
    if (e.isComposing || e.keyCode === 229) return; // 한글 조합 중에는 건드리지 않음
    const res = this.q.trim() ? this.searchResults() : [];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!res.length) return;
      e.preventDefault();
      this.setActive(this.sIdx < 0 ? (e.key === 'ArrowDown' ? 0 : res.length - 1) : this.sIdx + (e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const cur = res[this.sIdx] || res[0];
      if (cur) this.pick(cur.no, { keepFocus: true });
    } else if (e.key === 'Escape' && this.q) {
      e.preventDefault();
      e.stopPropagation();
      this.q = ''; this.sIdx = -1;
      e.target.value = '';
      this.updateSearch();
    }
  }

  // 학생 선택 칩 ('7번 홍길동'). 명단에 이름이 있을 때만
  chipHtml() {
    if (this.isMulti) return '';
    const n = nameFor(this.state.no);
    return n ? `<div class="stu-chip" id="${this.id('chip')}" data-testid="stu-chip"><span class="num">${esc(this.state.no)}번</span><span class="stu-chip-name">${esc(n)}</span></div>` : '';
  }

  searchHtml() {
    if (!rosterOn()) return '';
    const input = this.search ? `<div class="field combo-field">
        <label class="label" for="${this.id('search')}">${this.isMulti ? '번호 또는 이름으로 추가' : '번호 또는 이름'}</label>
        <input id="${this.id('search')}" class="input combo-input" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false"
          aria-controls="${this.id('sres')}" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done"
          data-f="nsearch" value="${esc(this.q)}" placeholder="번호 또는 이름, 초성도 가능">
        <div id="${this.id('swrap')}">${this.resultsHtml()}</div>
        <p class="sr-only" role="status" aria-live="polite" id="${this.id('slive')}">${esc(this.live)}</p>
      </div>` : '';
    return `${input}${this.chipHtml()}`;
  }

  // 여러 명 켜기 스위치
  multiSwitchHtml() {
    if (!this.multiOk || this.editId) return '';
    return `<label class="switch">
        <input type="checkbox" id="${this.id('multi')}" data-f="multi"${this.state.multi ? ' checked' : ''}>
        <span class="switch-track"></span><span class="small strong">여러 명 한 번에</span>
      </label>`;
  }

  // 여러 명: 번호판(눌러서 고르기) + 번호 붙여넣기 + 고른 학생 칩
  multiHtml(invalid) {
    const s = this.state;
    const max = Number(this.settings.studentCount) || 0;
    const nos = this.targetNos();
    const names = rosterOn();
    let board = '';
    for (let n = 1; s.board && n <= max; n++) {
      const on = s.nos.includes(n);
      board += `<button type="button" class="chip chip-num" id="${this.id('m' + n)}" data-tog="${n}" aria-pressed="${on}" aria-label="${esc(stuLabel(n))}">${n}</button>`;
    }
    const chips = nos.map((n) => {
      const nm = nameFor(n);
      return `<button type="button" class="stu-chip stu-chip-x" data-unpick="${n}" aria-label="${esc(stuLabel(n))} 빼기"><span class="num">${n}번</span>${nm ? `<span class="stu-chip-name">${esc(nm)}</span>` : ''}${icon('close')}</button>`;
    }).join('');
    return `<div class="field" role="group" aria-labelledby="${this.id('mlabel')}">
        <div class="label-row">
          <span class="label" id="${this.id('mlabel')}">번호 <span class="num" data-testid="multi-count">${nos.length}명 선택</span></span>
          ${nos.length ? `<button type="button" class="btn btn-ghost btn-sm" data-act="nos-clear">모두 빼기</button>` : ''}
        </div>
        <div class="row multi-paste">
          <input id="${this.id('nospaste')}" class="input num" type="text" inputmode="text" autocomplete="off" data-f="nospaste" placeholder="번호 입력 (예: 3, 7, 12-15)" aria-label="번호 입력"${invalid && !s.board ? ' aria-invalid="true"' : ''}>
          <button type="button" class="btn btn-secondary btn-sm" data-act="nos-add">추가</button>
        </div>
        <button type="button" class="btn btn-ghost btn-sm multi-board-toggle" id="${this.id('board')}" data-act="board" aria-expanded="${s.board}" aria-controls="${this.id('grid')}">${s.board ? '번호판 닫기' : '번호판 열기'}</button>
        ${s.board ? `<div class="multi-grid" id="${this.id('grid')}"${invalid ? ' aria-invalid="true"' : ''}>${board}</div>` : ''}
        ${chips ? `<div class="chips stu-chips" data-testid="multi-chips">${chips}</div>` : ''}
        <div class="hint">학생마다 기록이 따로 저장되고, 서류도 학생별로 챙깁니다.${names ? '' : ' 설정에서 명단을 등록하면 이름도 보입니다.'}</div>
      </div>`;
  }

  addPasted(input) {
    const max = Number(this.settings.studentCount) || 99;
    const { nos, bad } = parseNoList(input?.value || '', max);
    const s = this.state;
    const before = s.nos.length;
    s.nos = [...new Set([...s.nos, ...nos])];
    s.confirmPain = false; s.confirmDup = false;
    if (input) input.value = '';
    const added = s.nos.length - before;
    this.render();
    if (bad.length) toast(`알아볼 수 없는 번호: ${bad.slice(0, 5).join(', ')} (1~${max})`, { danger: true });
    else if (added) toast(`${added}명을 추가했습니다`);
  }

  // ---------- 렌더 ----------
  render() {
    const active = document.activeElement;
    const focusId = active && this.el.contains(active) ? active.id : null;
    const selStart = focusId && 'selectionStart' in active ? safeSel(active) : null;
    this.el.innerHTML = this.html();
    const sInput = this.el.querySelector(`#${this.id('search')}`);
    if (sInput) this.syncCombo(sInput);
    if (focusId) {
      const again = document.getElementById(focusId);
      if (again) {
        again.focus({ preventScroll: true });
        if (selStart != null) { try { again.setSelectionRange(selStart, selStart); } catch { /* 무시 */ } }
      }
    }
  }

  html() {
    const s = this.state;
    const set = this.settings;
    const { parent, pain, dup } = this.checks();
    const parentBlocked = !parent.ok && s.docs.some((d) => d.type === 'parentNote');
    const painWarn = !pain.ok && s.tag === 'periodPain' && !s.confirmPain;
    const dupWarn = dup.length > 0 && !s.confirmDup;
    const errors = this.showErrors ? this.errors() : [];
    const noInvalid = this.showErrors && (this.isMulti ? !this.targetNos().length : !(Number(s.no) >= 1 && Number(s.no) <= set.studentCount));

    const kindOpts = KIND_ORDER.map((k) => [k, KINDS[k].ko]);
    const divOpts = orderedDivs(set).map((d) => [d, DIVS[d].ko]); // 설정 순서 (spec 14.3)

    let rangeHtml = '';
    if (!this.editId) {
      const days = s.range ? expandRange(s.date, s.endDate).length : 0;
      rangeHtml = `
        <label class="switch">
          <input type="checkbox" id="${this.id('range')}" data-f="range"${s.range ? ' checked' : ''}>
          <span class="switch-track"></span><span class="small strong">기간으로 입력</span>
        </label>
        ${s.range ? `<div class="field">
          <div class="label-row"><label class="label" for="${this.id('end')}">종료일</label>${s.endDate ? `<span class="tiny muted">(${weekdayKo(s.endDate)})</span>` : ''}</div>
          <input id="${this.id('end')}" class="input num" type="date" data-f="endDate" value="${esc(s.endDate)}" min="${esc(s.date)}"${this.showErrors && !days ? ' aria-invalid="true"' : ''}>
          <div class="hint num">${days ? `주말을 빼고 ${days}일 · 날짜별로 따로 저장됩니다` : '종료일을 고르세요. 주말은 빠집니다.'}</div>
        </div>` : ''}`;
    }

    // 교시
    let periodHtml = '';
    if (s.kind !== 'absent') {
      const n = Number(set.periodsPerDay) || 7;
      let chips = '';
      const choices = periodChoices(s.kind, n);
      const isWord = (i) => i === PERIOD_JO || i === PERIOD_JONG || i === PERIOD_UNDECIDED;
      // 지각은 맨 앞에 '미정' (교시를 아직 모를 때, 나이스 입력 전에 정함)
      if (s.kind === 'late') choices.unshift(PERIOD_UNDECIDED);
      for (const i of choices) {
        const on = s.kind === 'result' ? s.periods.includes(i) : s.period === i;
        chips += `<button type="button" class="chip chip-num${isWord(i) ? ' chip-word' : ''}" id="${this.id('p' + i)}" data-period="${i}" aria-pressed="${on}" aria-label="${i === PERIOD_UNDECIDED ? '교시 미정' : periodLabel(i)}">${isWord(i) ? periodLabel(i) : i}</button>`;
      }
      // 조회·종례는 숫자 칸보다 조금 넓게, 모두 한 줄에 둔다
      const cols = choices.map((i) => (isWord(i) ? '1.45fr' : '1fr')).join(' ');
      periodHtml = `<div class="field">
        <div class="label-row"><span class="label" id="${this.id('plabel')}">교시</span><span class="tiny muted" id="${this.id('phint')}" aria-live="polite">${periodHint(s.kind, s.period, s.periods, n)}</span></div>
        <div class="chips chips-period" role="group" aria-labelledby="${this.id('plabel')}" style="grid-template-columns: ${cols}">${chips}</div>
      </div>`;
    }

    // 사유
    const qr = (set.quickReasons || []).map((q, i) => {
      const on = s.reason === q.label && (q.tag || null) === (s.tag || null);
      return `<button type="button" class="chip" id="${this.id('qr' + i)}" data-qr="${i}" aria-pressed="${on}">${esc(q.label)}</button>`;
    }).join('');

    const multi = this.isMulti;
    return `
      ${this.multiSwitchHtml()}
      ${this.searchHtml()}
      ${multi ? this.multiHtml(noInvalid) : ''}
      <div class="${multi ? '' : 'grid-2 '}form-top">
        <div class="field">
          <div class="label-row"><label class="label" for="${this.id('date')}">${s.range ? '시작일' : '날짜'}</label><span class="tiny muted">${isDateStr(s.date) ? `(${weekdayKo(s.date)})` : ''}</span></div>
          <input id="${this.id('date')}" class="input num" type="date" data-f="date" value="${esc(s.date)}" required>
        </div>
        ${multi ? '' : `<div class="field">
          <label class="label" for="${this.id('no')}">번호</label>
          <div class="stepper"${noInvalid ? ' style="border-color: var(--color-danger)"' : ''}>
            <button type="button" class="stepper-btn" id="${this.id('dec')}" data-act="no-dec" aria-label="번호 하나 내리기">${icon('minus')}</button>
            <input id="${this.id('no')}" class="stepper-value" inputmode="numeric" pattern="[0-9]*" autocomplete="off" data-f="no" value="${esc(s.no)}" placeholder="-" aria-describedby="${this.id('nohint')}"${noInvalid ? ' aria-invalid="true"' : ''}>
            <button type="button" class="stepper-btn" id="${this.id('inc')}" data-act="no-inc" aria-label="번호 하나 올리기">${icon('plus')}</button>
          </div>
          <span class="sr-only" id="${this.id('nohint')}">1부터 ${set.studentCount}까지</span>
        </div>`}
      </div>
      ${rangeHtml}
      <div class="field">
        <span class="label">종류</span>
        ${seg('kind', '종류', kindOpts, s.kind).replace(/data-seg-value="(\w+)"/g, (m, v) => `${m} id="${this.id('kind-' + v)}"`)}
      </div>
      <div class="field">
        <span class="label">구분</span>
        ${seg('div', '구분', divOpts, s.div).replace(/data-seg-value="(\w+)"/g, (m, v) => `${m} id="${this.id('div-' + v)}"`)}
      </div>
      ${periodHtml}
      <div class="field">
        <label class="label" for="${this.id('reason')}">사유</label>
        ${qr ? `<div class="chips" style="margin-bottom: var(--sp-2)">${qr}</div>` : ''}
        <input id="${this.id('reason')}" class="input" type="text" data-f="reason" value="${esc(s.reason)}" placeholder="사유 직접 입력" maxlength="60">
      </div>
      ${this.docsHtml(parent, parentBlocked)}
      ${parentBlocked ? `<div class="alert alert-block" role="alert">
        ${icon('alert')}
        <div class="alert-body">
          <strong class="alert-title">저장할 수 없습니다</strong>
          ${esc(parent.message)}
          <div class="alert-actions">
            ${s.tag === 'periodPain' ? '' : '<button type="button" class="btn btn-secondary btn-sm" data-act="to-prescription">처방전으로 바꾸기</button>'}
            <button type="button" class="btn btn-secondary btn-sm" data-act="to-sago">미인정으로 바꾸기</button>
            ${multi ? '<button type="button" class="btn btn-secondary btn-sm" data-act="drop-parent">이 학생 빼기</button>' : ''}
          </div>
        </div>
      </div>` : ''}
      ${painWarn ? `<div class="alert alert-info" role="alert">
        ${icon('info')}
        <div class="alert-body">
          <strong class="alert-title">확인이 필요합니다</strong>
          ${esc(pain.message)} 학교 규정을 확인하고 저장하세요.
          <div class="alert-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-act="confirm-pain">그래도 저장</button>
            ${multi ? '<button type="button" class="btn btn-secondary btn-sm" data-act="drop-pain">이 학생 빼기</button>' : ''}
          </div>
        </div>
      </div>` : ''}
      ${dupWarn && !parentBlocked ? `<div class="alert alert-info" role="alert">
        ${icon('info')}
        <div class="alert-body">
          <strong class="alert-title">같은 날 기록이 있습니다</strong>
          ${esc(this.dupMessage(dup))}
          <div class="alert-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-act="confirm-dup">그래도 저장</button>
            ${multi ? '<button type="button" class="btn btn-secondary btn-sm" data-act="drop-dup">이 학생 빼기</button>' : ''}
          </div>
        </div>
      </div>` : ''}
      ${errors.length ? `<div class="error-text" role="alert">${errors.map(esc).join('<br>')}</div>` : ''}
      <div class="form-footer">
        <button type="submit" class="btn btn-primary btn-block btn-lg" id="${this.id('save')}"${parentBlocked || painWarn || dupWarn ? ' disabled' : ''}>${this.editId ? '수정 저장' : multi && this.targetNos().length ? `${this.targetNos().length}명 저장` : '저장'}</button>
      </div>`;
  }

  docsHtml(parent, blocked) {
    const s = this.state;
    const set = this.settings;
    const no = Number(s.no);
    const validNo = no >= 1 && no <= set.studentCount;
    const ym = yearMonthOf(s.date);
    const mw = monthWord(s.date);
    const check = (i, label) => {
      const d = s.docs[i];
      return `<label class="check">
        <input type="checkbox" id="${this.id('doc' + i)}" data-doc-check="${i}"${d.submitted ? ' checked' : ''}>
        <span class="check-box"></span><span class="check-label">${esc(label)}</span></label>`;
    };

    if (s.tag === 'fieldTrip') {
      return `<div class="field" role="group" aria-labelledby="${this.id('dlabel')}">
        <span class="label" id="${this.id('dlabel')}">증빙서류</span>
        ${check(0, '체험학습 신청서 받음')}
        ${check(1, '체험학습 보고서 받음')}
        <div class="hint">보고서는 체험이 끝난 다음 날부터 미제출로 표시됩니다.</div>
      </div>`;
    }
    if (s.tag === 'periodPain') {
      const used = validNo ? countPeriodPain(store.data.records, no, ym, this.editId) : 0;
      const limit = Number(set.periodPainLimit ?? 1);
      const counts = !!set.periodPainCountsParentNote;
      const pUsed = validNo && counts ? countParentNotes(store.data.records, no, ym, this.editId, set) : 0;
      const pLimit = Number(set.parentNoteLimit ?? 2);
      return `<div class="field" role="group" aria-labelledby="${this.id('dlabel')}">
        <div class="label-row"><span class="label" id="${this.id('dlabel')}">증빙서류</span>${validNo ? quota(used, limit, `${mw} 생리통 ${used}/${limit}회`) : ''}</div>
        <div class="row-between"><span class="small strong" id="${this.id('docname-pain')}">학부모확인서</span>${validNo && counts ? quota(pUsed, pLimit, `학부모확인서 ${pUsed}/${pLimit}회`) : ''}</div>
        ${s.docs.length ? check(0, '서류 받음') : ''}
        <div class="hint">${counts ? '생리통 학부모확인서도 학부모확인서 월 한도에 포함합니다 (설정).' : '질병 학부모확인서 월 한도와는 따로 셉니다.'}</div>
      </div>`;
    }
    if (s.div === 'ill') {
      const used = validNo ? countParentNotes(store.data.records, no, ym, this.editId, set) : 0;
      const limit = Number(set.parentNoteLimit ?? 2);
      const usedRecs = validNo && used >= limit ? parentNoteRecords(store.data.records, no, ym, this.editId, set) : [];
      const type = s.docs[0]?.type || 'parentNote';
      return `<div class="field">
        <div class="label-row">
          <label class="label" for="${this.id('doctype')}">증빙서류</label>
          ${validNo ? quota(used, limit, `${mw} 학부모확인서 ${used}/${limit}회`) : ''}
        </div>
        <select id="${this.id('doctype')}" class="select" data-f="doctype"${blocked ? ' aria-invalid="true" style="border-color: var(--color-danger)"' : ''}>
          ${ILL_DOC_TYPES.map((t) => `<option value="${t}"${t === type ? ' selected' : ''}>${DOC_TYPES[t].ko}</option>`).join('')}
        </select>
        ${usedRecs.length ? `<div class="hint num">${no}번 사용: ${usedRecs.map((r) => formatDateKo(r.date, false)).join(', ')}</div>` : ''}
        ${check(0, '서류 받음')}
      </div>`;
    }
    if (s.div === 'sago') {
      return `<div class="field"><span class="label">증빙서류</span><div class="hint" style="margin-top:0">미인정은 증빙서류가 없습니다.</div></div>`;
    }
    if (s.div === 'undecided') {
      // 구분 미정: 서류 영역 대신 안내 (spec 13.1)
      return `<div class="alert alert-info" id="${this.id('undecided-note')}">${icon('info')}<div class="alert-body">나이스 입력 전에 구분을 정해야 합니다. 학교 PC 확장프로그램에서도 정할 수 있습니다.</div></div>`;
    }
    // 기타, 출석인정(태그 없음)
    const d = s.docs[0] || { name: '' };
    return `<div class="field">
      <label class="label" for="${this.id('docname')}">증빙서류</label>
      <input id="${this.id('docname')}" class="input" type="text" data-f="docname" value="${esc(d.name || '')}" placeholder="서류 이름 (예: 경조사 확인서)" maxlength="40">
      ${s.docs.length ? check(0, '서류 받음') : ''}
    </div>`;
  }

  errors() {
    const out = [];
    const s = this.state;
    if (s.range && !this.editId && !expandRange(s.date, s.endDate).length) out.push('종료일을 확인하세요. 주말만 고르면 저장할 수 없습니다.');
    if (this.isMulti && !this.targetNos().length) out.push('학생을 한 명 이상 고르세요.');
    const d = this.drafts()[0] || createRecord({ date: s.date, no: this.isMulti ? 1 : Number(s.no), kind: s.kind, div: s.div });
    for (const m of validateRecord(d, this.settings)) if (!out.includes(m)) out.push(m);
    return out;
  }

  // ---------- 이벤트 ----------
  onClick(e) {
    const opt = e.target.closest('[data-pick]');
    if (opt && this.el.contains(opt)) { this.pick(opt.dataset.pick); return; }
    const t = e.target.closest('button');
    if (!t || !this.el.contains(t)) return;
    const s = this.state;
    if (!t.dataset.act || !t.dataset.act.startsWith('confirm-')) { s.confirmPain = false; s.confirmDup = false; }
    if (t.dataset.tog) {
      const n = Number(t.dataset.tog);
      s.nos = s.nos.includes(n) ? s.nos.filter((x) => x !== n) : [...s.nos, n];
      this.render();
      return;
    }
    if (t.dataset.unpick) {
      const n = Number(t.dataset.unpick);
      s.nos = s.nos.filter((x) => x !== n);
      this.render();
      toast(`${josa(stuLabel(n), '을', '를')} 뺐습니다`);
      return;
    }
    if (t.dataset.segValue) {
      const name = t.closest('[data-seg]').dataset.seg;
      const v = t.dataset.segValue;
      if (name === 'kind' && v !== s.kind) {
        s.kind = v; s.period = null; s.periods = [];
      } else if (name === 'div' && v !== s.div) {
        s.div = v;
        if (v !== 'injung') s.tag = null;
        s.docs = docsFor(s.div, s.tag, s.docs);
      }
      this.render();
      return;
    }
    if (t.dataset.period) {
      const p = Number(t.dataset.period);
      if (s.kind === 'result') {
        s.periods = s.periods.includes(p) ? s.periods.filter((x) => x !== p) : [...s.periods, p].sort((a, b) => a - b);
      } else {
        s.period = s.period === p ? null : p;
      }
      this.render();
      return;
    }
    if (t.dataset.qr != null) {
      const q = this.settings.quickReasons[Number(t.dataset.qr)];
      const on = s.reason === q.label && (q.tag || null) === (s.tag || null);
      if (on) {
        s.reason = ''; s.tag = null;
      } else {
        s.reason = q.label;
        if (q.div) s.div = q.div;
        if (q.kind && q.kind !== s.kind) { s.kind = q.kind; s.period = null; s.periods = []; }
        s.tag = q.tag || null;
      }
      s.confirmPain = false;
      s.docs = docsFor(s.div, s.tag, s.docs);
      this.render();
      return;
    }
    const act = t.dataset.act;
    if (!act) return;
    const max = this.settings.studentCount;
    if (act === 'no-dec' || act === 'no-inc') {
      const cur = Number(s.no) || 0;
      let n = act === 'no-inc' ? cur + 1 : cur - 1;
      if (n < 1) n = act === 'no-inc' ? 1 : max;
      if (n > max) n = 1;
      s.no = n;
      this.render();
    } else if (act === 'to-prescription') {
      s.docs = [{ type: 'prescription', submitted: s.docs[0]?.submitted || false, submittedAt: null }];
      this.render();
      document.getElementById(this.id('doctype'))?.focus();
    } else if (act === 'to-sago') {
      s.div = 'sago'; s.tag = null; s.docs = [];
      this.render();
      document.getElementById(this.id('div-sago'))?.focus();
    } else if (act === 'nos-clear') {
      s.nos = [];
      this.render();
    } else if (act === 'board') {
      s.board = !s.board;
      this.render();
      document.getElementById(this.id('board'))?.focus();
    } else if (act === 'nos-add') {
      this.addPasted(this.el.querySelector(`#${this.id('nospaste')}`));
    } else if (act === 'drop-parent' || act === 'drop-pain' || act === 'drop-dup') {
      const c = this.checks();
      const drop = act === 'drop-dup' ? c.dup.map((x) => x.no) : (act === 'drop-parent' ? c.parent : c.pain).nos || [];
      s.nos = s.nos.filter((n) => !drop.includes(n));
      this.render();
      toast(`${new Set(drop).size}명을 뺐습니다`);
    } else if (act === 'confirm-pain' || act === 'confirm-dup') {
      // 보이는 확인형 경고(생리통 한도, 같은 날 기록)를 한 번에 확인
      s.confirmPain = true;
      s.confirmDup = true;
      this.save();
    }
  }

  onInput(e) {
    const f = e.target.dataset.f;
    const s = this.state;
    if (f === 'reason') {
      s.reason = e.target.value;
      // 사유 글자와 태그 맞추기: 태그 붙은 칩 이름과 똑같이 쓰면 그 칩을 누른 것과 같게,
      // 태그 칩 이름이 사유에서 빠지면 태그 해제 (예: '생리통' → '두통')
      const text = s.reason.trim();
      const tagged = (this.settings.quickReasons || []).filter((q) => q.tag);
      const exact = tagged.find((q) => q.label === text);
      let retag = false;
      if (exact && s.tag !== exact.tag) {
        s.div = exact.div || 'injung';
        if (exact.kind && exact.kind !== s.kind) { s.kind = exact.kind; s.period = null; s.periods = []; }
        s.tag = exact.tag;
        retag = true;
      } else if (s.tag && !tagged.some((q) => q.tag === s.tag && text.includes(q.label))) {
        s.tag = null;
        retag = true;
      }
      if (retag) {
        s.confirmPain = false;
        s.docs = docsFor(s.div, s.tag, s.docs);
        this.render();
        return;
      }
      // 칩 눌림 상태만 갱신 (다시 그리지 않음)
      this.el.querySelectorAll('[data-qr]').forEach((b) => {
        const q = this.settings.quickReasons[Number(b.dataset.qr)];
        b.setAttribute('aria-pressed', String(s.reason.trim() === q.label && (q.tag || null) === (s.tag || null)));
      });
    } else if (f === 'nsearch') {
      this.q = e.target.value;
      this.sIdx = -1;
      this.updateSearch();
    } else if (f === 'no') {
      const digits = e.target.value.replace(/\D/g, '').slice(0, 3);
      s.no = digits ? Number(digits) : '';
      this.render();
    } else if (f === 'docname') {
      if (s.docs[0]) s.docs[0].name = e.target.value;
    }
  }

  onChange(e) {
    const f = e.target.dataset.f;
    const s = this.state;
    if (f === 'date' || f === 'endDate' || f === 'range' || f === 'no' || f === 'multi') { s.confirmPain = false; s.confirmDup = false; }
    if (f === 'multi') {
      s.multi = e.target.checked;
      // 켜면 지금 고른 학생을 첫 학생으로, 끄면 첫 학생을 번호 칸으로
      if (s.multi) { s.nos = Number(s.no) >= 1 ? [Number(s.no)] : []; } else { s.no = s.nos[0] || ''; s.nos = []; }
      this.q = ''; this.sIdx = -1;
      this.render();
      return;
    }
    if (f === 'nospaste') { if (e.target.value.trim()) this.addPasted(e.target); return; }
    if (f === 'date') { s.date = e.target.value || todayStr(); if (s.endDate && s.endDate < s.date) s.endDate = s.date; this.render(); }
    else if (f === 'endDate') { s.endDate = e.target.value; this.render(); }
    else if (f === 'range') { s.range = e.target.checked; if (s.range && !s.endDate) s.endDate = s.date; this.render(); }
    else if (f === 'doctype') { s.docs = [{ type: e.target.value, submitted: s.docs[0]?.submitted || false, submittedAt: null }]; this.render(); }
    else if (f === 'no') {
      if (s.no !== '' && s.no > this.settings.studentCount) { s.no = this.settings.studentCount; this.render(); }
    } else if (e.target.dataset.docCheck != null) {
      const d = s.docs[Number(e.target.dataset.docCheck)];
      if (d) { d.submitted = e.target.checked; d.submittedAt = e.target.checked ? new Date().toISOString() : null; d.updatedAt = new Date().toISOString(); }
    }
  }

  save() {
    const errs = this.errors();
    if (errs.length) {
      this.showErrors = true;
      this.render();
      toast(errs[0], { danger: true });
      return;
    }
    const { drafts, parent, pain, dup } = this.checks();
    if (!parent.ok && this.state.docs.some((d) => d.type === 'parentNote')) { this.render(); return; }
    if (!pain.ok && this.state.tag === 'periodPain' && !this.state.confirmPain) { this.render(); return; }
    if (dup.length && !this.state.confirmDup) { this.render(); return; }
    const failMsg = '이 기기에 저장하지 못했습니다. 저장 공간을 확인하세요.';
    const first = drafts[0];
    const multiNos = this.isMulti ? this.targetNos() : null;
    const label = multiNos ? `${multiNos.length}명 ${describeKind(first)}` : `${stuLabel(first.no)} ${describeKind(first)}`;
    if (this.editId) {
      const { id, createdAt, groupId, neis, ...fields } = first;
      if (!updateRecord(this.editId, fields)) { toast(failMsg, { danger: true }); return; }
      toast(`${label} 기록을 수정했습니다`);
      this.onDone?.('updated');
      return;
    }
    // 새 서류 항목에 시각 표시
    const now = new Date().toISOString();
    for (const d of drafts) d.docs = d.docs.map((x) => ({ ...x, updatedAt: x.updatedAt || now }));
    if (!addRecords(drafts)) { toast(failMsg, { danger: true }); return; }
    if (multiNos) {
      // 여러 명: 방금 만든 기록을 한꺼번에 지우는 되돌리기
      const ids = drafts.map((d) => d.id);
      const days = drafts.length / multiNos.length;
      toast(`${label} 기록 ${drafts.length}건을 저장했습니다${days > 1 ? ` (${days}일씩)` : ''}`, {
        action: '되돌리기',
        onAction: () => { deleteRecords(ids); toast(`${drafts.length}건 저장을 취소했습니다`); },
      });
    } else {
      toast(drafts.length > 1 ? `${label} ${drafts.length}일 기록을 저장했습니다` : `${label} 기록을 저장했습니다`);
    }
    this.state = this.blank(this.state);
    this.q = ''; this.sIdx = -1; this.live = '';
    this.showErrors = false;
    this.render();
    this.onDone?.('added', drafts);
  }
}

function safeSel(el) {
  try { return el.selectionStart; } catch { return null; }
}
