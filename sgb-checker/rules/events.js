// 학교 행사 목록 점검 (자율·진로): 글의 '행사명(날짜)'가 학교 행사 목록과 이름·날짜 모두 같은지.
// 날짜 형식은 기재요령(중 77, 고 82): 하루 2026.03.04. / 기간 2026.03.04.-2026.07.08.
// 순수 모듈 (DOM 없음).

export const EVENT_AREAS = ['autonomy', 'career'];
export const MAX_EVENTS = 300;

const p2 = (n) => String(n).padStart(2, '0');

/**
 * 날짜 하나 -> 'YYYY.MM.DD.'. 못 읽으면 null.
 * '2026-5-14', '2026.05.14', '2026/5/14', '20260514', '2026년 5월 14일', '26.5.14', '5.14'·'5/14'·'5월 14일'(year 필요),
 * 뒤의 요일 '(수)'·'수요일', 전각 숫자, 끝의 마침표도 받는다.
 */
function oneDate(raw, year) {
  const s = String(raw ?? '')
    .replace(/[０-９．／－]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/\s+[월화수목금토일]\s*$/, '')
    .replace(/[(（]\s*[월화수목금토일]\s*(요일)?\s*[)）]/g, '')
    .replace(/[월화수목금토일]요일/g, '')
    .trim().replace(/\s+/g, '').replace(/[.]+$/, '.');
  let r = s.match(/^(\d{4})[.\-/년](\d{1,2})[.\-/월](\d{1,2})[.일]?$/) || s.match(/^(\d{4})(\d{2})(\d{2})$/);
  let y; let m; let d;
  if (r) [, y, m, d] = r;
  else if ((r = s.match(/^(\d{2})[.\-/](\d{1,2})[.\-/](\d{1,2})\.?$/))) { [, y, m, d] = r; y = `20${y}`; }
  else if ((r = s.match(/^(\d{1,2})[.\-/월](\d{1,2})[.일]?$/)) && year) { [, m, d] = r; y = String(year); } else return null;
  const dt = new Date(+y, +m - 1, +d);
  if (dt.getFullYear() !== +y || dt.getMonth() !== +m - 1 || dt.getDate() !== +d) return null;
  return `${+y}.${p2(+m)}.${p2(+d)}.`;
}

/** 날짜 또는 기간을 기재요령 꼴로. 못 읽으면 null */
export function canonDate(raw, year) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const parts = s.split(/\s*[~〜∼–]\s*|\s+-\s+|(?<=[.일])\s*-\s*(?=\d)/);
  if (parts.length > 2) return null;
  const a = oneDate(parts[0], year);
  if (!a) return null;
  if (parts.length === 1) return a;
  // 끝 날짜가 '6'·'6일'처럼 날만 있으면 시작과 같은 달
  const dayOnly = String(parts[1]).trim().match(/^(\d{1,2})\s*일?\.?$/);
  const b = dayOnly ? oneDate(`${a.slice(0, 8)}${dayOnly[1]}`, null) : oneDate(parts[1], +a.slice(0, 4));
  if (!b || b < a) return null;
  return b === a ? a : `${a}-${b}`;
}

/** canonDate 로 못 읽으면 '3/4-3/6'·'2026.3.4-3.6' 처럼 붙은 '-' 를 기간 구분으로 보고 다시 읽는다 */
export function flexibleDate(raw, year) {
  const first = canonDate(raw, year);
  if (first) return first;
  const s = String(raw ?? '').trim();
  for (let i = s.indexOf('-'); i > 0; i = s.indexOf('-', i + 1)) {
    const a = oneDate(s.slice(0, i), year);
    if (!a) continue;
    const r = canonDate(`${a}~${s.slice(i + 1)}`, year);
    if (r) return r;
  }
  return null;
}

/**
 * 행사 목록 읽기. 줄마다 '행사명<탭|쉼표|공백>날짜' 또는 '행사명(날짜)'. 표(2차원 배열)도 받는다 (앞 칸 이름, 뒤 칸 날짜).
 * 머리글 줄(행사명, 날짜)은 건너뛴다. 반환 { events: [{ name, date }], errors: [줄 안내] }
 */
export function parseEventList(input, year) {
  const rows = Array.isArray(input) ? input : String(input ?? '').split(/\r\n|\r|\n/).map((l) => [l]);
  const events = [];
  const errors = [];
  const seen = new Set();
  rows.forEach((row, i) => {
    const cells = (Array.isArray(row) ? row : [row]).map((c) => String(c ?? '').trim()).filter(Boolean);
    if (!cells.length) return;
    let name; let rawDate;
    if (cells.length >= 2) { [name, rawDate] = [cells[0], cells.slice(1).join(' ')]; } else {
      const line = cells[0];
      const m = line.match(/^(.+?)\s*\(([^()]+)\)\s*$/) || line.match(/^(.+?)[\t,]\s*(.+)$/) || line.match(/^(.+?)\s+(\d{4}[.\-/년][\s\S]*|\d{8}[\s\S]*|\d{2}[.\-/]\d{1,2}[.\-/]\d{1,2}[\s\S]*|\d{1,2}\s*[.\-/월]\s*\d{1,2}[\s\S]*)$/);
      if (!m) { errors.push(`${i + 1}째 줄: 행사명과 날짜를 나눌 수 없습니다 ('${line.slice(0, 30)}')`); return; }
      [, name, rawDate] = m;
    }
    if (/^(행사|행사명|이름)$/.test(name) && /날짜|일자|기간/.test(rawDate)) return; // 머리글
    const date = flexibleDate(rawDate, year);
    if (!date) { errors.push(`${i + 1}째 줄: '${rawDate.slice(0, 30)}'을(를) 날짜로 읽을 수 없습니다 (예: 2026.03.04. 또는 2026.03.04.-2026.03.06.)`); return; }
    name = name.replace(/\s+/g, ' ').slice(0, 60);
    const k = `${name}|${date}`;
    if (seen.has(k)) return;
    seen.add(k);
    events.push({ name, date });
  });
  if (events.length > MAX_EVENTS) { errors.push(`행사는 ${MAX_EVENTS}개까지만 씁니다.`); events.length = MAX_EVENTS; }
  return { events, errors };
}

export const eventLabel = (e) => `${e.name}(${e.date})`;

/**
 * 글의 행사 표기 점검. events: [{ name, date }] (canonDate 를 거친 것)
 * - event-date: 이름은 목록과 같은데 날짜가 다름 (고칠 값 있음)
 * - event-name: 날짜는 목록에 있는데 앞의 이름이 목록과 다름
 * - event-unknown: 괄호 속 날짜가 목록에 없음
 * - event-no-date: 목록의 행사 이름 뒤에 날짜가 없음 (고칠 값 있음)
 */
export function checkEvents(text, events, year) {
  const t = String(text ?? '');
  const list = (Array.isArray(events) ? events : []).filter((e) => e?.name && e?.date);
  if (!list.length || !t) return [];
  // 같은 이름의 행사가 여러 번 있을 수 있음 (예: 학급자치회의를 달마다): 이름마다 날짜 여러 개
  const datesOf = new Map();
  for (const e of list) {
    if (!datesOf.has(e.name)) datesOf.set(e.name, []);
    if (!datesOf.get(e.name).includes(e.date)) datesOf.get(e.name).push(e.date);
  }
  const names = [...datesOf.keys()].sort((a, b) => b.length - a.length);
  const someDates = (ds) => (ds.length > 3 ? `${ds.slice(0, 3).join(', ')} 외 ${ds.length - 3}개` : ds.join(', '));
  const out = [];
  const covered = []; // 이미 날짜가 붙어 있는 이름 위치
  for (const m of t.matchAll(/\(([^()]{4,40})\)/g)) {
    const canon = canonDate(m[1], year);
    if (!canon) continue;
    const before = t.slice(0, m.index).replace(/\s+$/, '');
    const byName = names.find((n) => before.endsWith(n));
    if (byName) {
      covered.push(before.length - byName.length);
      const ds = datesOf.get(byName);
      if (!ds.includes(canon)) {
        out.push(ds.length === 1
          ? { ruleId: 'event-date', level: 'warn', start: m.index + 1, end: m.index + 1 + m[1].length, fix: ds[0], reason: `학교 행사 목록의 '${byName}' 날짜는 ${ds[0]}` }
          : { ruleId: 'event-date', level: 'warn', start: m.index + 1, end: m.index + 1 + m[1].length, reason: `학교 행사 목록의 '${byName}' 날짜는 ${someDates(ds)} 가운데 하나` });
      }
      continue;
    }
    const byDate = list.filter((e) => e.date === canon);
    if (byDate.length) {
      out.push({ ruleId: 'event-name', level: 'warn', start: m.index, end: m.index + m[0].length, reason: `이 날짜의 학교 행사는 ${byDate.map((e) => `'${e.name}'`).join(', ')}. 앞의 행사 이름을 목록과 똑같이 씀` });
    } else {
      out.push({ ruleId: 'event-unknown', level: 'warn', start: m.index, end: m.index + m[0].length, reason: '학교 행사 목록에 없는 날짜. 행사 이름과 날짜를 확인' });
    }
  }
  for (const name of names) {
    const ds = datesOf.get(name);
    let i = t.indexOf(name);
    while (i >= 0) {
      const after = t.slice(i + name.length);
      const inside = names.some((o) => o !== name && o.length > name.length && o.includes(name) && t.slice(Math.max(0, i - o.length), i + o.length).includes(o));
      if (!/^\s*\(/.test(after) && !inside && !covered.includes(i)) {
        out.push(ds.length === 1
          ? { ruleId: 'event-no-date', level: 'warn', start: i, end: i + name.length, fix: eventLabel({ name, date: ds[0] }), reason: `행사 이름 뒤에 날짜를 붙임: ${eventLabel({ name, date: ds[0] })}` }
          : { ruleId: 'event-no-date', level: 'warn', start: i, end: i + name.length, reason: `행사 이름 뒤에 날짜를 붙임. 목록의 '${name}' 날짜: ${someDates(ds)}` });
      }
      i = t.indexOf(name, i + name.length);
    }
  }
  return out;
}

/** 학년 칸 읽기: '1,2,3' -> [1,2,3], '3학년' -> [3], '1~3학년' -> [1,2,3]. 없으면 [] */
export function gradesOfCell(text) {
  const s = String(text ?? '');
  const out = new Set();
  for (const r of s.matchAll(/([1-6])\s*[~\-]\s*([1-6])/g)) for (let g = Number(r[1]); g <= Number(r[2]); g++) out.add(g);
  if (!out.size) for (const r of s.matchAll(/[1-6]/g)) out.add(Number(r[0]));
  return [...out].sort((a, b) => a - b);
}

const colLetter = (i) => (i < 26 ? String.fromCharCode(65 + i) : `${String.fromCharCode(64 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`);

/**
 * 학교에서 공유하는 생기부 안내 시트(예: 자율, 진로)를 그대로 읽기 (작성기와 같은 방식).
 * 위 10행 안에서 '날짜' 칸과 '내용·행사·활동' 칸이 함께 있는 머리글을 찾고, 그 칸만 읽는다 (메모 칸, '합계' 줄은 건너뜀).
 * 날짜 칸이 빈 줄(병합된 칸)은 위 줄 날짜를 이어 쓴다. grade 를 주면 '학년' 칸에 그 학년이 있는 행사만 (학년 칸이 비면 넣음).
 * 머리글이 없으면 parseEventList 와 같다.
 * 반환 { events, errors, skippedGrade, columns: { header(행 번호), date, name, grade(열 글자|null) } | null }
 */
export function parseEventSheet(rows, { year, grade = null } = {}) {
  const table = (Array.isArray(rows) ? rows : []).map((r) => (Array.isArray(r) ? r : [r]).map((c) => String(c ?? '').trim()));
  let h = -1; let dateCol = -1; let nameCol = -1; let gradeCol = -1;
  for (let i = 0; i < Math.min(10, table.length) && h < 0; i++) {
    const row = table[i];
    const d = row.findIndex((c) => /^(날짜|일자|일시|기간)$/.test(c.replace(/\s+/g, '')));
    if (d < 0) continue;
    const n = row.findIndex((c, j) => j !== d && /(내용|행사|활동)/.test(c));
    if (n < 0) continue;
    h = i; dateCol = d; nameCol = n;
    gradeCol = row.findIndex((c) => /^(대상\s*)?학년$/.test(c));
  }
  if (h < 0) return { ...parseEventList(table, year), skippedGrade: 0, columns: null };
  const events = [];
  const errors = [];
  const seen = new Set();
  let skippedGrade = 0;
  let last = null;
  for (let i = h + 1; i < table.length; i++) {
    const row = table[i];
    if (row.some((c) => /합계/.test(c))) continue;
    const name = (row[nameCol] || '').replace(/\s+/g, ' ');
    const raw = row[dateCol] || '';
    if (raw) {
      const d = flexibleDate(raw, year);
      if (d) last = d;
      else if (name) { errors.push(`${i + 1}행: '${raw.slice(0, 30)}'을(를) 날짜로 읽을 수 없습니다`); continue; }
    }
    if (!name) continue;
    if (!last) { errors.push(`${i + 1}행: '${name.slice(0, 20)}'의 날짜가 없습니다.`); continue; }
    if (grade && gradeCol >= 0) {
      const gs = gradesOfCell(row[gradeCol]);
      if (gs.length && !gs.includes(Number(grade))) { skippedGrade += 1; continue; }
    }
    const k = `${name}|${last}`;
    if (seen.has(k)) continue;
    seen.add(k);
    events.push({ name: name.slice(0, 60), date: last });
  }
  if (events.length > MAX_EVENTS) { errors.push(`행사는 ${MAX_EVENTS}개까지만 씁니다.`); events.length = MAX_EVENTS; }
  return { events, errors, skippedGrade, columns: { header: h + 1, date: colLetter(dateCol), name: colLetter(nameCol), grade: gradeCol >= 0 ? colLetter(gradeCol) : null } };
}

/** 점검기는 자율·진로를 한 목록으로 보므로, 이름에 자율·자치·진로가 있는 시트를 모두 고른다. 없으면 첫 시트 */
export function pickEventSheets(names) {
  const list = Array.isArray(names) ? names : [];
  const hit = list.filter((n) => /자율|자치|진로/.test(n));
  return hit.length ? hit : list.slice(0, 1);
}

/** 여러 시트 결과 합치기 (이름·날짜가 같은 행사는 하나만) */
export function mergeEventResults(results) {
  const events = [];
  const errors = [];
  const seen = new Set();
  let skippedGrade = 0;
  for (const { sheet, r } of results) {
    skippedGrade += r.skippedGrade || 0;
    for (const x of r.errors) errors.push(results.length > 1 ? `[${sheet}] ${x}` : x);
    for (const e of r.events) {
      const k = `${e.name}|${e.date}`;
      if (seen.has(k)) continue;
      seen.add(k);
      events.push(e);
    }
  }
  if (events.length > MAX_EVENTS) { errors.push(`행사는 ${MAX_EVENTS}개까지만 씁니다.`); events.length = MAX_EVENTS; }
  return { events, errors, skippedGrade };
}

/**
 * 엑셀에서 읽은 행사에 고친 이름(edits: '원래 이름|날짜' -> 새 이름)과 뺀 것(skips: '원래 이름|날짜')을 반영.
 * 이름을 비우면 뺌, 고친 뒤 같아진 행사는 하나만.
 */
export function applyEventEdits(events, edits = new Map(), skips = new Set()) {
  const out = [];
  const seen = new Set();
  for (const e of Array.isArray(events) ? events : []) {
    const k = `${e.name}|${e.date}`;
    if (skips.has(k)) continue;
    const name = edits.has(k) ? String(edits.get(k) ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) : e.name;
    if (!name) continue;
    const nk = `${name}|${e.date}`;
    if (seen.has(nk)) continue;
    seen.add(nk);
    out.push({ name, date: e.date });
  }
  return out;
}
