// 엑셀·CSV·붙여넣기 읽기. XLSX(SheetJS)는 주입받는다 (브라우저: window.XLSX, 테스트: lib 파일).
// 다른 선생님이 보낸 파일을 여는 도구라 믿지 않는 입력으로 다룬다: 크기·시트·행 제한, 값만 읽기, 정해진 열만 꺼내기.
import { areaFromSheetName, areaById } from '../rules/areas.js';

export const LIMITS = { bytes: 5 * 1024 * 1024, sheets: 30, rows: 3000, cell: 5000 };
export const EXTENSIONS = ['xlsx', 'xls', 'csv'];

export class SheetError extends Error {
  constructor(message) { super(message); this.name = 'SheetError'; }
}

const HEAD = {
  id: ['학번'],
  num: ['번호'],
  name: ['이름', '성명'],
  subject: ['과목'],
  text: ['내용', '특기사항', '세부능력', '종합의견'],
  area: ['영역'],
};
const cell = (v) => (v == null ? '' : String(v));
const has = (c, words) => words.some((w) => c.replace(/\s/g, '').includes(w));

function headerCols(cells) {
  const cols = {};
  cells.forEach((v, c) => {
    const s = cell(v).trim();
    if (!s || s.length > 30) return;
    for (const k of Object.keys(HEAD)) if (cols[k] == null && has(s, HEAD[k])) { cols[k] = c; break; }
  });
  if (cols.id == null && cols.num != null) cols.id = cols.num;
  delete cols.num;
  return cols;
}

/**
 * 첫 10행 안에서 머리글 행 찾기. { row(마지막 머리글 행), rows(머리글 행들), cols: { id, name, subject, text, area } } 또는 null
 * 나이스 인쇄용 창체 엑셀처럼 머리글이 두 줄이면(번호·성명 / 영역·특기사항) 두 줄을 합쳐 본다.
 */
export function findHeader(rows) {
  const n = Math.min(10, rows.length);
  for (let r = 0; r < n; r++) {
    const cols = headerCols(rows[r] || []);
    if (cols.text != null && (cols.id != null || cols.name != null)) return { row: r, rows: [r], cols };
  }
  for (let r = 0; r + 1 < n; r++) {
    const a = rows[r] || [];
    const b = rows[r + 1] || [];
    const merged = Array.from({ length: Math.max(a.length, b.length) }, (_, c) => [cell(a[c]).trim(), cell(b[c]).trim()].filter(Boolean).join(' '));
    const cols = headerCols(merged);
    if (cols.text != null && (cols.id != null || cols.name != null) && headerCols(a).text == null) return { row: r + 1, rows: [r, r + 1], cols };
  }
  return null;
}

const squash = (v) => cell(v).replace(/\s/g, '');
/** 머리글 줄마다 { 열 종류: 그 칸의 글 } (두 줄 머리글이면 칸이 실제로 있는 줄에) */
function headerLabels(rows, head) {
  return head.rows.map((i) => {
    const labels = {};
    for (const [k, c] of Object.entries(head.cols)) { const t = squash((rows[i] || [])[c]); if (t && has(t, k === 'id' ? [...HEAD.id, ...HEAD.num] : HEAD[k])) labels[k] = t; }
    return labels;
  });
}
/** 되풀이된 머리글 줄이면 그 줄에서의 열 위치 { 종류: 열 }, 아니면 null. 과목이 바뀌며 표가 옆으로 밀린 나이스 엑셀용 */
function repeatedHeader(row, lines) {
  const cells = (row || []).map(squash);
  for (const labels of lines) {
    const keys = Object.keys(labels);
    if (keys.length < 2) continue;
    const cols = {};
    for (const k of keys) cols[k] = cells.indexOf(labels[k]);
    if (keys.every((k) => cols[k] >= 0)) return cols;
  }
  return null;
}
const LOST_CHARS = 40; // 읽지 않은 칸에 이만큼 긴 글이 있으면 빠진 글로 보고 알림

/** 줄마다 나뉜 창체 영역 이름 -> 점검 항목 */
function rowArea(v) {
  const s = cell(v).replace(/[\s·ㆍ･_]/g, '');
  if (!s) return null;
  if (s.includes('자율') || s.includes('자치')) return 'autonomy';
  if (s.includes('동아리')) return 'club';
  if (s.includes('진로')) return 'career';
  if (s.includes('행동특성')) return 'behavior';
  return null;
}

/**
 * 시트 이름으로 항목을 모를 때 머리글과 첫 줄로 알아내기 (나이스에서 내려받은 특기사항 엑셀).
 * '세부능력 및 특기사항' -> 세특, '행동특성 및 종합의견' -> 행특, '동아리활동 부서명' -> 동아리,
 * '영역 구분' 칸의 값 '자율·자치활동_특기사항' / '진로활동_특기사항' / '동아리활동_특기사항'.
 */
export function areaFromHeader(rows, head) {
  const header = (rows[head.row] || []).map((v) => cell(v).replace(/\s/g, ''));
  if (header.some((c) => c.includes('세부능력'))) return { area: 'subject', subject: '' };
  if (header.some((c) => c.includes('행동특성') || c.includes('종합의견'))) return { area: 'behavior' };
  if (header.some((c) => c.includes('동아리활동부서명') || c === '부서명')) return { area: 'club' };
  const ai = header.findIndex((c) => c === '영역구분' || c === '영역');
  if (ai >= 0) {
    for (let r = head.row + 1; r < Math.min(rows.length, head.row + 6); r++) {
      const v = cell((rows[r] || [])[ai]).replace(/[\s·ㆍ･_]/g, '');
      if (!v) continue;
      if (v.includes('자율') || v.includes('자치')) return { area: 'autonomy' };
      if (v.includes('진로')) return { area: 'career' };
      if (v.includes('동아리')) return { area: 'club' };
      if (v.includes('행동특성')) return { area: 'behavior' };
    }
  }
  return null;
}

/**
 * 시트 목록 -> 점검 묶음.
 * sheets: [{ name, rows: 셀 값 2차원 배열 }]
 * 나이스 인쇄용 엑셀처럼 쪽마다 되풀이되는 머리글 줄은 건너뛰고, 번호·이름 없이 글만 있는 줄은 앞 학생 글에 이어 붙인다.
 * @returns { groups: [{ sheetName, area, subject, joined(이어 붙인 줄 수), rows: [{ studentId, name, subject, text, tooLong, joined? }] }], problems: [문장] }
 */
export function parseSheets(sheets) {
  const groups = [];
  const problems = [];
  for (const sh of sheets) {
    const rows = sh.rows || [];
    if (!rows.some((r) => (r || []).some((v) => cell(v).trim()))) continue;
    const head = findHeader(rows);
    if (!head) { problems.push(`'${sh.name}' 시트에서 머리글(학번·이름·내용)을 찾지 못함`); continue; }
    const guess = areaFromSheetName(sh.name) || areaFromHeader(rows, head);
    // 나이스 인쇄용 엑셀(쪽마다 머리글·쪽 번호가 되풀이됨)도 읽는다:
    // - 되풀이되는 머리글 줄은 건너뛰되, 열 위치가 달라졌으면(뒤쪽 과목의 표가 옆으로 밀림) 그 줄부터 새 위치로 읽음
    // - 번호·이름이 빈 줄은 앞 학생으로 봄 (쪽이 바뀌어 글이 이어지는 줄, 창체의 다음 영역 줄)
    // - 같은 학생·같은 영역·같은 과목이 바로 이어지면(쪽이 바뀌며 번호·이름이 다시 나온 줄) 글을 그대로 이어 붙임
    // - 영역 칸이 있고 영역이 여럿이면 영역마다 묶음을 나눔 (창체: 자율, 동아리, 진로)
    const headKey = (row) => ['id', 'name', 'text', 'area'].map((k) => (head.cols[k] == null ? '' : cell((row || [])[head.cols[k]]).replace(/\s/g, ''))).join('|');
    const headSigs = new Set(head.rows.map((i) => headKey(rows[i])));
    const lines = headerLabels(rows, head);
    const cols = { ...head.cols };
    let lost = 0;
    const out = [];
    let joined = 0;
    let cur = null; // { id, name }
    let subject = '';
    let area = null;
    for (let r = head.row + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const again = repeatedHeader(row, lines);
      if (again) { Object.assign(cols, again); continue; }
      if (headSigs.has(headKey(row))) continue;
      const get = (k) => (cols[k] == null ? '' : cell(row[cols[k]]).trim());
      const id = get('id'), name = get('name');
      const raw = cols.text == null ? '' : cell(row[cols.text]).replace(/\r\n?/g, '\n');
      const a = cols.area == null ? null : rowArea(get('area'));
      if (!raw.trim() && row.some((v) => cell(v).trim().length >= LOST_CHARS)) lost += 1;
      if (!id && !name && !raw.trim() && !a) continue;
      if (id || name) {
        if (!cur || cur.id !== id || cur.name !== name) { cur = { id, name }; if (cols.area != null) area = null; }
      }
      if (get('subject')) subject = get('subject');
      if (a) area = a;
      if (/^희망\s*분야$/.test(raw.trim())) continue; // 창체 진로 영역의 '희망분야' 이름 칸 (글은 다음 줄)
      if (!raw.trim() && !(id || name)) continue;
      const prev = out[out.length - 1];
      const known = cur && (cur.id || cur.name);
      if (known && prev && prev.studentId === cur.id.slice(0, 20) && prev.name === cur.name.slice(0, 30) && prev.area === area && prev.subjectKey === subject) {
        if (raw.trim()) {
          // 쪽이 바뀌며 낱말 중간에서 끊긴 글은 그대로 붙이고, 앞 조각이 문장 끝(마침표 등)이면 한 칸 띄움 (예: 동아리 다음 활동 '(부서명)...')
          const gap = /[.!?)]\s*$/.test(prev.raw) && !/\s$/.test(prev.raw) && !/^\s/.test(raw) ? ' ' : '';
          prev.raw += gap + raw; prev.parts += 1; joined += 1;
        }
        continue;
      }
      out.push({ studentId: (known ? cur.id : id).slice(0, 20), name: (known ? cur.name : name).slice(0, 30), subject: (subject || guess?.subject || '').slice(0, 40), subjectKey: subject, area, raw, parts: 1 });
      if (!known) cur = null;
    }
    if (lost) problems.push(`'${String(sh.name).slice(0, 40)}' 시트에 읽지 못한 긴 글이 ${lost}줄 있음 (내용 칸이 아닌 곳에 있음). 엑셀에서 열 위치를 확인해 주세요`);
    for (const x of out) {
      let text = x.raw;
      let tooLong = false;
      if (text.length > LIMITS.cell) { text = text.slice(0, LIMITS.cell); tooLong = true; }
      x.text = text.trim();
      x.tooLong = tooLong;
      if (x.parts > 1) x.joined = x.parts; // 몇 줄을 이어 붙였는지 (확인용)
      delete x.raw;
      delete x.parts;
      delete x.subjectKey;
    }
    const areas = [...new Set(out.map((x) => x.area).filter(Boolean))];
    if (head.cols.area != null && areas.length > 1) {
      for (const ar of areas) {
        const part = out.filter((x) => x.area === ar);
        groups.push({ joined: part.reduce((n, x) => n + (x.joined ? x.joined - 1 : 0), 0), sheetName: `${String(sh.name).slice(0, 30)} · ${areaById(ar)?.label || ar}`, area: ar, subject: '', rows: part.map(({ area: _a, ...x }) => x) });
      }
      continue;
    }
    for (const x of out) delete x.area;
    groups.push({ joined, sheetName: String(sh.name).slice(0, 40), area: guess?.area || null, subject: guess?.subject || (guess?.area === 'subject' ? out.find((x) => x.subject)?.subject || '' : ''), rows: out });
  }
  return { groups, problems };
}

/** 엑셀에서 복사한 탭 구분 글 (따옴표 안 줄바꿈 포함) -> 2차원 배열 */
export function parseTsv(text) {
  const rows = [[]];
  let cur = '', q = false;
  const s = String(text).replace(/\r\n?/g, '\n');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
    } else if (ch === '"' && cur === '') q = true;
    else if (ch === '\t') { rows[rows.length - 1].push(cur); cur = ''; } else if (ch === '\n') { rows[rows.length - 1].push(cur); cur = ''; rows.push([]); } else cur += ch;
  }
  rows[rows.length - 1].push(cur);
  return rows.filter((r) => r.some((v) => v.trim()));
}

function decodeCsv(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, ''); } catch { /* 엑셀이 저장한 CSV는 EUC-KR일 수 있음 */ }
  return new TextDecoder('euc-kr').decode(buf);
}

/**
 * 파일 읽기. file: { name, size, buffer: ArrayBuffer|Uint8Array }
 * @returns parseSheets 결과
 */
export function readWorkbook(XLSX, file) {
  const ext = String(file.name || '').toLowerCase().split('.').pop();
  if (!EXTENSIONS.includes(ext)) throw new SheetError('엑셀(.xlsx, .xls) 또는 .csv 파일만 열 수 있습니다.');
  const size = file.size ?? file.buffer?.byteLength ?? 0;
  if (size > LIMITS.bytes) throw new SheetError('파일이 5MB보다 커서 열지 않았습니다.');
  if (!XLSX?.read) throw new SheetError('엑셀 도구를 불러오지 못했습니다. 페이지를 새로 고쳐 주세요.');
  const opts = { cellFormula: false, cellHTML: false, cellStyles: false, cellNF: false, cellDates: false, sheetRows: LIMITS.rows + 11 };
  let wb;
  try {
    wb = ext === 'csv'
      ? XLSX.read(decodeCsv(file.buffer), { ...opts, type: 'string' })
      : XLSX.read(file.buffer instanceof Uint8Array ? file.buffer : new Uint8Array(file.buffer), { ...opts, type: 'array' });
  } catch {
    throw new SheetError('파일을 읽지 못했습니다. 엑셀에서 다시 저장한 뒤 올려 주세요.');
  }
  const names = Array.isArray(wb?.SheetNames) ? wb.SheetNames : [];
  if (names.length > LIMITS.sheets) throw new SheetError(`시트가 ${LIMITS.sheets}개보다 많아서 열지 않았습니다.`);
  let total = 0;
  const sheets = [];
  const skipped = [];
  for (const name of names) {
    const ws = wb.Sheets && Object.prototype.hasOwnProperty.call(wb.Sheets, name) ? wb.Sheets[name] : null;
    if (!ws) { skipped.push(`'${String(name).slice(0, 40)}' 시트는 읽지 못해 건너뜀 (시트 이름을 바꿔 다시 저장해 주세요)`); continue; }
    const ref = ws['!fullref'] || ws['!ref'];
    if (ref) total += XLSX.utils.decode_range(ref).e.r + 1;
    if (total > LIMITS.rows) throw new SheetError(`행이 ${LIMITS.rows.toLocaleString('ko-KR')}개보다 많아서 열지 않았습니다. 파일을 나눠 올려 주세요.`);
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '', blankrows: false });
    sheets.push({ name, rows: rows.map((r) => (Array.isArray(r) ? r.map(cell) : [])) });
  }
  const r = parseSheets(sheets);
  r.problems.unshift(...skipped);
  return r;
}
