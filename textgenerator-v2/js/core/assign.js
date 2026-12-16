// 자율·진로 행사 배정 (순수 로직): 학생마다 행사 몇 개를 고르게 섞어 배정하고, 결석한 날의 행사는 뺀다.
import { formatEventDate } from './grid.js';

/** 'YYYY.MM.DD.' 또는 'YYYY.MM.DD.-YYYY.MM.DD.' -> { start, end } (문자열 비교용 'YYYY.MM.DD.'). 못 읽으면 null */
export function dateRange(value) {
  const m = String(value ?? '').match(/(\d{4}\.\d{2}\.\d{2}\.)(?:-(\d{4}\.\d{2}\.\d{2}\.))?/);
  return m ? { start: m[1], end: m[2] || m[1] } : null;
}

const overlaps = (a, b) => !!(a && b) && a.start <= b.end && b.start <= a.end;

// 날짜처럼 보이는 조각 (기간 포함): 2026.05.14. / 2026-5-14 / 5월 14일 / 5.14 / 5/14, 뒤에 ~ 또는 - 로 끝 날짜
const ONE = String.raw`(?:\d{4}\s*[.\-/년]\s*\d{1,2}\s*[.\-/월]\s*\d{1,2}\s*[.일]?|\d{1,2}\s*월\s*\d{1,2}\s*일?|\d{1,2}\s*[./]\s*\d{1,2}\.?)`;
const END = String.raw`(?:\s*[~～\-]\s*(?:${ONE}|\d{1,2}\s*일?))?`;
const DATE_RE = new RegExp(`${ONE}${END}`, 'g');

/**
 * 결석 날짜 글 -> 기간 목록. '5/14, 5/20~5/22' 처럼 여러 개를 쉼표·공백으로.
 * 반환 { ranges: [{ start, end, value }], bad: [못 읽은 조각] }
 */
export function parseAbsentDates(text, year) {
  const ranges = [];
  const bad = [];
  const src = String(text ?? '');
  for (const m of src.matchAll(DATE_RE)) {
    const raw = m[0].replace(/\s+/g, ' ').trim();
    const f = formatEventDate(raw, year);
    const r = f.ok ? dateRange(f.value) : null;
    if (r) ranges.push({ ...r, value: f.value }); else bad.push(raw);
  }
  const rest = src.replace(DATE_RE, ' ').replace(/[\s,;、·]+/g, '');
  if (rest) bad.push(rest.slice(0, 20));
  return { ranges, bad };
}

/** 결석 기간과 겹치는 행사인지. missed: 행사 목록에서 '빠짐'으로 체크한 행사 id 묶음 (Set 또는 배열) */
export function isBlocked(event, ranges, missed) {
  if (missed && event?.id != null && (missed instanceof Set ? missed.has(event.id) : Array.isArray(missed) && missed.includes(event.id))) return true;
  const r = dateRange(event?.date);
  return !!r && (Array.isArray(ranges) ? ranges : []).some((a) => overlaps(r, a));
}

/**
 * 행사마다 빠진 학생 (설정 eventAbsent: 행사 id -> [학번]) -> 이 학생이 빠진 행사 id 묶음
 */
export function missedEvents(eventAbsent, studentId) {
  const out = new Set();
  for (const [id, list] of Object.entries(eventAbsent || {})) if (Array.isArray(list) && list.map(String).includes(String(studentId))) out.add(id);
  return out;
}

/** 행사 하나에서 학생을 빠짐으로 넣거나 뺀다. 빈 행사는 지운다. 새 객체를 돌려준다 */
export function toggleEventAbsent(eventAbsent, eventId, studentId, on) {
  const next = { ...(eventAbsent || {}) };
  const cur = new Set((next[eventId] || []).map(String));
  if (on) cur.add(String(studentId)); else cur.delete(String(studentId));
  if (cur.size) next[eventId] = [...cur].sort(); else delete next[eventId];
  return next;
}

/**
 * 결석 붙여넣기: 줄마다 '학생 날짜…'. 학생은 번호(1~2자리), 학번(5자리), 이름 가운데 하나.
 * students: [{ studentId, name }]. 반환 { byId: Map(studentId -> 날짜 글), errors: [줄 설명] }
 * 같은 학생이 여러 줄이면 날짜를 이어 붙인다.
 */
export function parseAbsentPaste(text, students, year) {
  const list = Array.isArray(students) ? students : [];
  const byId = new Map();
  const errors = [];
  const lines = String(text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    const cells = line.split(/\t|\s{2,}|,|\s/).map((c) => c.trim()).filter(Boolean);
    let who = null;
    // 학번 -> 이름 -> 줄 맨 앞 번호 순서로 찾는다
    for (const c of cells) { if (/^\d{5}$/.test(c)) { who = list.find((s) => String(s.studentId) === c); if (who) break; } }
    if (!who) for (const c of cells) { const n = c.replace(/[^가-힣A-Za-z]/g, ''); if (n.length >= 2) { const hit = list.filter((s) => String(s.name).replace(/\s+/g, '') === n); if (hit.length === 1) { who = hit[0]; break; } } }
    if (!who && /^\d{1,2}$/.test(cells[0] || '')) {
      const n = Number(cells[0]);
      const hit = list.filter((s) => /^\d{5}$/.test(String(s.studentId)) && Number(String(s.studentId).slice(3)) === n);
      if (hit.length === 1) who = hit[0];
    }
    if (!who) { errors.push(`학생을 찾지 못함: ${line.slice(0, 30)}`); continue; }
    // 학생을 가리킨 조각(번호, 학번, 이름)을 빼고 남은 것에서 날짜를 읽는다
    let rest = line;
    rest = rest.replace(String(who.studentId), ' ').replace(String(who.name), ' ');
    rest = rest.replace(/^\s*\d{1,2}(?=\s|\t|,|$)/, ' ');
    const { ranges, bad } = parseAbsentDates(rest, year);
    if (!ranges.length) { errors.push(`날짜를 찾지 못함: ${line.slice(0, 30)}`); continue; }
    if (bad.length) errors.push(`일부 못 읽음 (${bad.join(', ')}): ${line.slice(0, 30)}`);
    const prev = byId.get(who.studentId);
    const add = ranges.map((r) => r.value).join(', ');
    byId.set(who.studentId, prev ? `${prev}, ${add}` : add);
  }
  return { byId, errors };
}

/** 같은 씨앗이면 같은 순서를 내는 난수 (시험용) */
export function seededRandom(seed) {
  let s = (Number(seed) >>> 0) || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

/**
 * 행사 배정: 학생마다 결석한 날 행사를 빼고 k 개를 고른다. 적게 배정된 행사부터 골라 학생끼리 고르게 섞는다.
 * students: [{ id, ranges, missed }] (id 는 기록 id, missed 는 빠진 행사 id 묶음), events: [{ id, date }] (고른 행사, 날짜순)
 * 반환 Map(id -> [행사 id], 행사는 날짜순)
 */
export function assignEvents(students, events, k, random = Math.random) {
  const evs = Array.isArray(events) ? events : [];
  const want = Math.max(1, Math.floor(Number(k) || 1));
  const used = new Map(evs.map((e) => [e.id, 0]));
  const order = new Map(evs.map((e, i) => [e.id, i]));
  const out = new Map();
  // 학생 순서도 섞어서 앞 번호 학생만 늘 같은 행사를 받지 않게
  const list = [...(Array.isArray(students) ? students : [])];
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  for (const st of list) {
    const ok = evs.filter((e) => !isBlocked(e, st.ranges, st.missed));
    const pool = ok.map((e) => ({ e, r: random() })).sort((a, b) => (used.get(a.e.id) - used.get(b.e.id)) || (a.r - b.r));
    const pick = pool.slice(0, want).map((x) => x.e.id);
    for (const id of pick) used.set(id, used.get(id) + 1);
    out.set(st.id, pick.sort((a, b) => order.get(a) - order.get(b)));
  }
  return out;
}

/**
 * 한 학생이 쓸 행사: 배정이 있으면 그것, 없으면 고른 행사 모두. 어느 쪽이든 결석한 날 행사는 뺀다.
 * chosen: 고른 행사 [{ id, date, ... }], assigned: 행사 id 배열 또는 undefined
 */
export function eventsForStudent(chosen, assigned, ranges, missed) {
  const base = Array.isArray(assigned) ? chosen.filter((e) => assigned.includes(e.id)) : chosen;
  return base.filter((e) => !isBlocked(e, ranges, missed));
}
