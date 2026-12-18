// 시작 화면의 '우리 학교 행사 목록' (자율·진로 점검용). 날짜는 어떤 꼴로 넣어도 기재요령 꼴(2026.03.04., 기간 2026.03.04.-2026.03.06.)로 바꿔 보여 준다.
import { h, clear } from './dom.js';
import { S, settings, saveSettings, recheck, schoolYear } from './state.js';
import { parseEventList, parseEventSheet, pickEventSheets, mergeEventResults, applyEventEdits, eventLabel } from '../rules/events.js';
import { EXTENSIONS, LIMITS } from './sheet.js';
import { announce, confirmBox } from './ui.js';

let draft = null; // 고치는 중인 글 (null 이면 저장된 목록)
let note = null; // { kind, text }
let book = null; // 올린 엑셀: { file, names, rows(name) } (저장하거나 닫으면 null)
let sheetPick = ''; // '*' 이면 자율·자치·진로 시트 모두
let gradePick = '';
let edits = new Map(); // 엑셀 미리 보기에서 고친 행사명: '원래 이름|날짜' -> 새 이름
let skips = new Set(); // 엑셀 미리 보기에서 뺀 행사: '원래 이름|날짜'

const evKey = (e) => `${e.name}|${e.date}`;
const cleanName = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
const applyEdits = (events) => applyEventEdits(events, edits, skips);

/** 고른 시트·학년으로 엑셀 읽기 */
function readBook() {
  const sheets = sheetPick === '*' ? pickEventSheets(book.names) : [sheetPick];
  const results = sheets.map((sheet) => ({ sheet, r: parseEventSheet(book.rows(sheet), { year: schoolYear(), grade: Number(gradePick) || null }) }));
  return { sheets, results, merged: mergeEventResults(results) };
}

export function eventCard({ render }) {
  if (draft === null) draft = settings.events.map((e) => `${e.name}\t${e.date}`).join('\n');
  const preview = h('div', { class: 'stack', 'aria-live': 'polite' });
  const paint = () => {
    const year = schoolYear();
    const r = parseEventList(draft, year);
    // 줄마다 읽어 미리 보기 칸과 글의 줄을 잇는다 (행사명을 고치면 그 줄만 바꿈)
    const lines = draft.split(/\r\n|\r|\n/);
    const seen = new Set();
    const rows = [];
    lines.forEach((line, i) => {
      const e = parseEventList(line, year).events[0];
      if (!e || seen.has(evKey(e))) return;
      seen.add(evKey(e));
      rows.push({ e, i });
    });
    const rename = (i, date, value) => {
      const name = cleanName(value);
      lines[i] = name ? `${name}\t${date}` : '';
      draft = lines.filter((l, j) => j !== i || l).join('\n');
      area.value = draft;
      paint();
      note = null;
    };
    clear(preview,
      rows.length ? h('div', { class: 'table-wrap' }, h('table', null,
        h('caption', { class: 'sr-only' }, '읽은 행사 미리 보기 (행사명을 고칠 수 있음)'),
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, '행사명 (고칠 수 있음)'), h('th', { scope: 'col' }, '날짜 (기재요령 꼴로 바꿈)'))),
        h('tbody', null, rows.map(({ e, i }) => h('tr', null,
          h('td', null, h('input', { type: 'text', class: 'event-name-input', value: e.name, maxlength: '60', 'aria-label': `${e.date} 행사명`,
            onchange: (ev) => rename(i, e.date, ev.target.value),
            onkeydown: (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); ev.target.blur(); } } })),
          h('td', { class: 'num' }, e.date)))))) : null,
      rows.length ? h('p', { class: 'muted' }, '행사명 칸을 고치면 위 글에도 바로 바뀝니다. 다 고친 뒤 [행사 목록 저장]을 누르세요. 이름을 지우면 그 행사는 빠집니다.') : null,
      r.errors.length ? h('div', { class: 'alert alert-warn' }, h('p', null, `읽지 못한 줄 ${r.errors.length}개`), h('ul', null, r.errors.slice(0, 8).map((x) => h('li', null, x)))) : null,
      draft.trim() && !r.events.length && !r.errors.length ? h('p', { class: 'muted' }, '읽은 행사가 없습니다.') : null);
    return r;
  };
  const save = (r, how) => {
    if (!r.events.length) { note = { kind: 'error', text: '읽은 행사가 없습니다. 한 줄에 행사명과 날짜를 적어 주세요.' }; render(); return; }
    settings.events = r.events;
    saveSettings();
    if (S.items.length) recheck();
    draft = r.events.map((e) => `${e.name}\t${e.date}`).join('\n');
    note = { kind: r.errors.length ? 'warn' : 'ok', text: `${how} 행사 ${r.events.length}개를 저장했습니다. 날짜는 기재요령 꼴로 바꿨습니다.${r.errors.length ? ` 읽지 못한 줄 ${r.errors.length}개는 뺐습니다.` : ''}` };
    render();
    announce(`행사 ${r.events.length}개를 저장했습니다.`);
  };
  const onFile = async (input) => {
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    const ext = f.name.toLowerCase().split('.').pop();
    if (!EXTENSIONS.includes(ext) || f.size > LIMITS.bytes) { note = { kind: 'error', text: '5MB 이하의 엑셀(.xlsx, .xls) 또는 .csv 파일만 열 수 있습니다.' }; render(); return; }
    try {
      const X = window.XLSX;
      const buf = new Uint8Array(await f.arrayBuffer());
      const wb = ext === 'csv' ? X.read(new TextDecoder().decode(buf), { type: 'string', sheetRows: 1000 }) : X.read(buf, { type: 'array', sheetRows: 1000, cellFormula: false, cellHTML: false });
      const cache = new Map();
      book = {
        file: f.name,
        names: [...wb.SheetNames],
        rows: (name) => {
          if (!cache.has(name)) cache.set(name, wb.Sheets[name] ? X.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: '', blankrows: true }) : []);
          return cache.get(name);
        },
      };
      edits = new Map(); skips = new Set();
      const picked = pickEventSheets(book.names);
      sheetPick = picked.length > 1 ? '*' : picked[0] || book.names[0] || '';
      note = null;
      render();
      document.getElementById('event-sheet')?.focus();
    } catch { book = null; note = { kind: 'error', text: '파일을 읽지 못했습니다. 엑셀에서 다시 저장한 뒤 올려 주세요.' }; render(); }
  };
  const bookPanel = () => {
    if (!book) return null;
    const { sheets, results, merged } = readBook();
    const saveBtnText = () => `이 행사 ${applyEdits(merged.events).length}개로 목록 바꾸기`;
    const refreshBtn = () => { const b = document.getElementById('event-book-save'); if (b) { const n = applyEdits(merged.events).length; b.textContent = saveBtnText(); b.disabled = !n; } };
    const matched = pickEventSheets(book.names).filter((n) => /자율|자치|진로/.test(n));
    const sheetSel = h('select', { id: 'event-sheet', onchange: (e) => { sheetPick = e.target.value; render(); document.getElementById('event-sheet')?.focus(); } },
      matched.length > 1 ? h('option', { value: '*' }, `자율·진로 시트 모두 (${matched.join(', ')})`) : null,
      book.names.map((n) => h('option', { value: n }, n)));
    sheetSel.value = sheetPick;
    const gradeSel = h('select', { id: 'event-grade', onchange: (e) => { gradePick = e.target.value; render(); document.getElementById('event-grade')?.focus(); } },
      h('option', { value: '' }, '모든 학년'), [1, 2, 3].map((g) => h('option', { value: String(g) }, `${g}학년`)));
    gradeSel.value = gradePick;
    const how = results.map(({ sheet, r }) => (r.columns
      ? `'${sheet}' 시트 ${r.columns.header}행 머리글에서 날짜 ${r.columns.date}열, 행사 ${r.columns.name}열${r.columns.grade ? `, 학년 ${r.columns.grade}열` : ''}을 읽었습니다.`
      : `'${sheet}' 시트에 '날짜'·'내용' 머리글이 없어 줄마다 행사명과 날짜를 찾았습니다.`));
    return h('section', { class: 'card stack', 'aria-labelledby': 'event-book-title' },
      h('h3', { id: 'event-book-title' }, `엑셀에서 행사 가져오기 · ${book.file}`),
      h('div', { class: 'row' },
        h('label', null, '시트 ', sheetSel),
        h('label', null, '학년 ', gradeSel)),
      ...how.map((t) => h('p', { class: 'muted' }, t)),
      h('p', { 'aria-live': 'polite' }, h('strong', null, `행사 ${merged.events.length}개`),
        merged.skippedGrade ? ` · 학년이 달라 뺀 것 ${merged.skippedGrade}개` : '',
        merged.errors.length ? ` · 읽지 못한 줄 ${merged.errors.length}개` : ''),
      merged.events.length ? h('div', { class: 'table-wrap' }, h('table', null,
        h('caption', { class: 'sr-only' }, '엑셀에서 읽은 행사 미리 보기'),
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, '넣기'), h('th', { scope: 'col' }, '행사명 (고칠 수 있음)'), h('th', { scope: 'col' }, '날짜 (기재요령 꼴)'))),
        h('tbody', null, merged.events.map((e) => {
          const k = evKey(e);
          return h('tr', null,
            h('td', null, h('input', { type: 'checkbox', checked: !skips.has(k), 'aria-label': `${e.name} 넣기`,
              onchange: (ev) => { if (ev.target.checked) skips.delete(k); else skips.add(k); refreshBtn(); } })),
            h('td', null, h('input', { type: 'text', class: 'event-name-input', value: edits.has(k) ? edits.get(k) : e.name, maxlength: '60', 'aria-label': `${e.date} 행사명 (원래: ${e.name})`,
              oninput: (ev) => { if (ev.target.value === e.name) edits.delete(k); else edits.set(k, ev.target.value); refreshBtn(); } })),
            h('td', { class: 'num' }, e.date));
        })))) : null,
      merged.events.length ? h('p', { class: 'muted' }, '행사명은 칸에서 바로 고칠 수 있습니다(예: 학교 이름이 들어간 행사명을 기재요령에 맞게). 넣지 않을 행사는 체크를 끄세요.') : null,
      merged.errors.length ? h('div', { class: 'alert alert-warn' }, h('ul', null, merged.errors.slice(0, 5).map((x) => h('li', null, x)))) : null,
      h('div', { class: 'row' },
        h('button', { type: 'button', id: 'event-book-save', class: 'btn btn-primary', disabled: !applyEdits(merged.events).length || null, onclick: () => {
          const r = { ...merged, events: applyEdits(merged.events) };
          book = null; edits = new Map(); skips = new Set();
          save(r, `엑셀(${sheets.join(', ')})에서`);
        } }, saveBtnText()),
        h('button', { type: 'button', class: 'btn', onclick: () => { book = null; edits = new Map(); skips = new Set(); render(); } }, '닫기')));
  };
  const fileIn = h('input', { type: 'file', id: 'event-file', accept: '.xlsx,.xls,.csv', hidden: true, 'aria-label': '행사 목록 파일', onchange: (e) => onFile(e.target) });
  const area = h('textarea', {
    id: 'event-list', rows: 5, value: draft,
    placeholder: '학생자치회 임원 선거\t3/15\n체육대회 2026.5.14~15\n진로의 날(26.6.3 수)',
    oninput: (e) => { draft = e.target.value; paint(); },
  });
  const card = h('details', { class: 'card stack', open: !settings.events.length || !!book || null },
    h('summary', null, `3. 우리 학교 행사 목록 (자율·진로 점검용, 선택) · 저장된 행사 ${settings.events.length}개`),
    bookPanel(),
    h('p', { class: 'muted' }, '한 줄에 행사 하나: 행사명과 날짜(또는 기간). 날짜는 3/15, 2026-5-14, 5월 14일, 26.6.3(수), 5.14~15처럼 섞여 있어도 2026.03.15., 2026.05.14.-2026.05.15. 꼴로 저절로 바꿉니다. 자율·진로 글의 행사명(날짜)가 이 목록과 같은지 봅니다.'),
    note ? h('div', { class: `alert ${note.kind === 'error' ? 'alert-danger' : note.kind === 'warn' ? 'alert-warn' : ''}`, role: 'status' }, note.text) : null,
    h('label', { for: 'event-list' }, '행사 목록 붙여넣기 (엑셀에서 행사명·날짜 두 열을 복사해도 됩니다)'),
    area,
    preview,
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn btn-primary', onclick: () => save(parseEventList(draft, schoolYear()), '붙여넣은') }, '행사 목록 저장'),
      h('button', { type: 'button', class: 'btn', onclick: () => fileIn.click() }, '엑셀·CSV 파일 올리기'), fileIn,
      h('span', { class: 'muted' }, '학교 생기부 안내 엑셀도 그대로: 자율·진로 시트의 날짜·활동내용 칸을 찾아 읽습니다.'),
      settings.events.length ? h('button', { type: 'button', class: 'btn', onclick: async () => {
        if (!(await confirmBox('행사 목록 지우기', '이 브라우저에 저장한 행사 목록을 지웁니다.', '지우기'))) return;
        settings.events = []; saveSettings(); if (S.items.length) recheck(); draft = ''; note = null; render(); announce('행사 목록을 지웠습니다.');
      } }, '목록 지우기') : null),
    settings.events.length ? h('p', { class: 'muted' }, `저장된 행사: ${settings.events.slice(0, 5).map(eventLabel).join(', ')}${settings.events.length > 5 ? ` 외 ${settings.events.length - 5}개` : ''}`) : h('p', { class: 'muted' }, '저장된 행사가 없으면 행사 점검은 하지 않습니다.'));
  paint();
  return card;
}
