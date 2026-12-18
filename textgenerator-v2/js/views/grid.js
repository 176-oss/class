// 작성(표): 반 전체를 명렬순 표로 보고 칸에서 바로 쓴다. 표에서 점검(공백·맞춤법·금지어·한도)까지 한다.
// 학생을 체크하면 오른쪽 패널에서 '특징 -> 초안 -> 수정 -> 표에 순서대로 붙여넣기'를 한다.
// 맨 위 버튼 하나는 메모를 적어 둔 학생의 초안을 한꺼번에 만든다.
import { h, clear, icon, debounce } from '../dom.js';
import { toast, announce, chip, seg, badge, alertBox, emptyState, field, progressBar, openTool, openDialog, writeModeField } from '../ui.js';
import * as store from '../store.js';
import { AREA_LABELS, STATUS_LABELS, TRAITS_BY_AREA, KIND_LABELS, newCandidate, deriveStatus, recordKey, batchOptions } from '../core/model.js';
import { byteLength, byteLevel } from '../core/bytes.js';
import { angleFor } from '../core/prompt.js';
import { readRefFile, REF_ACCEPT, RefFileError } from '../ref-io.js';
import { parseAbsentDates, parseAbsentPaste, assignEvents, eventsForStudent, isBlocked, missedEvents, toggleEventAbsent } from '../core/assign.js';
import { generateDrafts, refineDraft, aiCheck, AiError } from '../core/gemini.js';
import { diffWords } from '../core/ai-check.js';
import { pickExamples } from '../core/style.js';
import { createBatch } from '../core/batch.js';
import { writeBatch, groupsForCheck } from '../core/handoff.js';
import { refsForStudent, studentsInRef } from '../core/ref-split.js';
import { eventsForPrompt, checkCell, tidyText, composeMemo, planPaste, PASTE_MODES, CLEAR_PARTS, planClear, planDone, assignedDrafts, removeCandidate, candidateTarget, autoAssign, parseStandards, standardsText, groupOfStudent, saveGroup, nextGroupName, EVENT_AREAS, formatEventDate, eventLabel, saveEvent, missingEventLabels, parseEventList, parseEventSheet, pickEventSheet, matchStudent } from '../core/grid.js';
import { readSheetBook } from '../xlsx-io.js';

const G = {
  area: null,
  hidden: new Set(), // 숨긴 반 id
  onlySelected: false, // 체크한 학생만 보기 (반을 가리지 않고 체크한 학생을 모두 보여 준다)
  selected: new Set(), // 기록 id
  listed: new Set(), // '체크한 학생만'에서 명단에 남길 학생 (기록 id). 학생 고르기 판에서 고르거나 표에서 체크하면 들어가고, 표에서 체크를 풀어도 남는다
  panel: false,
  common: '',
  evNotes: {}, // 행사 id -> 이 행사에서 한 활동 (고른 학생 공통). 적는 중인 글. 저장은 settings.eventNotes
  evQuery: '', // 패널 행사 찾기
  refs: {}, // 영역 -> 참고 파일 [{ id, name, text, cut }] (이 화면 메모리에만, 고른 학생 공통)
  refBusy: false,
  evPickOpen: null, // 패널 '행사 고르기' 펼침 (null: 고른 행사가 없을 때만 펼침)
  evK: 2, // 학생별 배정: 학생당 행사 수
  evAssign: new Map(), // 기록 id -> 배정한 행사 id 배열 (없으면 고른 행사 모두)
  assignOpen: null,
  traits: new Set(),
  targetBytes: null, // 목표 바이트 (null 이면 영역 한도의 70%)
  withOwn: true,
  styleOn: true,
  mode: 'overwrite', // 최종본이 이미 있을 때 붙이는 방식 (다시 만든 글은 보통 바꾸려는 것이라 덮어씀이 기본)
  modeTouched: false, // 교사가 직접 고른 뒤에는 행사를 골라도 바꾸지 않는다
  generated: new Set(), // 이번에 패널에서 만든 기록 id
  tab: 'new', // 패널 탭: new(새로 쓰기) | redo(다시 쓰기)
  step: null, // 새로 쓰기 단계 1~3 (null: 만든 글이 있으면 3, 없으면 1)
  detailsOpen: false,
  groupOpen: null,
  rewrite: new Set(), // 지금 글(최종본·초안)을 토대로 다시 쓴 기록 id. 붙이면 최종본을 바꾼다 (덮어씀)
  prevDraft: new Map(), // 기록 id -> 다시 쓰기 전 초안 (되돌리기)
  rwReq: '', // 다시 쓰기 요청
  rwBusy: new Set(), // 한 명 다시 쓰는 중
  short: new Set(), // 메모가 부족해 못 만든 기록 id
  thin: new Set(), // 재료가 적어 짧게 쓴 기록 id (사실 확인 필요)
  job: null, // { batch, label, ids, kind }
  stds: new Set(), // 이번 초안에 쓸 성취기준 (줄 전체 글자)
  evIds: new Set(), // 이번 초안에 쓸 행사 id (자율·진로)
  request: '', // 추가 요청 (강조점·문장 모양)
  ai: new Map(), // AI 점검 결과: 기록 id -> { text, issues, applied } (글을 직접 고쳐도 남겨 둠, 화면 메모리)
  method: 'each', // each: 학생마다 만들기 | shared: 후보 몇 개를 만들어 학생에게 나눠 붙이기
  cands: [], // shared 방식의 후보 글 (최대 6개, 화면 메모리)
  assign: new Map(), // 기록 id -> 후보 번호
  candBusy: false,
  boardQuery: '', // 칩 판 학생 찾기 검색어
  inited: false,
};

let ctx = null;
let root = null;
let els = {};
let rows = []; // 표 순서의 { cls, student, rec }
const cellRefs = new Map(); // 기록 id -> { tr, memo, final, bytes, status, issues, done }
const edits = new Map(); // 기록 id -> 저장 전 patch
const checkTimers = new Map();
let staleAll = false;

const noKey = () => !ctx.isFakeAI() && !ctx.hasKey();

// ---------- 모둠 (교과세특): 반에 cls.groups 로 저장, 모둠 메모는 그 모둠 학생의 초안 재료가 된다 ----------
let quietClass = false; // 모둠 메모를 고칠 때 표를 다시 그리지 않는다 (입력 중 포커스를 잃지 않게)
const liveCls = (cls) => store.getClass(cls?.id) || cls;
const groupOf = (rec, cls) => groupOfStudent(liveCls(cls)?.groups, rec.studentId);
function memoFor(rec, row, common, withOwn = true) {
  return composeMemo(common, groupOf(rec, row?.cls)?.memo, withOwn ? rec.memo : '');
}
function writeGroups(clsId, groups, { quiet = false } = {}) {
  quietClass = quiet;
  try { store.updateClass(clsId, { groups }); } finally { quietClass = false; }
}
/** 이 학생 반의 행사 중 이번에 체크한 것의 표기 (자율·진로) */
// 학교 행사 목록: 설정 events[영역] (모든 반이 함께 씀). 예전에 반에 넣은 행사(cls.events)도 함께 보여 준다
const schoolEvents = () => store.state.settings?.events?.[G.area] || [];
const eventsOf = (cls) => { const a = schoolEvents(); const ids = new Set(a.map((e) => e.id)); return [...a, ...(liveCls(cls)?.events?.[G.area] || []).filter((e) => !ids.has(e.id))]; };
const writeSchoolEvents = (list) => store.updateSettings({ events: { ...(store.state.settings?.events || {}), [G.area]: list } });
const newEventId = () => `e_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
// 결석 기록 (저장): settings.absentDates 학번 -> 결석한 날 글, settings.eventAbsent 행사 id -> 빠진 학번 배열
const absentText = (sid) => (store.state.settings?.absentDates || {})[sid] || '';
const absentRanges = (studentId) => parseAbsentDates(absentText(studentId), store.state.settings?.schoolYear).ranges;
const eventAbsent = () => store.state.settings?.eventAbsent || {};
const missedOf = (sid) => missedEvents(eventAbsent(), sid);
function saveAbsentDates(patch) {
  const next = { ...(store.state.settings?.absentDates || {}) };
  for (const [sid, v] of Object.entries(patch)) { const t = String(v ?? '').trim(); if (t) next[sid] = t; else delete next[sid]; }
  quietNotes = true;
  store.updateSettings({ absentDates: next });
  quietNotes = false;
}
function setEventAbsent(eventId, sid, on) {
  quietNotes = true;
  store.updateSettings({ eventAbsent: toggleEventAbsent(eventAbsent(), eventId, sid, on) });
  quietNotes = false;
}
// 이 학생이 쓸 행사: 고른 행사 가운데 배정한 것(배정이 없으면 모두), 결석한 날 행사는 뺀다
const pickedEventList = (row) => (EVENT_AREAS.includes(G.area)
  ? eventsForStudent(eventsOf(row?.cls).filter((e) => G.evIds.has(e.id)), G.evAssign.get(row?.rec?.id), absentRanges(row?.student?.studentId), missedOf(row?.student?.studentId))
  : []);
// '이 행사에서 한 활동'은 행사마다 저장해 두고 다음에 그 행사를 고르면 다시 보여 준다 (settings.eventNotes, 행사 id -> 글)
const savedNotes = () => store.state.settings?.eventNotes || {};
const noteOf = (id) => (Object.prototype.hasOwnProperty.call(G.evNotes, id) ? G.evNotes[id] : savedNotes()[id]) || '';
const allNotes = () => ({ ...savedNotes(), ...G.evNotes });
let quietNotes = false; // 활동 저장으로 화면을 다시 그리지 않게
const saveNotes = debounce(() => {
  const next = { ...savedNotes() };
  for (const [id, v] of Object.entries(G.evNotes)) { const t = String(v ?? '').trim(); if (t) next[id] = t; else delete next[id]; }
  quietNotes = true;
  store.updateSettings({ eventNotes: next });
  quietNotes = false;
}, 700);
const pickedEvents = (row) => eventsForPrompt(pickedEventList(row), allNotes());
// 고른 학생 모두에게 쓸 글감: 공통 특징 또는 체크한 행사에 적은 활동
const hasEventNotes = () => EVENT_AREAS.includes(G.area) && [...G.evIds].some((id) => String(noteOf(id)).trim());
const refsOf = () => (G.refs[G.area] || []).filter((r) => r.text.trim());
const refsForPrompt = () => refsOf().map((r) => ({ name: r.name, text: r.text }));
// 한 학생에게 보낼 참고 자료: 공통 글 + 파일에서 찾은 이 학생 글 (없으면 다른 학생 글 조금)
const refsOfStudent = (studentId) => { const x = refsForStudent(refsForPrompt(), rosterAll(), studentId); return { refs: x.refs, refOwn: x.own, refOthers: x.others }; };
const hasShared = () => !!(G.common.trim() || hasEventNotes() || refsOf().length);

// ---------- 계산 ----------
function classesForArea() {
  return store.listClasses().filter((c) => store.areasOfClass(c).some((a) => a.area === G.area));
}
// 교과세특에서 반이 여럿이면 처음에는 아무 반도 열지 않고, 위에서 반을 체크해 명단을 불러온다
function defaultHidden() {
  const list = classesForArea();
  return G.area === 'subject' && list.length >= 2 ? new Set(list.map((c) => c.id)) : new Set();
}
function allAreas() {
  const set = new Set();
  for (const c of store.listClasses()) for (const a of store.areasOfClass(c)) set.add(a.area);
  return ['autonomy', 'career', 'behavior', 'club', 'subject'].filter((a) => set.has(a));
}
function buildRows() {
  const out = [];
  for (const cls of classesForArea()) {
    if (!G.onlySelected && G.hidden.has(cls.id)) continue;
    for (const student of store.studentsOf(cls)) {
      const rec = store.getRecord(student.studentId, G.area, G.area === 'subject' ? cls.subject : null);
      if (G.onlySelected && !inList(rec.id)) continue;
      out.push({ cls, student, rec });
    }
  }
  return out;
}
// 표의 rows 에 든 기록은 저장소가 바뀌면 낡으니, 언제나 저장소의 최신 기록 + 저장 전 입력을 합쳐 쓴다
const liveRec = (rec) => {
  const cur = store.state.records.get(rec.id) || rec;
  return edits.has(rec.id) ? { ...cur, ...edits.get(rec.id) } : cur;
};
function statusOf(rec) { const r = liveRec(rec); return r.status === 'done' ? 'done' : deriveStatus(r); }
function rosterAll() { return [...store.state.students.values()].map((s) => ({ studentId: s.studentId, name: s.name })); }
function checkOfText(rec, text) {
  return checkCell(text, {
    area: rec.area, limit: store.limitOf(rec.area), entries: store.state.settings?.forbidden || [],
    others: store.othersFor(rec), styleExamples: store.styleExamplesFor(rec),
  });
}

// ---------- 저장 (0.6초 디바운스, 기록별로 모음) ----------
const commit = debounce(() => {
  for (const [id, patch] of edits) store.updateRecord(id, patch);
  edits.clear();
  setSave();
}, 600);
function queue(id, patch) {
  edits.set(id, { ...(edits.get(id) || {}), ...patch });
  setSave('입력 중');
  commit();
}
function flushEdits() { commit.flush(); }
function setSave(t) {
  if (!els.save) return;
  if (t) { els.save.textContent = t; return; }
  const s = store.state.save.status;
  els.save.textContent = s === 'pending' || s === 'saving' ? '저장 중' : s === 'error' ? '저장 실패' : s === 'saved' ? '저장됨' : '';
}

// ---------- 표 ----------
function autosize(ta) {
  ta.style.height = 'auto';
  ta.style.height = `${ta.scrollHeight + 2}px`;
}
function resizeAll() { els.table?.querySelectorAll('textarea.grid-ta').forEach(autosize); }

// 점검 지적은 학생 행 바로 아래의 넓은 줄에 가로로 이어 쓴다 (좁은 칸에 세로로 쌓이지 않게)
const ISSUE_LEVEL = { over: 'danger', forbidden: 'danger', spell: 'warn', neis: 'warn', input: 'warn', similar: 'warn', style: 'warn' };
const MAX_LINE_ITEMS = 8;
const issueItem = (level, message, tag, action) => h('li', { class: `is-${level}` },
  tag ? h('span', { class: 'grid-issue-tag' }, tag) : null, h('span', {}, message), action || null);

// ---------- AI 점검 (설정 aiCheck 로 켜고 끔) ----------
const aiOn = () => !!store.state.settings?.aiCheck;
/** AI 지적 결과. 글을 직접 고쳐도 지우지 않고, 지적마다 지금 글에 그 부분이 남았는지로 나눈다. 없으면 null */
function aiResult(id, ref) {
  if (!aiOn()) return null;
  const got = G.ai.get(id);
  if (!got) return null;
  const cur = ref.final.value;
  const open = got.issues.filter((i) => !i.done && cur.includes(i.original));
  return { ...got, open };
}
// 고친 글에서 고친 곳을 형광펜으로: 지금 글에 남아 있는 고친 조각(a.to)을 <mark> 로 감싼다
const markApplied = (text, applied) => {
  const spans = [];
  for (const a of applied || []) {
    if (!a.to) continue;
    let at = text.indexOf(a.to);
    while (at >= 0 && spans.some((x) => at < x.end && x.start < at + a.to.length)) at = text.indexOf(a.to, at + 1);
    if (at >= 0) spans.push({ start: at, end: at + a.to.length });
  }
  spans.sort((x, y) => x.start - y.start);
  const out = [];
  let pos = 0;
  for (const x of spans) { out.push(text.slice(pos, x.start), h('mark', { class: 'hl' }, text.slice(x.start, x.end))); pos = x.end; }
  out.push(text.slice(pos));
  return { nodes: out, n: spans.length };
};
// 바뀐 곳 표시: 지운 글은 흐리게 줄을 긋고, 더한 글은 형광펜
const diffEl = (from, to) => {
  const parts = diffWords(from, to);
  return h('span', { class: 'ai-diff' }, parts.map((d, k) => (d.t === 'same' ? d.s : [
    h(d.t === 'del' ? 'del' : 'ins', { title: d.t === 'del' ? '지움' : '더함' }, d.s),
    d.t === 'del' && parts[k + 1]?.t === 'ins' ? h('span', { class: 'ai-diff-arrow', 'aria-hidden': 'true' }, '→') : null,
  ])));
};
function aiItems(id, row, ref, locked, view) {
  const got = G.ai.get(id) || view; // 기록은 저장해 둔 결과에 남긴다 (view 는 화면용 사본)
  const cur = ref.final.value;
  const setText = (next, msg) => { ref.final.value = next; autosize(ref.final); queue(id, { final: next }); refreshRow(id); announce(msg); };
  const items = got.issues.map((i) => {
    const live = !i.done && cur.includes(i.original);
    const head = i.type === 'spelling' ? `맞춤법${i.reason ? ` (${i.reason})` : ''}: ` : i.type === 'rewrite' ? '고친 문장 제안: ' : '';
    const body = i.fix ? h('span', {}, head, diffEl(i.original, i.fix)) : i.message;
    const note = i.done ? ' (적용함)' : live ? '' : ' (글을 고쳐 이 부분이 없음)';
    return issueItem(live ? 'warn' : 'muted', h('span', {}, body, note ? h('span', { class: 'small muted' }, note) : null), 'AI', i.fix && live && !locked ? h('button', {
      type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': `${row.student.name} AI 고침 적용: ${i.message}`,
      onclick: () => {
        const now = ref.final.value;
        if (now.indexOf(i.original) < 0) return;
        i.done = true;
        got.applied = [...(got.applied || []), { from: i.original, to: i.fix }];
        setText(now.replace(i.original, i.fix), 'AI 고침을 적용했습니다');
      },
    }, '고침 적용') : null);
  });
  // 고친 기록: 무엇을 무엇으로 바꿨는지 남기고, 고친 글이 그대로 있으면 되돌릴 수 있게
  const log = (got.applied || []).map((a, k) => issueItem('muted', h('span', {}, '고친 곳: ', diffEl(a.from, a.to)), '기록',
    !locked && cur.includes(a.to) ? h('button', {
      type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': `${row.student.name} 고친 곳 되돌리기`,
      onclick: () => {
        const now = ref.final.value;
        if (now.indexOf(a.to) < 0) return;
        got.applied = got.applied.filter((_, x) => x !== k);
        for (const i of got.issues) if (i.done && i.original === a.from && i.fix === a.to) i.done = false;
        setText(now.replace(a.to, a.from), '고친 곳을 되돌렸습니다');
      },
    }, '되돌리기') : null));
  const marked = markApplied(cur, got.applied);
  const view2 = marked.n ? h('li', { class: 'ai-marked' }, h('div', { class: 'small muted' }, `고친 글 (형광펜이 고친 곳 ${marked.n}군데)`), h('p', { class: 'ai-marked-text' }, marked.nodes)) : null;
  return view2 ? [view2, ...items, ...log] : [...items, ...log]; // 고친 글은 맨 앞에 (목록이 길어 잘려도 보이게)
}

function runAiCheck() {
  flushEdits();
  const targets = scopeRows().filter((r) => String(liveRec(r.rec).final || '').trim());
  if (!targets.length) { toast('최종본이 있는 학생이 없습니다'); return; }
  const roster = rosterAll();
  const settings = store.state.settings;
  const job = { label: 'AI 점검', total: targets.length, done: 0, failed: [], short: 0, stopReason: '', batch: null, summary: () => `${targets.length}명 점검했습니다` };
  job.batch = createBatch({
    targets: targets.map((r) => r.rec.id),
    ...batchOptions(settings),
    onProgress: (st) => { job.done = st.done + st.skipped + st.failed.length; job.failed = st.failed; job.stopReason = st.stopReason ? (st.stopMessage || '오류로 멈췄습니다') : ''; renderJob(); },
    run: async (rid) => {
      const rec = store.state.records.get(rid);
      const text = rec?.final || '';
      if (!text.trim()) return 'skipped';
      const st = store.getStudent(rec.studentId);
      const row = rows.find((r) => r.rec.id === rid);
      const eventLabels = EVENT_AREAS.includes(rec.area) ? eventsOf(row?.cls).map(eventLabel) : [];
      const issues = await aiCheck({ record: rec, text, studentName: st?.name || '', roster, settings, apiKey: store.getApiKey(), fake: ctx.isFakeAI(), eventLabels });
      G.ai.set(rid, { text, issues, applied: [] });
      refreshRow(rid);
    },
  });
  G.job = job;
  renderBar(); renderJob();
  Promise.resolve(job.batch.start()).catch((e) => { if (!(e instanceof AiError)) console.warn('AI 점검 중 예상 못 한 오류:', e?.name || 'Error'); }).finally(() => {
    if (G.job === job && !job.batch.state.running && job.batch.state.next >= job.total) finishJob(); else renderJob();
  });
}

function aiBar() {
  const n = scopeRows().filter((r) => String(liveRec(r.rec).final || '').trim()).length;
  return h('div', { class: 'row grid-ai' },
    h('label', { class: 'check-row', for: 'grid-ai-on' },
      h('input', { type: 'checkbox', id: 'grid-ai-on', checked: aiOn(), onchange: (e) => { store.updateSettings({ aiCheck: e.target.checked }); renderBar(); for (const id of cellRefs.keys()) refreshRow(id); document.getElementById('grid-ai-on')?.focus(); } }),
      h('span', {}, 'AI 점검 (맞춤법, 영역, 나열식)')),
    aiOn() ? h('button', { type: 'button', class: 'btn btn-secondary btn-sm', disabled: !!G.job || noKey() || !n, onclick: runAiCheck }, icon('spark'), `AI로 점검 (${n}명)`) : null,
    aiOn() ? h('span', { class: 'small muted' }, noKey() ? '설정에서 API 키를 넣으면 쓸 수 있습니다.' : `${selectedRows().length ? '고른 학생' : '표의 학생'} 중 최종본이 있는 학생을 점검합니다. 이름과 학번은 가리고 보냅니다.`) : null);
}

function refreshRow(id, { setText = false } = {}) {
  const ref = cellRefs.get(id);
  const row = rows.find((r) => r.rec.id === id);
  if (!ref || !row) return;
  const rec = store.state.records.get(id) || row.rec;
  const live = liveRec(rec);
  if (setText) {
    if (document.activeElement !== ref.final && ref.final.value !== (live.final || '')) { ref.final.value = live.final || ''; autosize(ref.final); }
    if (document.activeElement !== ref.memo && ref.memo.value !== (live.memo || '')) { ref.memo.value = live.memo || ''; autosize(ref.memo); }
  }
  const status = statusOf(rec);
  const locked = status === 'done';
  ref.final.readOnly = locked; ref.memo.readOnly = locked;
  ref.tr.classList.toggle('is-done', locked);
  ref.done.checked = locked;
  const text = ref.final.value;
  const bytes = byteLength(text);
  const limit = store.limitOf(rec.area);
  const level = byteLevel(bytes, limit);
  clear(ref.bytes, text ? `${bytes}` : '-');
  ref.bytes.classList.toggle('text-danger', level === 'over' && !!text);
  clear(ref.status, badge(STATUS_LABELS[status], status));
  if (ref.std) { const n = parseStandards(live.achievement).length; ref.std.textContent = n ? `성취기준 ${n}` : '성취기준'; }
  clearTimeout(checkTimers.get(id));
  checkTimers.set(id, setTimeout(() => {
    const chk = checkOfText(rec, ref.final.value);
    ref.chk = chk;
    ref.tr.classList.toggle('has-issue', chk.count > 0);
    const ai = chk.empty ? null : aiResult(id, ref);
    const same = new Map(); // 같은 지적은 한 번만, 몇 곳인지 붙인다
    for (const i of chk.empty ? [] : chk.issues) { const k = `${i.kind}|${i.message}`; same.set(k, { i, n: (same.get(k)?.n || 0) + 1 }); }
    const items = chk.empty ? [] : [
      ...[...same.values()].map(({ i, n }) => issueItem(ISSUE_LEVEL[i.kind] || 'warn', n > 1 ? `${i.message} ${n}곳` : i.message)),
      ...(ai ? aiItems(id, row, ref, locked, ai) : []),
    ];
    clear(ref.detailCell, items.length ? h('ul', { class: 'grid-issue-line', 'aria-label': `${row.student.name} 점검 지적` },
      items.slice(0, MAX_LINE_ITEMS), items.length > MAX_LINE_ITEMS ? h('li', { class: 'muted' }, `외 ${items.length - MAX_LINE_ITEMS}건`) : null) : null);
    ref.detail.hidden = !items.length || !ref.showDetail;
    ref.tr.classList.toggle('has-detail', items.length > 0);
    if (chk.empty) { clear(ref.issues, h('span', { class: 'muted' }, '-')); return; }
    clear(ref.issues,
      h('div', { class: 'row gap-1' },
        chk.count ? badge(`문제 ${chk.count}`, 'danger') : h('span', { class: 'small muted' }, '문제 없음'),
        ai ? badge(ai.open.length ? `AI ${ai.open.length}` : (ai.issues.length ? 'AI 다 봄' : 'AI 없음'), ai.open.length ? 'warn' : 'done') : null),
      chk.fixable && !locked ? h('button', {
        type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': `${row.student.name} 글 정리하기`,
        onclick: () => {
          const next = tidyText(ref.final.value);
          if (next === ref.final.value) return;
          ref.final.value = next; autosize(ref.final);
          queue(id, { final: next }); refreshRow(id);
          announce('공백과 맞춤법을 정리했습니다');
        },
      }, '정리') : null);
  }, 250));
}

function rowEl(row) {
  const { cls, student, rec } = row;
  const id = rec.id;
  const sel = h('input', {
    type: 'checkbox', checked: G.selected.has(id), 'aria-label': `${student.name} 고르기`,
    onchange: (e) => { checkOn(id, e.target.checked); onSelection(); },
  });
  const ta = (key, label, rows_) => h('textarea', {
    class: 'textarea grid-ta', rows: String(rows_), value: rec[key] || '', 'aria-label': `${student.name} ${label}`,
    oninput: (e) => { autosize(e.target); queue(id, { [key]: e.target.value }); refreshRow(id); },
  });
  const memo = ta('memo', '메모', 1);
  const fin = ta('final', '최종본', 2);
  const doneBox = h('input', {
    type: 'checkbox', 'aria-label': `${student.name} 완료`,
    onchange: (e) => {
      flushEdits();
      const cur = store.state.records.get(id);
      if (e.target.checked) {
        const c = checkOfText(cur, cur.final);
        if (!String(cur.final || '').trim()) { e.target.checked = false; toast('최종본이 비어 있어 완료로 할 수 없습니다'); return; }
        store.updateRecord(id, { status: 'done' });
        if (c.count) toast(`${student.name}: 문제 ${c.count}건이 남은 채 완료로 표시했습니다`);
      } else store.updateRecord(id, { status: deriveStatus({ ...cur, status: 'x' }) });
      refreshRow(id);
      if (G.selected.has(id)) renderBar(); // 선택 막대의 완료 단추 인원수
    },
  });
  const stdBtn = h('button', { type: 'button', class: 'btn btn-secondary btn-sm', 'aria-label': `${student.name} 성취기준 고르기`, onclick: () => openStandards(row) });
  const ref = {
    tr: null, memo, final: fin, done: doneBox, std: stdBtn,
    bytes: h('td', { class: 'num' }), status: h('td', {}), issues: h('td', { class: 'grid-issue-cell' }),
  };
  const showClass = cls.kind !== 'homeroom';
  const cells = {
    check: () => h('td', { class: 'col-check' }, h('label', { class: 'check-hit' }, sel)),
    no: () => h('td', { class: 'num' }, showClass ? `${Number(String(student.studentId).slice(0, 1))}-${Number(String(student.studentId).slice(1, 3))} ${Number(String(student.studentId).slice(3)) || ''}` : (String(student.studentId).slice(3) * 1 || student.studentId)),
    name: () => h('th', { scope: 'row', class: 'col-name' }, student.name, G.area === 'subject' && groupOf(rec, cls) ? h('span', { class: 'small muted grid-group-tag' }, groupOf(rec, cls).name) : null),
    memo: () => h('td', {}, memo),
    final: () => h('td', {}, fin),
    bytes: () => ref.bytes,
    status: () => ref.status,
    issues: () => ref.issues,
    std: () => h('td', {}, stdBtn),
    done: () => h('td', { class: 'col-done' }, h('label', { class: 'check-hit' }, doneBox)),
  };
  const keys = visibleCols().map((c) => c.key);
  ref.tr = h('tr', { 'data-id': id }, keys.map((k) => cells[k]()));
  // 지적 줄: 체크·번호·이름 칸 아래는 비우고, 그 뒤부터 끝까지 넓게 쓴다 (점검 열을 숨기면 지적 줄도 숨김)
  ref.showDetail = keys.includes('issues');
  ref.detailCell = h('td', { class: 'grid-issue-detail', colspan: String(keys.length - 3) });
  ref.detail = h('tr', { class: 'grid-issue-row', hidden: true }, h('td', { colspan: '3' }), ref.detailCell);
  cellRefs.set(id, ref);
  return [ref.tr, ref.detail];
}

// ---------- 열: 숨기기와 너비 조절 (이 브라우저에만 저장) ----------
const COLS_KEY = 'sgb-v2-grid-cols';
const colPrefs = (() => { try { const v = JSON.parse(localStorage.getItem(COLS_KEY) || 'null'); return { hide: Array.isArray(v?.hide) ? v.hide : [], w: v?.w && typeof v.w === 'object' ? v.w : {} }; } catch { return { hide: [], w: {} }; } })();
const saveColPrefs = () => { try { localStorage.setItem(COLS_KEY, JSON.stringify(colPrefs)); } catch { /* 저장 못 하면 이번에만 */ } };
// hideable: 숨길 수 있는 열. resize: 너비를 끌어 바꿀 수 있는 열 (최종본은 남는 폭을 모두 씀)
function allCols() {
  const wide = rows.some((r) => r.cls.kind !== 'homeroom'); // 교과·동아리 반은 학년-반 번호로 보인다
  const p = G.panel;
  return [
    { key: 'check', label: '', w: 44 },
    { key: 'no', label: wide ? '반 번호' : '번호', w: wide ? 76 : 48, num: true },
    { key: 'name', label: '이름', w: 76, resize: true },
    { key: 'memo', label: '메모', w: p ? '14%' : '18%', hideable: true, resize: true },
    { key: 'final', label: '최종본', w: 'auto' },
    { key: 'bytes', label: '바이트', w: 64, num: true, hideable: true },
    p ? null : { key: 'status', label: '상태', w: 72, hideable: true },
    { key: 'issues', label: '점검', w: p ? 96 : 104, hideable: true, resize: true },
    G.area === 'subject' && !p ? { key: 'std', label: '성취기준', w: 104, hideable: true } : null,
    p ? null : { key: 'done', label: '완료', w: 52, hideable: true },
  ].filter(Boolean);
}
const visibleCols = () => allCols().filter((c) => !(c.hideable && colPrefs.hide.includes(c.key)));
const colWidth = (c) => (colPrefs.w[c.key] ? `${colPrefs.w[c.key]}px` : typeof c.w === 'number' ? `${c.w}px` : c.w);
const COL_MIN = 48; const COL_MAX = 640;

/** 머리 칸 오른쪽 끝의 손잡이: 끌거나, 포커스 뒤 왼쪽·오른쪽 화살표로 16px씩. 두 번 누르면 처음 너비 */
function resizer(c, col) {
  const set = (px) => { const v = Math.round(Math.min(COL_MAX, Math.max(COL_MIN, px))); colPrefs.w[c.key] = v; col.style.width = `${v}px`; el.setAttribute('aria-valuenow', String(v)); return v; };
  const el = h('span', {
    class: 'col-resize', role: 'separator', tabindex: '0', 'aria-orientation': 'vertical', 'aria-label': `${c.label} 열 너비 (왼쪽·오른쪽 화살표로 조절)`,
    'aria-valuemin': String(COL_MIN), 'aria-valuemax': String(COL_MAX),
    onpointerdown: (e) => {
      e.preventDefault();
      const th = el.parentElement; const x0 = e.clientX; const w0 = th.getBoundingClientRect().width;
      el.setPointerCapture?.(e.pointerId);
      const move = (ev) => { set(w0 + ev.clientX - x0); };
      const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); saveColPrefs(); resizeAll(); };
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
    },
    onkeydown: (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const cur = el.parentElement.getBoundingClientRect().width;
      announce(`${c.label} 열 ${set(cur + (e.key === 'ArrowRight' ? 16 : -16))}px`);
      saveColPrefs(); resizeAll();
    },
    ondblclick: () => { delete colPrefs.w[c.key]; saveColPrefs(); renderTable(); },
  });
  return el;
}

/** 표 위 '보이는 열' 메뉴 */
function colMenu() {
  const opts = allCols().filter((c) => c.hideable);
  const hidden = opts.filter((c) => colPrefs.hide.includes(c.key)).length;
  return h('details', { class: 'grid-colmenu' },
    h('summary', { class: 'btn btn-ghost btn-sm' }, `보이는 열${hidden ? ` (${hidden}개 숨김)` : ''}`),
    h('div', { class: 'stack gap-1 grid-colmenu-body', role: 'group', 'aria-label': '보이는 열' },
      opts.map((c) => h('label', { class: 'check-row', for: `col-${c.key}` },
        h('input', { type: 'checkbox', id: `col-${c.key}`, checked: !colPrefs.hide.includes(c.key), onchange: (e) => {
          colPrefs.hide = e.target.checked ? colPrefs.hide.filter((k) => k !== c.key) : [...colPrefs.hide, c.key];
          saveColPrefs(); renderTable(); document.getElementById(`col-${c.key}`)?.focus();
        } }), h('span', {}, c.label))),
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { colPrefs.hide = []; colPrefs.w = {}; saveColPrefs(); renderTable(); } }, '열 처음대로'),
      h('p', { class: 'hint' }, '열 이름 오른쪽 끝을 끌면 너비가 바뀝니다. 두 번 누르면 처음 너비로 돌아갑니다.')));
}

function renderTable() {
  if (!els.tableHost) return;
  cellRefs.clear();
  rows = buildRows();
  const classes = classesForArea();
  if (!classes.length) { clear(els.tableHost, emptyState('users', '이 영역을 쓰는 반이 없습니다.')); return; }
  if (!rows.length) { clear(els.tableHost, emptyState('users', G.onlySelected ? '체크한 학생이 없습니다. "체크한 학생만"를 끄고 학생을 체크하세요.' : G.hidden.size ? '위에서 반을 체크하면 그 반의 명단이 나옵니다.' : '표시할 학생이 없습니다.', h('a', { class: 'btn btn-primary', href: '#roster' }, '명단으로 가기'))); return; }
  const selAll = h('input', {
    type: 'checkbox', id: 'grid-select-all', 'aria-label': '보이는 학생 모두 고르기',
    onchange: (e) => { for (const r of rows) checkOn(r.rec.id, e.target.checked); syncChecks(); onSelection(); },
  });
  els.selectAll = selAll;
  const body = [];
  let lastCls = null;
  for (const row of rows) {
    if (row.cls.id !== lastCls) {
      lastCls = row.cls.id;
      const mine = rows.filter((r) => r.cls.id === row.cls.id);
      const gbox = h('input', {
        type: 'checkbox', 'aria-label': `${row.cls.name} 전체 고르기`, 'data-group': row.cls.id,
        onchange: (e) => { for (const r of mine) checkOn(r.rec.id, e.target.checked); syncChecks(); onSelection(); },
      });
      body.push(h('tr', { class: 'grid-group' },
        h('td', { class: 'col-check' }, h('label', { class: 'check-hit' }, gbox)),
        h('th', { colspan: String(visibleCols().length - 1), scope: 'colgroup' }, `${row.cls.name} (${KIND_LABELS[row.cls.kind]}${row.cls.subject ? ` · ${row.cls.subject}` : ''}) · ${mine.length}명`)));
    }
    body.push(...rowEl(row));
  }
  const cols = visibleCols();
  const colEls = cols.map((c) => h('col', { style: { width: colWidth(c) } }));
  const table = h('table', { class: 'table grid-table' },
    h('caption', { class: 'sr-only' }, `${AREA_LABELS[G.area]} 작성 표 (명렬순)`),
    h('colgroup', {}, colEls),
    h('thead', {}, h('tr', {}, cols.map((c, i) => h('th', { scope: 'col', class: [c.key === 'check' ? 'col-check' : null, c.num ? 'num' : null, 'grid-th'] },
      c.key === 'check' ? h('label', { class: 'check-hit' }, selAll) : c.label,
      c.resize ? resizer(c, colEls[i]) : null)))),
    h('tbody', {}, body));
  els.table = table;
  clear(els.tableHost, h('div', { class: 'grid-table-actions' }, colMenu()), h('div', { class: 'table-wrap grid-wrap' }, table));
  for (const r of rows) refreshRow(r.rec.id);
  resizeAll();
  syncChecks();
}

function syncChecks() {
  syncBoard();
  if (!els.tableHost) return;
  const ids = rows.map((r) => r.rec.id);
  const n = ids.filter((id) => G.selected.has(id)).length;
  if (els.selectAll) { els.selectAll.checked = ids.length > 0 && n === ids.length; els.selectAll.indeterminate = n > 0 && n < ids.length; }
  els.tableHost.querySelectorAll('tr[data-id]').forEach((tr) => {
    const cb = tr.querySelector('.col-check input');
    if (cb) cb.checked = G.selected.has(tr.dataset.id);
  });
  els.tableHost.querySelectorAll('input[data-group]').forEach((gb) => {
    const mine = rows.filter((r) => r.cls.id === gb.dataset.group);
    const c = mine.filter((r) => G.selected.has(r.rec.id)).length;
    gb.checked = mine.length > 0 && c === mine.length; gb.indeterminate = c > 0 && c < mine.length;
  });
}

// ---------- 칩 판: 반마다 번호·이름 칩을 한눈에 보고 눌러서 고른다 (교과·동아리 반) ----------
const boardIds = (cls) => store.studentsOf(cls).map((st) => ({ st, id: recordKey(st.studentId, G.area, G.area === 'subject' ? cls.subject : null) }));
// 이 영역에 써 둔 것(최종본, 초안, 메모)이 있는 학생의 기록 id
function writtenIds() {
  const out = [];
  for (const cls of classesForArea()) for (const { id } of boardIds(cls)) {
    const r = store.state.records.get(id);
    if (r && [r.final, r.draft, r.memo].some((t) => String(t || '').trim())) out.push(id);
  }
  return out;
}
// 다시 들어왔을 때 '체크한 학생만' 표가 비지 않게, 써 둔 학생을 명단에 넣어 둔다 (체크는 하지 않음)
function seedWritten() {
  if (!G.onlySelected || G.seeded === G.area || G.listed.size || G.selected.size) return;
  const ids = writtenIds();
  if (!ids.length) return;
  for (const id of ids) G.listed.add(id);
  G.seeded = G.area;
}
function addWritten() {
  const ids = writtenIds().filter((id) => !inList(id));
  if (!ids.length) { toast('더 불러올 학생이 없습니다 (써 둔 학생은 이미 표에 있습니다)'); return; }
  for (const id of ids) G.listed.add(id);
  renderAll();
  toast(`써 둔 학생 ${ids.length}명을 표에 불러왔습니다`);
}

function renderBoard() {
  if (!els.board) return;
  const kinds = G.area === 'subject' || G.area === 'club';
  const all = kinds ? classesForArea() : [];
  if (!all.length) { clear(els.board); els.board.hidden = true; return; }
  els.board.hidden = false;
  const search = h('input', {
    class: 'input board-search', type: 'search', id: 'board-search', autocomplete: 'off', spellcheck: 'false',
    value: G.boardQuery, placeholder: '이름, 초성(ㄱㄱㅇ), 번호, 학번으로 찾기',
    'aria-describedby': 'board-search-hint',
    oninput: (e) => { G.boardQuery = e.target.value; renderBoardBody(); },
    onkeydown: (e) => {
      if (e.key === 'Escape' && G.boardQuery) { e.preventDefault(); e.target.value = ''; G.boardQuery = ''; renderBoardBody(); return; }
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      const found = boardMatches();
      if (found.length !== 1) { announce(found.length ? `${found.length}명을 찾았습니다. 더 좁혀 주세요.` : '찾은 학생이 없습니다.'); return; }
      const { st, id } = found[0];
      if (inList(id)) listOff(id); else listOn(id);
      announce(`${st.name} ${inList(id) ? '고름' : '풂'}`);
      e.target.value = ''; G.boardQuery = '';
      onSelection(); renderBoardBody();
      document.getElementById('board-search')?.focus();
    },
  });
  els.boardBody = h('div', { class: 'stack gap-2' });
  clear(els.board,
    h('div', { class: 'row-between' }, h('h2', { class: 'section-title' }, '학생 고르기'),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', id: 'board-written', onclick: addWritten }, `써 둔 학생 불러오기${writtenIds().length ? ` (${writtenIds().length}명)` : ''}`),
        h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: () => clearSelection(true) }, '선택 모두 해제'))),
    field('학생 찾기', search),
    h('p', { class: 'small muted', id: 'board-search-hint' }, '최종본·초안·메모를 써 둔 학생은 들어올 때 표에 불러옵니다 (체크는 하지 않음). 모든 반에서 찾습니다. 한 명만 찾으면 Enter로 바로 고르고, 여러 명은 띄어 써서 함께 찾습니다 (예: 가온 도윤). Esc로 지웁니다. 이름을 눌러 고르고 다시 누르면 풉니다. 밑줄이 있는 학생은 최종본이 이미 있습니다.'),
    els.boardBody);
  renderBoardBody();
}

/** 검색어에 맞는 학생 (보이는 반과 숨긴 반 모두) */
function boardMatches() {
  const out = [];
  for (const cls of classesForArea()) for (const m of boardIds(cls)) if (matchStudent(m.st, G.boardQuery)) out.push({ ...m, cls });
  return out;
}

const boardChip = (cls, st, id, label) => h('button', {
  type: 'button', class: 'chip board-chip', 'data-board-id': id, 'data-cls': cls.id, 'aria-pressed': String(inList(id)),
  title: `${cls.name} ${st.studentId} ${st.name}`,
  onclick: () => { if (inList(id)) listOff(id); else listOn(id); onSelection(); },
}, label);

function renderBoardBody() {
  if (!els.boardBody) return;
  const numOf = (st) => Number(String(st.studentId).slice(3)) || st.studentId;
  if (G.boardQuery.trim()) {
    const found = boardMatches();
    clear(els.boardBody, found.length
      ? h('section', { class: 'stack gap-1 board-class', 'aria-label': '찾은 학생' },
        h('div', { class: 'row' },
          h('strong', {}, `찾은 학생 ${found.length}명`),
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { found.forEach((m) => listOn(m.id)); onSelection(); } }, '찾은 학생 모두 고르기'),
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { found.forEach((m) => listOff(m.id)); onSelection(); } }, '찾은 학생 풀기')),
        h('div', { class: 'board-grid board-grid-wide', role: 'group', 'aria-label': '찾은 학생' },
          found.map(({ cls, st, id }) => boardChip(cls, st, id, `${cls.name} ${numOf(st)} ${st.name}`))))
      : h('p', { class: 'small muted', role: 'status' }, '찾은 학생이 없습니다.'));
    syncBoard();
    return;
  }
  const list = classesForArea().filter((c) => !G.hidden.has(c.id));
  clear(els.boardBody, list.length ? list.map((cls) => {
    const members = boardIds(cls);
    return h('section', { class: 'stack gap-1 board-class', 'aria-label': `${cls.name} 학생 고르기` },
      h('div', { class: 'row' },
        h('strong', {}, `${cls.name}${cls.subject ? ` (${cls.subject})` : ''}`),
        h('span', { class: 'small muted num', 'data-board-count': cls.id }),
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { members.forEach((m) => listOn(m.id)); onSelection(); } }, '반 전체'),
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { members.forEach((m) => listOff(m.id)); onSelection(); } }, '반 해제')),
      h('div', { class: 'board-grid', role: 'group', 'aria-label': `${cls.name} 학생` }, members.map(({ st, id }) => boardChip(cls, st, id, `${numOf(st)} ${st.name}`))));
  }) : h('p', { class: 'small muted' }, '위에서 반을 체크하면 그 반 학생이 여기 나옵니다. 반을 열지 않아도 이름으로 찾아 고를 수 있습니다.'));
  syncBoard();
}

function syncBoard() {
  if (!els.board || els.board.hidden) return;
  els.board.querySelectorAll('[data-board-id]').forEach((b) => {
    const id = b.dataset.boardId;
    b.setAttribute('aria-pressed', String(inList(id)));
    const fin = (store.state.records.get(id)?.final || '').trim();
    b.classList.toggle('is-written', !!fin);
  });
  els.board.querySelectorAll('[data-board-count]').forEach((el) => {
    const chips = [...els.board.querySelectorAll(`[data-cls="${el.dataset.boardCount}"]`)];
    el.textContent = `${chips.filter((b) => inList(b.dataset.boardId)).length}/${chips.length}명 선택`;
  });
}

// 명단(학생 고르기 판)에 든 학생: 판에서 고르면 명단에 넣고 체크, 판에서 풀면 명단에서도 뺀다
function inList(id) { return G.listed.has(id) || G.selected.has(id); }
function listOn(id) { G.listed.add(id); G.selected.add(id); }
function listOff(id) { G.listed.delete(id); G.selected.delete(id); }
// 표의 체크: 체크하면 명단에도 넣고, 풀면 체크만 푼다 (명단에서 사라지지 않게)
function checkOn(id, on) { if (on) listOn(id); else G.selected.delete(id); }
function selectedRows() { return rows.filter((r) => G.selected.has(r.rec.id)); }

// 학생을 고르면 초안 만들기 패널을 바로 열고, 모두 풀면 닫는다
function onSelection() {
  const n = selectedRows().length;
  const toggle = (n > 0) !== G.panel;
  if (toggle) G.panel = n > 0;
  if (toggle) applyLayout(); else if (G.onlySelected) renderTable(); // 판에서 풀면 그 학생은 표에서 빠진다 (표에서 체크를 풀면 남음)
  syncChecks();
  renderBar();
  if (G.panel) renderPanel();
  // 좁은 화면은 패널이 표 아래에 생기니, 처음 열 때 패널로 내려간다
  if (toggle && G.panel && window.matchMedia?.('(max-width: 1099px)').matches) els.panel?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}
function openPanel() { G.panel = true; applyLayout(); renderPanel(); renderBar(); document.getElementById('grid-common')?.focus(); }

// ---------- 성취기준 ----------
/** 이 학생에게 쓸 성취기준 글: 패널에서 체크한 것 > 학생에게 고른 것 > 반에 올려 둔 전체 */
function achFor(rec, cls) {
  if (G.stds.size) return standardsText(G.stds);
  return rec.achievement || cls?.achievement || '';
}

/** 학생 한 명이 성취한 성취기준을 체크한다. 아무것도 안 고르면 반에 올려 둔 전체를 AI에 알려 준다 */
function openStandards(row) {
  const rec = store.state.records.get(row.rec.id) || row.rec;
  const all = parseStandards(row.cls.achievement);
  const mine = new Set(parseStandards(rec.achievement).map((x) => x.line));
  const extra = [...mine].filter((l) => !all.some((x) => x.line === l)); // 반 목록에 없는 직접 쓴 줄
  const items = [...all.map((x) => x.line), ...extra];
  if (!items.length) {
    openDialog({
      title: `${row.student.name} 성취기준`,
      body: [h('p', {}, '이 반에 올려 둔 성취기준이 없습니다. 명단 화면의 반 설정에서 성취기준을 먼저 올려 주세요.'), h('a', { class: 'btn btn-secondary', href: `#roster?class=${encodeURIComponent(row.cls.id)}` }, '명단으로 가기')],
      actions: [{ label: '닫기', variant: 'secondary', value: true }],
    });
    return;
  }
  const checked = new Set(mine);
  const boxes = items.map((line, i) => h('label', { class: 'check-row grid-std', for: `std-${i}` },
    h('input', { type: 'checkbox', id: `std-${i}`, checked: checked.has(line), onchange: (e) => { if (e.target.checked) checked.add(line); else checked.delete(line); } }),
    h('span', {}, line)));
  const dlg = openDialog({
    title: `${row.student.name}이(가) 성취한 성취기준`,
    wide: true,
    body: [
      h('p', { class: 'small muted' }, '체크한 성취기준을 포함해 글을 만듭니다. 아무것도 체크하지 않으면 반에 올려 둔 성취기준 전체를 AI에 알려 줍니다.'),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { items.forEach((l, i) => { checked.add(l); const b = dlg.el.querySelector(`#std-${i}`); if (b) b.checked = true; }); } }, '모두 체크'),
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { checked.clear(); dlg.el.querySelectorAll('input[type=checkbox]').forEach((b) => { b.checked = false; }); } }, '모두 풀기')),
      h('div', { class: 'stack gap-1' }, boxes),
    ],
    actions: [{ label: '취소', variant: 'secondary', value: false }, { label: '저장', variant: 'primary', value: true }],
  });
  dlg.closed.then((ok) => {
    if (!ok) return;
    store.updateRecord(row.rec.id, { achievement: standardsText(items.filter((l) => checked.has(l))) });
    refreshRow(row.rec.id);
    toast(`${row.student.name}: 성취기준 ${checked.size}개를 골랐습니다`);
  });
}

// ---------- 위쪽 ----------
// 점검기로 보내기: 고른 학생(없으면 표의 모든 학생)의 최종본을 점검기에 넘기고 점검기를 연다
function sendToChecker() {
  flushEdits();
  const src = selectedRows().length ? selectedRows() : rows;
  const items = src.map((r) => ({
    studentId: r.student.studentId, name: r.student.name, area: G.area, subject: G.area === 'subject' ? r.cls.subject || '' : '',
    text: liveRec(r.rec).final || '',
  }));
  const groups = groupsForCheck(items);
  if (!groups.length) { toast('보낼 최종본이 없습니다. 최종본을 쓴 학생이 있어야 점검할 수 있습니다.'); return; }
  const school = store.state.settings?.schoolLevel === 'middle' ? 'mid' : 'high';
  const r = writeBatch(window.localStorage, { source: 'textgenerator-v2', school, groups });
  if (!r.ok) { toast(r.reason, { danger: true }); return; }
  openTool('sgb-checker', '../sgb-checker/');
  toast(`최종본 ${r.count}명을 점검기로 보냈습니다. 5분 안에 열려야 넘어갑니다.`);
}

function renderBar() {
  if (!els.bar) return;
  const n = selectedRows().length;
  clear(els.bar,
    n ? null : h('p', { class: 'small muted' }, '초안을 만들 학생을 표에서 체크하면 오른쪽에 초안 만들기 패널이 열립니다. 여러 명을 체크하면 함께 만듭니다.'),
    eventBar(),
    aiBar(),
    groupBar(),
    n ? h('div', { class: 'row grid-selbar', role: 'status' },
      h('strong', {}, `${n}명 선택`),
      G.panel ? null : h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: openPanel }, '초안 만들기 패널 열기'),
      doneButtons(),
      h('button', { type: 'button', class: 'btn btn-danger btn-sm', onclick: openClearDialog }, '작성 내용 지우기'),
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => clearSelection() }, `선택 모두 해제 (${G.selected.size}명)`)) : null);
}
/** 선택 막대: 고른 학생을 한꺼번에 완료로 / 완료 풀기 */
function doneButtons() {
  const recs = selectedRows().map((r) => liveRec(r.rec));
  const can = planDone(recs, true).summary.changed;
  const undo = planDone(recs, false).summary.changed;
  return [
    h('button', { type: 'button', class: 'btn btn-secondary btn-sm', id: 'bar-done', disabled: !can, title: can ? '' : '최종본이 있고 아직 완료가 아닌 학생이 없습니다', onclick: () => markDoneSelected(true) }, icon('check'), `완료로 표시${can ? ` (${can}명)` : ''}`),
    undo ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', id: 'bar-undone', onclick: () => markDoneSelected(false) }, `완료 풀기 (${undo}명)`) : null,
  ];
}
function markDoneSelected(on) {
  flushEdits();
  const recs = selectedRows().map((r) => store.state.records.get(r.rec.id) || r.rec);
  const p = planDone(recs, on);
  if (!p.ids.length) { toast(on ? '완료로 표시할 학생이 없습니다 (최종본이 비었거나 이미 완료)' : '완료를 풀 학생이 없습니다'); return; }
  const before = new Map(p.ids.map((id) => [id, store.state.records.get(id)?.status]));
  let issues = 0;
  for (const id of p.ids) {
    const cur = store.state.records.get(id);
    if (on) { if (checkOfText(cur, cur.final).count) issues += 1; store.updateRecord(id, { status: 'done' }); }
    else store.updateRecord(id, { status: deriveStatus({ ...cur, status: 'x' }) });
    refreshRow(id);
  }
  renderBar(); if (G.panel) renderPanel();
  const s = p.summary;
  const msg = on
    ? `${s.changed}명을 완료로 표시했습니다.${s.empty ? ` 최종본이 빈 ${s.empty}명은 건너뜀.` : ''}${issues ? ` 문제가 남은 학생 ${issues}명.` : ''}`
    : `${s.changed}명의 완료를 풀었습니다.`;
  toast(msg, { action: '되돌리기', onAction: () => {
    for (const [id, st] of before) { store.updateRecord(id, { status: st }); refreshRow(id); }
    renderBar(); if (G.panel) renderPanel();
    toast('되돌렸습니다');
  } });
}

/** 고른 학생 모두 해제 (숨긴 반에서 고른 학생까지). all: 학생 고르기 판에서 누르면 명단도 비운다 */
function clearSelection(all = false) {
  const n = all ? new Set([...G.selected, ...G.listed]).size : G.selected.size;
  if (!n) return;
  G.selected.clear();
  if (all) G.listed.clear();
  onSelection();
  renderBoard();
  announce(`${n}명의 선택을 모두 풀었습니다`);
}

/** 고른 학생의 작성 내용을 한꺼번에 지운다 (무엇을 지울지 고르고, 지운 뒤 되돌리기) */
function openClearDialog() {
  flushEdits();
  const sel = selectedRows();
  if (!sel.length) { toast('고른 학생이 없습니다'); return; }
  const parts = { final: true, draft: true, memo: false };
  let includeDone = false;
  const recs = () => sel.map((r) => store.state.records.get(r.rec.id) || r.rec);
  const info = h('p', { class: 'small', role: 'status' });
  const paint = () => {
    const p = planClear(recs(), parts, { includeDone });
    const s = p.summary;
    clear(info, `${s.cleared}명의 내용을 지웁니다.${s.empty ? ` 지울 내용이 없는 ${s.empty}명은 그대로.` : ''}${s.done ? ` 완료한 ${s.done}명은 건너뜁니다.` : ''}`);
    return p;
  };
  const boxes = Object.entries(CLEAR_PARTS).map(([k, label]) => h('label', { class: 'check-row', for: `clr-${k}` },
    h('input', { type: 'checkbox', id: `clr-${k}`, checked: parts[k], onchange: (e) => { parts[k] = e.target.checked; paint(); } }), label));
  const doneBox = h('label', { class: 'check-row', for: 'clr-done' },
    h('input', { type: 'checkbox', id: 'clr-done', checked: false, onchange: (e) => { includeDone = e.target.checked; paint(); } }), '완료한 학생도 지우기 (완료가 풀립니다)');
  paint();
  openDialog({
    title: `고른 ${sel.length}명의 작성 내용 지우기`,
    body: [
      h('p', {}, '지울 것을 고르세요. 지운 뒤 알림의 [되돌리기]로 바로 되살릴 수 있습니다.'),
      h('div', { class: 'stack gap-1', role: 'group', 'aria-label': '지울 것' }, boxes),
      doneBox,
      info,
    ],
    actions: [
      { label: '취소', variant: 'secondary', value: false },
      {
        label: '지우기', variant: 'danger',
        onClick: () => {
          if (!parts.final && !parts.draft && !parts.memo) { toast('지울 것을 하나 이상 고르세요'); return false; }
          const p = paint();
          if (!p.patches.length) { toast('지울 내용이 없습니다'); return false; }
          for (const x of p.patches) {
            const patch = { ...x.patch };
            if (patch.status === 'unset') { const cur = store.state.records.get(x.id); patch.status = deriveStatus({ ...cur, ...patch, status: 'x' }); }
            store.updateRecord(x.id, patch);
            refreshRow(x.id, { setText: true });
          }
          G.generated = new Set([...G.generated].filter((id) => !p.patches.some((x) => x.id === id)));
          if (G.panel) renderPanel();
          renderBoard();
          toast(`${p.patches.length}명의 작성 내용을 지웠습니다`, {
            action: '되돌리기',
            onAction: () => { for (const x of p.patches) { store.updateRecord(x.id, x.before); refreshRow(x.id, { setText: true }); } renderBoard(); toast('지운 내용을 되살렸습니다'); },
          });
          announce(`${p.patches.length}명의 작성 내용을 지웠습니다`);
          return true;
        },
      },
    ],
  });
}

function scopeRows() { const sel = selectedRows(); return sel.length ? sel : rows; }

function applyLayout() {
  els.layout?.classList.toggle('has-panel', G.panel);
  if (!G.panel) clear(els.panel);
  els.panel.hidden = !G.panel;
  renderTable();
  setTimeout(resizeAll, 0);
}

// ---------- 초안 만들기 (공통) ----------
function styleFor(rec) {
  if (!G.styleOn) return null;
  return pickExamples(store.getStyles(), rec.area, rec.subject);
}
function startJob({ ids, label, makeRecord, onText, rewrite = null }) {
  if (G.job) return;
  flushEdits();
  const roster = rosterAll();
  const settings = store.state.settings;
  G.short = new Set();
  G.thin = new Set();
  const failed = [];
  const job = { label, total: ids.length, done: 0, failed, short: 0, stopReason: '', batch: null };
  job.batch = createBatch({
    targets: ids, ...batchOptions(settings),
    onProgress: (st) => { job.done = st.done + st.skipped + st.failed.length; job.failed = st.failed; job.stopReason = st.stopReason ? (st.stopMessage || '오류로 멈췄습니다') : ''; job.running = st.running; renderJob(); },
    run: async (rid) => {
      const rec = store.state.records.get(rid);
      if (!rec || rec.status === 'done') return 'skipped';
      const row = rows.find((r) => r.rec.id === rid);
      const st = store.getStudent(rec.studentId);
      if (rewrite) {
        // 지금 글을 토대로 다시 쓰기: 원칙은 초안과 같고 메모에 없는 사실은 더하지 않는다
        const src = rewrite(rec, row);
        if (!src?.text?.trim()) { G.short.add(rid); job.short += 1; return 'skipped'; }
        const out = await refineDraft({ record: makeRecord(rec, row), text: src.text, request: src.request, studentName: st?.name || '', roster, settings, apiKey: store.getApiKey(), style: styleFor(rec), fake: ctx.isFakeAI(), rich: !!src.rich });
        onText(rid, out.text.trim());
        return undefined;
      }
      const res = await generateDrafts({
        record: makeRecord(rec, row), studentName: st?.name || '', roster, settings, apiKey: store.getApiKey(), count: 1, fake: ctx.isFakeAI(), style: styleFor(rec),
      });
      const text = (res?.drafts || []).find((d) => d && d.trim());
      if (res?.insufficient || !text) { G.short.add(rid); job.short += 1; return 'skipped'; }
      if (res?.thin) { G.thin.add(rid); job.thin = (job.thin || 0) + 1; }
      onText(rid, text.trim());
    },
  });
  G.job = job;
  renderBar(); renderJob();
  Promise.resolve(job.batch.start()).catch((e) => { if (!(e instanceof AiError)) console.warn('초안 만들기 중 예상 못 한 오류:', e?.name || 'Error'); }).finally(() => {
    const j = G.job;
    if (j && !j.batch.state.running && j.batch.state.next >= j.total) finishJob();
    else renderJob();
  });
}
function finishJob() {
  const j = G.job;
  if (!j) return;
  const made = j.total - j.short - j.failed.length;
  G.job = null;
  G.candBusy = false;
  renderBar(); renderJob();
  if (G.panel) renderPanel();
  const body = j.summary ? j.summary() : `${made}명 만들었습니다`;
  toast(`${j.label}: ${body}${j.short ? (j.summary ? `, 건너뜀 ${j.short}번` : `, 메모 부족 ${j.short}명`) : ''}${j.failed.length ? `, 실패 ${j.failed.length}${j.summary ? '번' : '명'}` : ''}${j.thin ? ` (재료가 적어 짧게 쓴 학생 ${j.thin}명, 사실 확인 필요)` : ''}`, j.after ? j.after : undefined);
}
function renderJob() {
  if (!els.job) return;
  const j = G.job;
  if (!j) { clear(els.job); els.job.hidden = true; return; }
  els.job.hidden = false;
  const bar = progressBar(j.label); bar.set(j.done, j.total);
  const running = j.batch.state.running;
  clear(els.job,
    h('div', { class: 'row grid-job' },
      h('strong', {}, j.label), h('span', { class: 'small num', 'aria-live': 'polite' }, `${j.done}/${j.total}명${j.short ? ` · 메모 부족 ${j.short}` : ''}${j.batch.state.retrying ? ` · 잠시 뒤 다시 시도 ${j.batch.state.retrying}` : ''}${j.failed.length ? ` · 실패 ${j.failed.length}` : ''}`),
      running ? h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: () => { j.batch.stop(); } }, '멈추기')
        : h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: () => { j.stopReason = ''; Promise.resolve(j.batch.resume()).finally(() => { if (!j.batch.state.running && j.batch.state.next >= j.total) finishJob(); }); renderJob(); } }, '이어서 하기'),
      !running ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => finishJob() }, '그만하기') : null),
    bar,
    j.stopReason ? alertBox('danger', j.stopReason, { role: 'alert' }) : null,
    j.failed.length ? h('ul', { class: 'issue-list' }, j.failed.slice(0, 5).map((f) => h('li', { class: 'is-warn' }, `${store.getStudent(store.state.records.get(f.id)?.studentId)?.name || ''}: ${f.message || '실패'}`))) : null);
}

// ---------- 모둠 ----------
/** 위쪽 모둠 버튼: 누르면 그 모둠 학생을 고르고 패널을 연다 */
function groupBar() {
  if (G.area !== 'subject') return null;
  const shown = classesForArea().filter((c) => G.onlySelected || !G.hidden.has(c.id));
  const list = shown.flatMap((c) => (liveCls(c).groups || []).map((g) => ({ c, g })));
  if (!list.length) return null;
  const many = shown.length > 1;
  return h('div', { class: 'row grid-groups', role: 'group', 'aria-labelledby': 'grid-groups-label' },
    h('span', { class: 'small muted', id: 'grid-groups-label' }, '모둠'),
    list.map(({ c, g }) => h('button', {
      type: 'button', class: 'btn btn-secondary btn-sm', 'aria-label': `${many ? `${c.name} ` : ''}${g.name} ${g.studentIds.length}명 고르기`,
      onclick: () => selectGroup(c, g),
    }, `${many ? `${c.name} ` : ''}${g.name} (${g.studentIds.length}명)`)));
}

function selectGroup(c, g) {
  G.selected.clear(); G.listed.clear();
  for (const sid of g.studentIds) listOn(store.getRecord(sid, G.area, c.subject).id);
  G.hidden.delete(c.id);
  G.panel = true;
  renderBar(); applyLayout(); renderPanel();
  document.getElementById(`gp-group-memo-${g.id}`)?.focus();
}

/** 패널: 고른 학생으로 모둠 만들기, 고른 학생이 든 반의 모둠과 모둠 메모 */
function groupSection(sel) {
  if (G.area !== 'subject') return null;
  const byCls = new Map();
  for (const r of sel) { if (!byCls.has(r.cls.id)) byCls.set(r.cls.id, liveCls(r.cls)); }
  const one = byCls.size === 1 ? [...byCls.values()][0] : null;
  const make = () => {
    if (!one) { toast('모둠은 한 반 안에서 만듭니다. 한 반의 학생만 골라 주세요.'); return; }
    const groups = one.groups || [];
    const g = { id: `g_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: nextGroupName(groups), memo: '', studentIds: sel.map((r) => r.student.studentId) };
    writeGroups(one.id, saveGroup(groups, g));
    toast(`${one.name}에 ${g.name}(${g.studentIds.length}명)을 만들었습니다. 모둠 메모를 적어 주세요.`);
    renderTable(); renderBar(); renderPanel();
    document.getElementById(`gp-group-memo-${g.id}`)?.focus();
  };
  const cards = [...byCls.values()].flatMap((c) => (c.groups || []).map((g) => groupCard(c, g, sel)));
  return h('details', { class: 'gp-details', id: 'gp-group', open: G.groupOpen ?? cards.length > 0, ontoggle: (e) => { G.groupOpen = e.target.open; } },
    h('summary', {}, `모둠 메모${cards.length ? ` (${cards.length}개)` : ''}`),
    h('p', { class: 'hint' }, '같이 활동한 학생을 모둠으로 묶고 공통 메모를 적어 두면, 초안을 만들 때 그 모둠 학생에게 모둠 메모가 들어갑니다. 한 학생은 한 반에서 모둠 하나에만 들어갑니다.'),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn btn-secondary', disabled: !sel.length, onclick: make }, icon('plus'), `고른 ${sel.length}명으로 새 모둠 만들기`)),
    cards.length ? cards : null);
}

function groupCard(c, g, sel) {
  const save = (patch) => {
    const cur = (liveCls(c).groups || []).find((x) => x.id === g.id);
    if (cur) writeGroups(c.id, saveGroup(liveCls(c).groups, { ...cur, ...patch }), { quiet: true });
  };
  const names = g.studentIds.map((sid) => store.getStudent(sid)?.name).filter(Boolean);
  const picked = sel.filter((r) => r.cls.id === c.id).map((r) => r.student.studentId);
  const same = picked.length === g.studentIds.length && picked.every((x) => g.studentIds.includes(x));
  return h('div', { class: 'stack gap-1 grid-draft' },
    h('div', { class: 'row-between' },
      h('label', { class: 'label', for: `gp-group-name-${g.id}` }, '모둠 이름'),
      h('span', { class: 'small muted' }, c.name)),
    h('input', { class: 'input', id: `gp-group-name-${g.id}`, value: g.name, maxlength: '20', onchange: (e) => { save({ name: e.target.value }); renderBar(); renderTable(); } }),
    h('p', { class: 'small' }, `${names.length}명: ${names.join(', ')}`),
    h('label', { class: 'label', for: `gp-group-memo-${g.id}` }, `${g.name} 공통 메모`),
    h('textarea', {
      class: 'textarea', id: `gp-group-memo-${g.id}`, rows: '3', value: g.memo || '',
      placeholder: '예: 주기율표 모둠 탐구에서 족별 성질을 표로 정리하고 발표함.',
      oninput: (e) => save({ memo: e.target.value }), // 바로 저장해야 곧이어 [초안 만들기]를 눌러도 들어간다
    }),
    h('div', { class: 'row' },
      same ? null : h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => selectGroup(c, g) }, '이 모둠 고르기'),
      !same && picked.length ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { writeGroups(c.id, saveGroup(liveCls(c).groups, { ...g, studentIds: picked })); toast(`${g.name}을 고른 ${picked.length}명으로 바꿨습니다`); renderTable(); renderBar(); renderPanel(); } }, `고른 ${picked.length}명으로 바꾸기`) : null,
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => {
        const before = liveCls(c).groups || [];
        writeGroups(c.id, before.filter((x) => x.id !== g.id));
        toast(`${g.name}을 지웠습니다. 학생 메모와 기록은 그대로입니다.`, { action: '되돌리기', onAction: () => { writeGroups(c.id, before); renderTable(); renderBar(); renderPanel(); } });
        renderTable(); renderBar(); renderPanel();
      } }, '모둠 지우기')));
}

// ---------- 오른쪽 패널: 특징 -> 초안 -> 수정 -> 표에 붙여넣기 ----------
function renderPanel() {
  if (!els.panel) return;
  if (!G.panel) { clear(els.panel); return; }
  const sel = selectedRows();
  const traits = TRAITS_BY_AREA[G.area] || [];
  const generated = sel.filter((r) => G.generated.has(r.rec.id));
  const groups = new Map();
  for (const r of sel) { if (!groups.has(r.cls.id)) groups.set(r.cls.id, { cls: r.cls, list: [] }); groups.get(r.cls.id).list.push(r); }
  const picked = pickExamples(store.getStyles(), G.area, G.area === 'subject' ? (sel[0]?.cls.subject || null) : null);
  const canMake = !G.job && !noKey() && sel.length > 0 && (hasShared() || G.withOwn || G.traits.size > 0);
  const madeAny = G.method === 'shared' ? G.cands.length > 0 : generated.length > 0;
  const step = G.step || (madeAny ? 3 : 1);
  const target = h('section', { class: 'stack gap-1', 'aria-labelledby': 'gp-1' },
    h('h3', { class: 'section-title', id: 'gp-1' }, `대상 (${sel.length}명)`),
    sel.length ? h('div', { class: 'stack gap-1' }, [...groups.values()].map((g) => h('p', { class: 'small' }, h('strong', {}, `${g.cls.name}${g.cls.subject ? ` (${g.cls.subject})` : ''}: `), g.list.map((r) => r.student.name).join(', '))))
      : alertBox('info', '표에서 글을 쓸 학생을 체크하세요. 교과반이 여러 개면 반별 제목 줄의 체크로 반 전체를 고를 수 있습니다.'));
  const head = h('div', { class: 'panel-head' },
    h('h2', { class: 'card-title' }, `일괄 작성${sel.length ? ` · ${sel.length}명` : ''}`),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': '패널 닫기', onclick: () => { G.panel = false; applyLayout(); } }, icon('close')));
  const tabs = h('div', { class: 'gp-tabs', role: 'tablist', 'aria-label': '일괄 작성 방식' },
    [['new', '새로 쓰기'], ['redo', '다시 쓰기']].map(([k, t]) => h('button', {
      type: 'button', role: 'tab', class: 'gp-tab', id: `gp-tab-${k}`, 'aria-selected': String(G.tab === k),
      onclick: () => { G.tab = k; renderPanel(); document.getElementById(`gp-tab-${k}`)?.focus(); },
    }, t)));
  if (G.tab === 'redo') {
    clear(els.panel, head, tabs, target, rewriteSection(sel));
    return;
  }
  const goStep = (n) => { G.step = n; renderPanel(); els.panel?.scrollTo?.({ top: 0 }); document.getElementById(`gp-step-${n}`)?.focus(); };
  const stepper = h('ol', { class: 'gp-steps', 'aria-label': '단계' },
    [[1, '재료'], [2, '만들기'], [3, '확인·붙이기']].map(([n, t]) => h('li', {},
      h('button', { type: 'button', class: 'gp-step', id: `gp-step-${n}`, 'aria-current': step === n ? 'step' : null, onclick: () => goStep(n) }, `${'①②③'[n - 1]} ${t}${n === 3 && madeAny ? ` (${G.method === 'shared' ? G.cands.length : generated.length})` : ''}`))));
  const summary = h('div', { class: 'gp-summary row-between' },
    h('span', { class: 'small' }, materialsSummary(sel)),
    h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => goStep(1) }, '고치기'));
  const parts = methodSections(sel, generated, canMake);
  let body;
  if (step === 1) {
    const common = h('textarea', {
      class: 'textarea', id: 'grid-common', rows: '4', value: G.common,
      placeholder: '선택한 학생 모두에게 쓸 특징을 적어 주세요. 예: 학급 회의에서 의견을 조율함. 체육대회 준비를 주도함.',
      oninput: (e) => { G.common = e.target.value; updateMakeButtons(); },
    });
    body = [
      target,
      eventsBox(sel),
      h('section', { class: 'stack', 'aria-labelledby': 'gp-2' },
        h('h3', { class: 'section-title', id: 'gp-2' }, '특징'),
        field(EVENT_AREAS.includes(G.area) ? '공통 특징 (행사와 상관없는 것)' : '공통 특징', common, EVENT_AREAS.includes(G.area) ? '행사에서 한 활동은 위 행사 칸에 행사마다 적습니다. 이름과 학번은 AI로 보내지 않습니다.' : '이름과 학번은 AI로 보내지 않습니다. 학생마다 다른 글이 되도록 학생 메모를 함께 쓸 수 있습니다.'),
        h('div', { class: 'field' }, h('span', { class: 'label', id: 'gp-traits' }, '드러낼 모습'),
          h('div', { class: 'row chips', role: 'group', 'aria-labelledby': 'gp-traits' }, traits.map((t) => chip(t, G.traits.has(t), (on) => { if (on) G.traits.add(t); else G.traits.delete(t); updateMakeButtons(); })))),
        refsBox(),
        standardsBox(sel)),
      detailsBox(picked),
      groupSection(sel),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn btn-primary', id: 'gp-next', onclick: () => goStep(2) }, '다음: 만들기 →')),
    ];
  } else if (step === 2) {
    body = [target, summary, parts[0],
      madeAny ? h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => goStep(3) }, '만든 글 보기 →')) : null];
  } else {
    body = [summary, existingNotice(sel, generated), parts[1], parts[2]];
  }
  clear(els.panel, head, tabs, stepper, ...body);
}

// 3단계: 최종본이 이미 있는 학생이 있으면 붙이는 방식을 맨 위에서 고르게 한다 (모르고 '건너뜀'이 되지 않게)
const MODE_SHORT = { skip: '건너뜀 (그대로 둠)', append: '뒤에 이어씀', overwrite: '새 글로 바꿈' };
function existingNotice(sel, generated) {
  const shown = G.method === 'shared' ? sel.filter((r) => G.assign.has(r.rec.id)) : generated;
  const have = shown.filter((r) => !G.rewrite.has(r.rec.id) && String(liveRec(r.rec).final || '').trim() && statusOf(r.rec) !== 'done');
  if (!have.length) return null;
  const sel_ = h('select', { class: 'select', id: 'gp-mode-top', 'aria-label': '최종본이 이미 있을 때 붙이는 방식', value: G.mode,
    onchange: (e) => { G.mode = e.target.value; G.modeTouched = true; renderPanel(); document.getElementById('gp-mode-top')?.focus(); } },
  Object.entries(MODE_SHORT).map(([k, v]) => h('option', { value: k }, v)));
  return h('div', { class: 'stack gap-1 gp-existing', role: 'group', 'aria-label': '최종본이 이미 있는 학생' },
    h('p', { class: 'small' }, h('strong', {}, `최종본이 이미 있는 학생 ${have.length}명`), `: ${have.slice(0, 6).map((r) => r.student.name).join(', ')}${have.length > 6 ? ` 외 ${have.length - 6}명` : ''}`),
    h('div', { class: 'row align-center' }, h('span', { class: 'small' }, '붙이면'), sel_),
    G.mode === 'skip' ? h('p', { class: 'hint form-error' }, "'건너뜀'이면 이 학생들은 붙여넣기를 눌러도 최종본이 바뀌지 않습니다.") : null);
}

// 재료 요약 한 줄 (2·3단계에서 접어 보여 줌)
function materialsSummary(sel) {
  const ev = EVENT_AREAS.includes(G.area) ? [...G.evIds].length : 0;
  const refs = refsOf().length;
  const out = [
    ev && `행사 ${ev}개`,
    G.common.trim() && '공통 특징',
    G.traits.size && `드러낼 모습 ${G.traits.size}개`,
    refs && `참고 파일 ${refs}개`,
    G.stds.size && `성취기준 ${G.stds.size}개`,
    G.withOwn && '학생 메모',
  ].filter(Boolean);
  return out.length ? `재료: ${out.join(' · ')}` : (sel.length ? '재료가 없습니다. [고치기]에서 넣어 주세요.' : '');
}

// 세부 설정: 자주 바꾸지 않는 것을 접어 둔다. 바꾼 값은 제목에 보여 준다
function detailsBox(picked) {
  const changed = [
    G.targetBytes && `목표 ${targetBytesOf()}바이트`,
    G.request.trim() && '추가 요청 있음',
    !G.withOwn && '학생 메모 안 씀',
    picked && !G.styleOn && '내 스타일 끔',
  ].filter(Boolean);
  return h('details', { class: 'gp-details', open: !!G.detailsOpen, ontoggle: (e) => { G.detailsOpen = e.target.open; } },
    h('summary', {}, `세부 설정${changed.length ? ` (${changed.join(' · ')})` : ''}`),
    h('div', { class: 'stack' },
      targetBytesField(),
      writeModeField({ id: 'gp-writemode', value: store.state.settings.writeMode, onChange: (v) => store.updateSettings({ writeMode: v }) }),
      field('추가 요청 (선택)', h('textarea', { class: 'textarea', id: 'grid-request', rows: '2', value: G.request, placeholder: '예: 리더십을 특히 강조, 문장을 짧게', oninput: (e) => { G.request = e.target.value; } }), '강조점과 문장 모양에만 반영하고, 메모에 없는 사실은 더하지 않습니다.'),
      h('label', { class: 'check-row' }, h('input', { type: 'checkbox', checked: G.withOwn, onchange: (e) => { G.withOwn = e.target.checked; renderPanel(); } }), '학생 메모도 함께 쓰기'),
      picked ? h('label', { class: 'check-row' }, h('input', { type: 'checkbox', checked: G.styleOn, onchange: (e) => { G.styleOn = e.target.checked; renderPanel(); } }), `내 스타일 적용 (${picked.summary})`) : null));
}

// 공통 특징을 쓰는 동안 [초안/후보 만들기] 버튼의 켜짐을 맞춘다 (패널을 다시 그리지 않는다)
function updateMakeButtons() {
  const n = selectedRows().length;
  const base = !G.job && !G.candBusy && !noKey() && n > 0;
  els.panel?.querySelectorAll('[data-make]').forEach((b) => {
    const hasInput = hasShared() || G.traits.size > 0;
    b.disabled = !(base && (b.dataset.make === 'shared' ? hasInput && G.cands.length < candidateTarget(n) : (hasInput || G.withOwn)));
  });
}

// 행사 목록 창 하나: 위에는 등록된 목록(찾기·고치기·지우기), 아래에는 '행사 더하기'(붙여넣기·엑셀 파일·하나씩).
// 같은 행사는 한 번만 넣고, 넣은 행사는 목록에서 노란 줄로 보이며, 넣기·고치기·지우기는 창 안에서 되돌린다.
function gradeGuess() {
  const count = new Map();
  for (const c of classesForArea()) for (const st of store.studentsOf(c)) {
    const g = Number(String(st.studentId || '')[0]);
    if (g >= 1 && g <= 6) count.set(g, (count.get(g) || 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}

function eventBar() {
  if (!EVENT_AREAS.includes(G.area)) return null;
  const n = schoolEvents().length;
  return h('div', { class: 'row grid-events' },
    h('span', { class: 'small' }, n ? `${AREA_LABELS[G.area]} 행사 ${n}개` : `${AREA_LABELS[G.area]} 행사 목록이 없습니다`),
    h('button', { type: 'button', class: 'btn btn-secondary btn-sm', id: 'ev-open', onclick: () => showEvents() }, icon('file'), '행사 목록'),
    h('span', { class: 'small muted' }, '학생을 체크하면 패널에서 쓸 행사를 고릅니다.'));
}

const evKey = (e) => `${e.name}|${e.date}`;

function showEvents() {
  const label = AREA_LABELS[G.area];
  const year = store.state.settings?.schoolYear;
  const listHost = h('div', { class: 'stack gap-1' });
  let query = '';
  let undo = null; // { before, msg }: 열린 창 바깥(토스트)은 누를 수 없어 창 안에 둔다
  const fresh = new Set(); // 이 창에서 방금 넣은 행사 (노란 줄)
  let editId = null;
  let editError = '';
  let editDraft = null; // 오류가 나도 적던 글을 지킨다
  let absId = null; // [결석]을 펼친 행사
  const afterChange = () => { renderList(); renderBar(); if (G.panel) renderPanel(); updateAdd(); };

  // ---------- 목록 ----------
  function saveEdit(e, dateIn, nameIn) {
    const name = nameIn.value.replace(/\s+/g, ' ').trim();
    const d = formatEventDate(dateIn.value, year);
    editDraft = { date: dateIn.value, name: nameIn.value };
    if (!name) { editError = '행사 이름을 적어 주세요.'; renderList(); return; }
    if (!d.ok) { editError = d.error; renderList(); return; }
    const before = schoolEvents();
    if (before.some((x) => x.id !== e.id && x.name === name && x.date === d.value)) { editError = '같은 행사가 이미 있습니다.'; renderList(); return; }
    editId = null; editError = ''; editDraft = null;
    if (name !== e.name || d.value !== e.date) {
      writeSchoolEvents(saveEvent(before, { id: e.id, name, date: d.value }));
      undo = { before, msg: `행사를 고쳤습니다: ${eventLabel({ name, date: d.value })}` };
    }
    afterChange();
    document.querySelector(`[data-ev-edit="${e.id}"]`)?.focus();
  }
  function editRow(e) {
    const dateIn = h('input', { class: 'input', id: 'ev-edit-date', value: editDraft?.date ?? e.date, 'aria-label': '날짜', autocomplete: 'off' });
    const nameIn = h('input', { class: 'input', id: 'ev-edit-name', value: editDraft?.name ?? e.name, 'aria-label': '행사 이름', maxlength: '60', autocomplete: 'off' });
    const cancel = () => { editId = null; editError = ''; editDraft = null; renderList(); document.querySelector(`[data-ev-edit="${e.id}"]`)?.focus(); };
    const onKey = (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); saveEdit(e, dateIn, nameIn); }
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); cancel(); }
    };
    dateIn.addEventListener('keydown', onKey);
    nameIn.addEventListener('keydown', onKey);
    setTimeout(() => nameIn.focus(), 0);
    return h('tr', { class: 'ev-editing' },
      h('td', {}, dateIn),
      h('td', {}, nameIn, editError ? h('div', { class: 'small text-danger', role: 'alert' }, editError) : null),
      h('td', { class: 'nowrap' },
        h('button', { type: 'button', class: 'btn btn-primary btn-sm', id: 'ev-edit-save', onclick: () => saveEdit(e, dateIn, nameIn) }, '저장'),
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: cancel }, '취소')));
  }
  // 행사마다 빠진 학생 체크 (반별). 저장해 두고, 그 학생 글에는 이 행사를 넣지 않는다
  function absRow(e) {
    const gone = new Set((eventAbsent()[e.id] || []).map(String));
    const groups = classesForArea().map((cls) => {
      const list = store.studentsOf(cls);
      if (!list.length) return null;
      return h('fieldset', { class: 'ev-abs-class' },
        h('legend', { class: 'small' }, `${cls.name}${cls.subject ? ` (${cls.subject})` : ''}`),
        h('div', { class: 'ev-abs-grid' }, list.map((st) => {
          const sid = String(st.studentId);
          const id = `ev-abs-${e.id}-${sid}`;
          return h('label', { class: ['check-row', 'small', 'ev-abs-chip', gone.has(sid) && 'is-on'], for: id },
            h('input', { type: 'checkbox', id, checked: gone.has(sid), onchange: (ev) => {
              setEventAbsent(e.id, sid, ev.target.checked);
              renderList(); if (G.panel) renderPanel();
              document.getElementById(id)?.focus();
            } }),
            h('span', {}, `${Number(sid.slice(3)) || ''} ${st.name}`));
        })));
    }).filter(Boolean);
    return h('tr', { class: 'ev-abs-row' }, h('td', { colspan: '3' },
      h('div', { class: 'stack gap-1' },
        h('div', { class: 'row-between' }, h('strong', { class: 'small' }, `${eventLabel(e)}에 빠진 학생 (결석·불참)`),
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { absId = null; renderList(); document.querySelector(`[data-ev-abs="${e.id}"]`)?.focus(); } }, '접기')),
        groups.length ? groups : h('p', { class: 'small muted' }, '이 영역에 학생 명단이 없습니다.'),
        h('p', { class: 'hint' }, '체크한 학생의 글에는 이 행사를 넣지 않습니다. 체크는 바로 저장되고 다음에도 남습니다.'))));
  }
  function viewRow(e) {
    const goneN = (eventAbsent()[e.id] || []).length;
    const open = absId === e.id;
    return [h('tr', { class: fresh.has(e.id) ? 'ev-new' : null },
      h('td', { class: 'nowrap' }, e.date),
      h('td', {}, e.name),
      h('td', { class: 'nowrap' },
        h('button', { type: 'button', class: ['btn', 'btn-ghost', 'btn-sm', goneN && 'ev-abs-has'], 'data-ev-abs': e.id, 'aria-expanded': String(open),
          'aria-label': `${eventLabel(e)} 결석한 학생 체크${goneN ? ` (${goneN}명)` : ''}`,
          onclick: () => { absId = open ? null : e.id; renderList(); document.querySelector(`[data-ev-abs="${e.id}"]`)?.focus(); } }, goneN ? `결석 ${goneN}명` : '결석'),
        h('button', { type: 'button', class: 'icon-btn', 'data-ev-edit': e.id, title: '고치기', 'aria-label': `${eventLabel(e)} 고치기`, onclick: () => { editId = e.id; editError = ''; editDraft = null; renderList(); } }, icon('edit')),
        h('button', { type: 'button', class: 'icon-btn', title: '지우기', 'aria-label': `${eventLabel(e)} 지우기`, onclick: () => {
          const before = schoolEvents();
          writeSchoolEvents(before.filter((x) => x.id !== e.id)); G.evIds.delete(e.id); delete G.evNotes[e.id];
          if (savedNotes()[e.id]) { const rest = { ...savedNotes() }; delete rest[e.id]; store.updateSettings({ eventNotes: rest }); }
          if (eventAbsent()[e.id]) { const rest = { ...eventAbsent() }; delete rest[e.id]; store.updateSettings({ eventAbsent: rest }); }
          undo = { before, msg: `행사를 지웠습니다: ${eventLabel(e)}` };
          afterChange();
          document.getElementById('ev-search')?.focus();
        } }, icon('trash')))), open ? absRow(e) : null];
  }
  function renderList() {
    const all = schoolEvents();
    const q = query.trim();
    const shown = q ? all.filter((e) => `${e.date} ${e.name}`.includes(q)) : all;
    clear(listHost,
      undo ? h('div', { class: 'row-between ev-undo', role: 'status' }, h('span', { class: 'small' }, undo.msg),
        h('button', { type: 'button', class: 'btn btn-secondary btn-sm', id: 'ev-undo', onclick: () => { writeSchoolEvents(undo.before); undo = null; fresh.clear(); afterChange(); } }, '되돌리기')) : null,
      all.length ? h('div', { class: 'row-between' }, search,
        q ? null : h('button', { type: 'button', class: 'btn btn-ghost btn-sm', id: 'ev-clear-all', onclick: () => {
          const before = schoolEvents();
          writeSchoolEvents([]); G.evIds.clear(); fresh.clear();
          undo = { before, msg: `${label} 행사 ${before.length}개를 모두 지웠습니다` };
          afterChange();
        } }, icon('trash'), '모두 지우기')) : null,
      shown.length
        ? h('div', { class: 'table-wrap ev-table-wrap' }, h('table', { class: 'table ev-table' },
          h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, '날짜'), h('th', { scope: 'col' }, '행사'), h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, '결석·고치기·지우기')))),
          h('tbody', {}, shown.map((e) => (e.id === editId ? editRow(e) : viewRow(e))))))
        : h('p', { class: 'small muted' }, all.length ? '찾는 행사가 없습니다.' : '아직 등록된 행사가 없습니다. 아래 \'행사 더하기\'로 넣어 주세요.'),
      all.length ? h('p', { class: 'small muted ev-count' }, `${q ? `${all.length}개 중 ${shown.length}개` : `${label} 행사 ${all.length}개 (날짜순)`}${fresh.size ? ' · 노란 줄은 방금 넣은 행사' : ''}`) : null);
    const first = listHost.querySelector('tr.ev-new');
    if (first) setTimeout(() => first.scrollIntoView({ block: 'nearest' }), 0);
  }
  const search = h('input', { class: 'input ev-search', type: 'search', id: 'ev-search', autocomplete: 'off', 'aria-label': '행사 찾기', placeholder: '행사 이름이나 날짜로 찾기 (예: 체험, 2026.05)', oninput: (e) => { query = e.target.value; renderList(); } });

  // ---------- 행사 더하기 ----------
  let mode = 'paste';
  let pending = { events: [], errors: [] }; // 지금 방식으로 넣을 행사
  const splitNew = (events) => {
    const have = new Set(schoolEvents().map(evKey));
    return { add: events.filter((e) => !have.has(evKey(e))), dup: events.filter((e) => have.has(evKey(e))) };
  };
  function addEvents(events, how) {
    const before = schoolEvents();
    const { add, dup } = splitNew(events);
    if (!add.length) return 0;
    let list = before;
    fresh.clear();
    for (const e of add) { const id = newEventId(); fresh.add(id); list = saveEvent(list, { id, name: e.name, date: e.date }); }
    writeSchoolEvents(list);
    undo = { before, msg: `${how ? `${how} ` : ''}행사 ${add.length}개를 넣었습니다${dup.length ? ` (이미 있는 ${dup.length}개 빼고)` : ''}` };
    query = ''; search.value = '';
    afterChange();
    return add.length;
  }
  const previewList = (events) => {
    const { add, dup } = splitNew(events);
    const lines = [...add.map((e) => h('li', {}, `${e.date} ${e.name}`)), ...dup.map((e) => h('li', { class: 'muted' }, `${e.date} ${e.name} — 이미 있음`))];
    return lines.length ? h('ul', { class: 'small ev-preview' }, lines.slice(0, 8), lines.length > 8 ? h('li', { class: 'muted' }, `… 외 ${lines.length - 8}개`) : null) : null;
  };
  const addBtn = h('button', { type: 'button', class: 'btn btn-primary', id: 'ev-add', onclick: () => doAdd() }, icon('plus'), h('span', {}, '목록에 넣기'));
  function updateAdd() {
    const n = mode === 'one' ? null : splitNew(pending.events).add.length;
    addBtn.lastChild.textContent = n === null ? '목록에 넣기' : `새 행사 ${n}개 목록에 넣기`;
    addBtn.disabled = n === 0;
    if (mode === 'paste') renderPaste();
    if (mode === 'file' && book) renderFile();
  }

  // 붙여넣기: 적는 동안 바로 미리 보기
  const ta = h('textarea', { class: 'textarea', id: 'ev-import', rows: '4', placeholder: '체육대회 5/14\n5월 14일(목) 체육대회\n진로의 날(2026.6.3)\n수학여행\t2026.09.22.~09.23.' });
  const pastePv = h('div', { class: 'stack gap-1', 'aria-live': 'polite' });
  let pasteTimer = 0;
  function renderPaste() {
    pending = ta.value.trim() ? parseEventList(ta.value, year) : { events: [], errors: [] };
    const n = splitNew(pending.events).add.length;
    addBtn.lastChild.textContent = `새 행사 ${n}개 목록에 넣기`;
    addBtn.disabled = !n;
    clear(pastePv, previewList(pending.events),
      pending.errors.length ? h('ul', { class: 'issue-list' }, pending.errors.slice(0, 3).map((x) => h('li', { class: 'is-warn' }, x)), pending.errors.length > 3 ? h('li', { class: 'is-warn' }, `… 외 ${pending.errors.length - 3}줄`) : null) : null);
  }
  ta.addEventListener('input', () => { clearTimeout(pasteTimer); pasteTimer = setTimeout(renderPaste, 150); });
  const pastePanel = h('div', { class: 'stack gap-1' },
    h('p', { class: 'small' }, '한 줄에 행사 하나. 행사명과 날짜의 순서, 날짜 꼴은 상관없습니다 (5/14 체육대회, 체육대회 5월 14일(목), 5/14~5/15). 학년도의 1~2월은 다음 해로 봅니다.'),
    field('붙여넣기', ta), pastePv);

  // 엑셀 파일: 시트·학년을 고르면 바로 미리 보기
  let book = null; // { names, rows, file }
  const fileNote = h('div', { class: 'stack gap-1', role: 'status' });
  const fileBody = h('div', { class: 'stack gap-1', 'aria-live': 'polite' });
  const sheetSel = h('select', { class: 'select', id: 'ev-sheet', onchange: () => renderFile() });
  const gradeSel = h('select', { class: 'select', id: 'ev-grade', onchange: () => renderFile() },
    h('option', { value: '' }, '모든 학년'), [1, 2, 3, 4, 5, 6].map((g) => h('option', { value: String(g) }, `${g}학년`)));
  gradeSel.value = String(gradeGuess());
  function renderFile() {
    const r = parseEventSheet(book.rows(sheetSel.value), { year, grade: Number(gradeSel.value) || null });
    pending = r;
    const { add, dup } = splitNew(r.events);
    addBtn.lastChild.textContent = `새 행사 ${add.length}개 목록에 넣기`;
    addBtn.disabled = !add.length;
    const c = r.columns;
    clear(fileBody,
      h('div', { class: 'row align-end' }, book.names.length > 1 ? field('시트', sheetSel) : null, field('학년', gradeSel)),
      h('p', { class: 'small' }, c
        ? `'${sheetSel.value}' 시트 ${c.header}행 머리글에서 날짜 ${c.date}열, 행사 ${c.name}열${c.grade ? `, 학년 ${c.grade}열` : ''}을 읽었습니다.`
        : `'${sheetSel.value}' 시트에 '날짜'·'내용' 머리글이 없어 줄마다 행사명과 날짜를 찾았습니다.`),
      h('p', {}, h('strong', {}, `새 행사 ${add.length}개`),
        dup.length ? ` · 이미 있는 ${dup.length}개` : '',
        r.skippedGrade ? ` · 학년이 달라 뺀 것 ${r.skippedGrade}개` : '',
        r.errors.length ? ` · 읽지 못한 줄 ${r.errors.length}개` : ''),
      previewList(r.events),
      r.errors.length ? h('ul', { class: 'issue-list' }, r.errors.slice(0, 3).map((x) => h('li', { class: 'is-warn' }, x))) : null);
  }
  const fileIn = h('input', { type: 'file', accept: '.xlsx,.xls,.csv', hidden: true, 'aria-label': '행사 목록 파일', onchange: async () => {
    const f = fileIn.files?.[0]; fileIn.value = '';
    if (!f) return;
    clear(fileNote);
    try {
      const b = await readSheetBook(f);
      book = { ...b, file: f.name };
      clear(sheetSel, book.names.map((n) => h('option', { value: n }, n)));
      sheetSel.value = pickEventSheet(book.names, G.area);
      clear(fileNote, h('span', { class: 'small' }, `파일: ${f.name}`));
      renderFile();
      sheetSel.focus();
    } catch (e) { book = null; clear(fileBody); clear(fileNote, alertBox('danger', e?.message || '파일을 읽지 못했습니다. 엑셀(.xlsx) 또는 CSV인지 확인해 주세요.')); }
  } });
  const filePanel = h('div', { class: 'stack gap-1' },
    h('p', { class: 'small' }, '학교에서 나눠 준 생기부 안내 엑셀도 그대로 올릴 수 있습니다. 시트(예: 자율, 진로)와 학년을 고르면 날짜·활동내용 칸을 찾아 읽습니다.'),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn btn-secondary btn-sm', id: 'ev-file-pick', onclick: () => fileIn.click() }, icon('upload'), '파일 고르기'), fileIn, fileNote),
    fileBody);

  // 하나씩
  const oneDate = h('input', { class: 'input', id: 'ev-one-date', autocomplete: 'off', maxlength: '30', placeholder: '5/14 또는 2026.05.14.' });
  const oneName = h('input', { class: 'input', id: 'ev-one-name', autocomplete: 'off', maxlength: '60', placeholder: '예: 체육대회' });
  const oneErr = h('p', { class: 'hint form-error', role: 'alert' });
  const oneKey = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); doAdd(); } };
  oneDate.addEventListener('keydown', oneKey);
  oneName.addEventListener('keydown', oneKey);
  const onePanel = h('div', { class: 'stack gap-1' },
    h('div', { class: 'ev-one' }, field('날짜 또는 기간', oneDate), field('행사 이름', oneName)), oneErr);

  function doAdd() {
    if (mode === 'one') {
      oneErr.textContent = '';
      const d = formatEventDate(oneDate.value, year);
      const name = oneName.value.replace(/\s+/g, ' ').trim();
      if (!d.ok) { oneErr.textContent = d.error; oneDate.focus(); return; }
      if (!name) { oneErr.textContent = '행사 이름을 적어 주세요.'; oneName.focus(); return; }
      if (!addEvents([{ name, date: d.value }], '')) { oneErr.textContent = '같은 행사가 이미 있습니다.'; return; }
      oneDate.value = ''; oneName.value = '';
      oneDate.focus();
      return;
    }
    if (mode === 'paste') {
      renderPaste();
      if (addEvents(pending.events, '붙여넣은')) { ta.value = ''; renderPaste(); }
      return;
    }
    if (mode === 'file' && book) addEvents(pending.events, '파일에서');
  }

  const panels = { paste: pastePanel, file: filePanel, one: onePanel };
  const segBtns = [['paste', '붙여넣기'], ['file', '엑셀 파일'], ['one', '하나씩']].map(([k, t]) => h('button', {
    type: 'button', class: 'seg-item', role: 'radio', 'aria-checked': String(k === mode), 'data-mode': k,
    onclick: () => setMode(k),
  }, t));
  function setMode(k) {
    mode = k;
    segBtns.forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === k)));
    Object.entries(panels).forEach(([key, p]) => { p.hidden = key !== k; });
    pending = { events: [], errors: [] };
    if (k === 'paste') renderPaste();
    else if (k === 'file') { if (book) renderFile(); else { addBtn.lastChild.textContent = '새 행사 0개 목록에 넣기'; addBtn.disabled = true; } }
    else { addBtn.lastChild.textContent = '목록에 넣기'; addBtn.disabled = false; }
  }
  const addBox = h('section', { class: 'ev-add stack gap-1', 'aria-labelledby': 'ev-add-title' },
    h('div', { class: 'row-between' }, h('h3', { class: 'section-title', id: 'ev-add-title' }, '＋ 행사 더하기'),
      h('div', { class: 'seg', role: 'radiogroup', 'aria-label': '더하는 방식' }, segBtns)),
    pastePanel, filePanel, onePanel,
    h('div', { class: 'row' }, addBtn));
  setMode('paste');

  renderList();
  openDialog({
    title: `${label} 행사 목록`,
    wide: true,
    body: [
      h('p', { class: 'small' }, '모든 반이 함께 쓰는 학교 행사 목록입니다. 학생 패널의 \'행사\'에서 이 목록을 골라 초안에 넣습니다. 연필 단추로 날짜와 이름을 고칩니다 (Enter 저장, Esc 취소). 행사를 넣은 뒤 [결석]을 눌러 그 행사에 빠진 학생을 체크하면 그 학생 글에는 그 행사를 쓰지 않습니다 (저장됨).'),
      listHost,
      addBox,
    ],
    actions: [{ label: '닫기', variant: 'primary', value: false }],
  });
  setTimeout(() => (schoolEvents().length ? search : ta).focus(), 0);
}

// 패널: 이번 초안에 쓸 행사 (자율·진로). 학교 행사 목록에서 체크한다 (새 행사는 [행사 목록] 창에서 더함)
function eventsBox(sel) {
  if (!EVENT_AREAS.includes(G.area) || !sel.length) return null;
  const list = eventsOf(sel[0].cls);
  for (const id of [...G.evIds]) if (!list.some((e) => e.id === id)) G.evIds.delete(id);
  const pick = (id, on) => { if (on) { G.evIds.add(id); if (!G.modeTouched) G.mode = 'append'; } else G.evIds.delete(id); };
  const chosen = list.filter((e) => G.evIds.has(e.id));
  const rest = list.filter((e) => !G.evIds.has(e.id));
  const n = chosen.length;
  // 고른 행사: 행사마다 '이 행사에서 한 활동' (고른 학생 모두에게 같은 내용)
  const chosenBox = n ? h('ul', { class: 'stack gap-1 grid-ev-chosen', 'aria-label': '이번 글에 넣을 행사' }, chosen.map((e) => h('li', { class: 'stack gap-1 grid-ev-on' },
    h('div', { class: 'row-between' },
      h('strong', { class: 'small' }, eventLabel(e)),
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', id: `gp-ev-out-${e.id}`, 'aria-label': `${eventLabel(e)} 빼기`, onclick: () => { pick(e.id, false); renderPanel(); document.getElementById('gp-ev-pick')?.querySelector('summary')?.focus(); } }, '빼기')),
    h('textarea', {
      class: 'textarea grid-ev-note', id: `gp-ev-note-${e.id}`, rows: '2', value: noteOf(e.id),
      'aria-label': `${eventLabel(e)}에서 한 활동`, placeholder: `${e.name}에서 한 활동 (고른 학생 공통). 예: 반 계주 선수로 뛰고 응원을 이끎.`,
      oninput: (ev) => { G.evNotes[e.id] = ev.target.value; updateMakeButtons(); saveNotes(); },
    })))) : null;
  // 고르기: 접을 수 있는 짧은 목록 + 찾기 (긴 목록이 패널을 덮지 않게)
  const search = h('input', { class: 'input', type: 'search', id: 'gp-ev-search', placeholder: '행사 이름이나 날짜로 찾기', 'aria-label': '행사 찾기', value: G.evQuery || '' });
  const items = rest.map((e) => h('li', { 'data-q': `${e.name} ${e.date || ''} ${eventLabel(e)}`.toLowerCase() },
    h('label', { class: 'check-row', for: `gp-ev-${e.id}` },
      h('input', { type: 'checkbox', id: `gp-ev-${e.id}`, checked: false, onchange: (ev) => { if (!ev.target.checked) return; pick(e.id, true); G.evPickOpen = true; renderPanel(); document.getElementById(`gp-ev-note-${e.id}`)?.focus(); } }),
      h('span', {}, eventLabel(e)))));
  const none = h('p', { class: 'hint', hidden: true }, '찾는 행사가 없습니다.');
  const filter = () => {
    const q = search.value.trim().toLowerCase();
    G.evQuery = search.value;
    let shown = 0;
    for (const li of items) { const on = !q || li.dataset.q.includes(q); li.hidden = !on; if (on) shown += 1; }
    none.hidden = shown > 0;
  };
  search.addEventListener('input', filter);
  filter();
  const open = G.evPickOpen ?? n === 0;
  const picker = rest.length ? h('details', { id: 'gp-ev-pick', open, ontoggle: (ev) => { G.evPickOpen = ev.target.open; } },
    h('summary', {}, n ? `행사 더 고르기 (${rest.length}개)` : `행사 고르기 (${rest.length}개)`),
    h('div', { class: 'stack gap-1' }, rest.length > 6 ? search : null,
      h('ul', { class: 'grid-ev-list', role: 'group', 'aria-label': '고를 수 있는 행사' }, items), none)) : null;
  return h('section', { class: 'stack', 'aria-labelledby': 'gp-ev' },
    h('div', { class: 'row-between' }, h('h3', { class: 'section-title', id: 'gp-ev' }, n ? `행사 (${n}개 고름)` : '행사 (이번 글에 넣을 것을 고름)'),
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => showEvents() }, '행사 목록')),
    list.length ? [chosenBox, picker, n ? assignBox(sel, chosen) : null]
      : h('p', { class: 'hint' }, '행사 목록이 없습니다. [행사 목록]에서 학교 행사를 한꺼번에 넣거나 하나씩 더하세요.'),
    h('p', { class: 'hint' }, n
      ? `체크한 행사 ${n}개를 '행사명(날짜)'로 시작해 쓰고, 행사 아래 적은 활동은 그 행사 문장에 넣습니다. 붙여넣기는 '뒤에 이어씀'이라 행사마다 만든 글이 최종본에 쌓입니다.`
      : '행사를 체크하면 글을 행사명(2026.05.14.) 형식으로 시작합니다.'));
}

// 패널: 참고 파일 (계획서, 보고서, 활동 기록표). 글만 꺼내 고른 학생 모두에게 같은 참고 자료로 쓴다
function refsBox() {
  const list = G.refs[G.area] || (G.refs[G.area] = []);
  const status = h('p', { class: 'hint', role: 'status', id: 'gp-ref-status' });
  const input = h('input', {
    type: 'file', id: 'gp-ref-file', accept: REF_ACCEPT, multiple: true, hidden: true,
    onchange: async (e) => {
      const files = [...(e.target.files || [])];
      e.target.value = '';
      if (!files.length) return;
      G.refBusy = true; status.textContent = `${files.length}개 파일을 읽는 중입니다…`;
      const bad = [];
      for (const f of files) {
        try {
          const r = await readRefFile(f);
          list.push({ id: `ref_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, ...r });
        } catch (err) {
          bad.push(`${f.name}: ${err instanceof RefFileError ? err.message : '읽지 못했습니다.'}`);
          if (!(err instanceof RefFileError)) console.warn('참고 파일 읽기 오류:', err?.name || 'Error');
        }
      }
      G.refBusy = false;
      renderPanel();
      const ok = files.length - bad.length;
      if (ok) toast(`참고 파일 ${ok}개를 넣었습니다`);
      if (bad.length) toast(bad.join(' / '), { danger: true });
      document.getElementById('gp-ref-add')?.focus();
    },
  });
  const total = list.reduce((n, r) => n + r.text.length, 0);
  // 파일에서 글을 찾은 학생 (이름·학번이 나온 부분). 고른 학생 가운데 글이 있는 학생과 없는 학생
  const roster = rosterAll();
  const found = new Set(list.flatMap((r) => (r.text.trim() ? studentsInRef(r.text, roster) : [])));
  const picked = selectedRows();
  const withOwn = picked.filter((r) => found.has(String(r.rec.studentId)));
  const without = picked.filter((r) => !found.has(String(r.rec.studentId)));
  const names = (rows) => `${rows.slice(0, 5).map((r) => r.student.name).join(', ')}${rows.length > 5 ? ` 외 ${rows.length - 5}명` : ''}`;
  const foundNote = list.length && found.size && picked.length ? h('div', { class: 'stack gap-1 small grid-ref-found', role: 'status' },
    withOwn.length ? h('p', {}, h('strong', {}, `자기 글이 있는 학생 ${withOwn.length}명`), `: ${names(withOwn)}. 그 학생 글을 바탕으로 씁니다.`) : null,
    without.length ? h('p', {}, h('strong', {}, `자기 글이 없는 학생 ${without.length}명`), `: ${names(without)}. 다른 학생 글을 조금만 참고해 짧게 씁니다.`) : null) : null;
  return h('div', { class: 'field', role: 'group', 'aria-labelledby': 'gp-ref-label' },
    h('div', { class: 'row-between' },
      h('span', { class: 'label', id: 'gp-ref-label' }, `참고 파일${list.length ? ` (${list.length}개)` : ' (선택)'}`),
      h('button', { type: 'button', class: 'btn btn-secondary btn-sm', id: 'gp-ref-add', disabled: G.refBusy, onclick: () => input.click() }, icon('upload'), '파일 올리기'),
      input),
    list.length ? h('ul', { class: 'stack gap-1 grid-ref-list' }, list.map((r) => {
      const ta = h('textarea', {
        class: 'textarea grid-ref-text', rows: '6', value: r.text, 'aria-label': `${r.name}에서 꺼낸 글 (고칠 수 있음)`,
        oninput: (e) => { r.text = e.target.value; updateMakeButtons(); },
      });
      const who = r.text.trim() ? studentsInRef(r.text, roster).length : 0;
      return h('li', { class: 'stack gap-1 grid-ref-item' },
        h('div', { class: 'row-between' },
          h('span', { class: 'small' }, icon('file'), ' ', h('strong', {}, r.name), ` · ${r.text.length.toLocaleString()}자${r.cut ? ' (앞부분만)' : ''}${who ? ` · 학생 글 ${who}명` : ''}`),
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': `${r.name} 빼기`, onclick: () => {
            G.refs[G.area] = list.filter((x) => x.id !== r.id);
            renderPanel(); document.getElementById('gp-ref-add')?.focus();
          } }, '빼기')),
        h('details', {}, h('summary', { class: 'small' }, 'AI에 보낼 글 보기·고치기'), ta));
    })) : null,
    foundNote,
    status,
    h('p', { class: 'hint' }, list.length
      ? `모두 ${total.toLocaleString()}자 (AI에는 1만 2천 자까지). 파일에 학생 이름이나 학번이 나오는 부분은 그 학생의 글로 보고, 학생마다 자기 글만 보냅니다(이름과 학번은 가림). 자기 글이 없는 학생은 다른 학생 글을 조금만 참고해 참여한 사실 중심으로 짧게 쓰고, 다른 학생이 한 일을 그 학생 것으로 쓰지 않습니다. 이름이 없는 부분은 모두에게 같은 배경 자료로 씁니다. 파일은 이 화면에만 두고 저장하지 않습니다.`
      : '계획서, 결과 보고서, 활동 기록표 같은 파일을 올리면 글만 꺼내 참고 자료로 씁니다. 한글(hwp, hwpx), PDF, 엑셀(xlsx, xls, csv), 워드(docx), 텍스트. 이름과 학번은 가려서 보냅니다.'));
}

// 패널: 학생별 행사 배정 (학생당 몇 개를 랜덤으로, 고치기) + 결석한 날 (그날 행사는 그 학생 글에서 뺌)
function assignBox(sel, chosen) {
  const year = store.state.settings?.schoolYear;
  const ids = chosen.map((e) => e.id);
  const assignedN = sel.filter((r) => G.evAssign.has(r.rec.id)).length;
  const absentN = sel.filter((r) => absentText(r.student.studentId).trim() || chosen.some((e) => missedOf(r.student.studentId).has(e.id))).length;
  const keepOpen = () => { G.assignOpen = true; };
  const kIn = h('input', { class: 'input', type: 'number', id: 'gp-ev-k', min: '1', max: String(Math.max(1, chosen.length)), value: String(Math.min(G.evK, chosen.length) || 1), style: 'width: 5rem',
    onchange: (e) => { const v = Math.floor(Number(e.target.value)); if (v >= 1) G.evK = v; } });
  const randomize = () => {
    const k = Math.min(Math.max(1, Math.floor(Number(kIn.value) || G.evK)), chosen.length);
    G.evK = k;
    const out = assignEvents(sel.map((r) => ({ id: r.rec.id, ranges: absentRanges(r.student.studentId), missed: missedOf(r.student.studentId) })), chosen, k);
    for (const [id, list] of out) G.evAssign.set(id, list);
    const short = sel.filter((r) => (out.get(r.rec.id) || []).length < k).length;
    keepOpen(); renderPanel(); updateMakeButtons();
    toast(`${sel.length}명에게 행사를 ${k}개씩 랜덤으로 배정했습니다${short ? ` (결석으로 ${short}명은 그보다 적음)` : ''}`);
    document.getElementById('gp-ev-random')?.focus();
  };
  const clearAll = () => { for (const r of sel) G.evAssign.delete(r.rec.id); keepOpen(); renderPanel(); toast('배정을 지웠습니다. 고른 행사를 모두 씁니다 (결석한 날은 뺌)'); document.getElementById('gp-ev-random')?.focus(); };
  const paste = h('textarea', { class: 'textarea', id: 'gp-absent-paste', rows: '3', placeholder: '한 줄에 한 학생: 번호(또는 학번, 이름)와 날짜\n예: 3 5/14, 6/10~6/12\n12 2026.09.20.' });
  const pasteErr = h('p', { class: 'hint form-error', role: 'alert' });
  const applyPaste = () => {
    const { byId, errors } = parseAbsentPaste(paste.value, sel.map((r) => r.student), year);
    if (byId.size) saveAbsentDates(Object.fromEntries(byId));
    keepOpen(); renderPanel();
    if (byId.size) toast(`${byId.size}명의 결석한 날을 넣었습니다`);
    if (errors.length) { const p = document.getElementById('gp-absent-err'); if (p) p.textContent = errors.slice(0, 5).join(' / ') + (errors.length > 5 ? ` 외 ${errors.length - 5}줄` : ''); }
  };
  pasteErr.id = 'gp-absent-err';
  const rowsEl = sel.map((r) => {
    const sid = r.student.studentId;
    const ranges = absentRanges(sid);
    const missed = missedOf(sid);
    const mine = G.evAssign.get(r.rec.id);
    const using = eventsForStudent(chosen, mine, ranges, missed).map((e) => e.id);
    const absentIn = h('input', { class: 'input', type: 'text', id: `gp-absent-${sid}`, value: absentText(sid), placeholder: '결석한 날 (예: 5/14)', 'aria-label': `${r.student.name} 결석한 날`,
      onchange: (e) => {
        const v = e.target.value.trim();
        const { bad } = parseAbsentDates(v, year);
        if (bad.length) { e.target.setAttribute('aria-invalid', 'true'); toast(`날짜를 읽지 못했습니다: ${bad.join(', ')}`, { danger: true }); return; }
        e.target.removeAttribute('aria-invalid');
        saveAbsentDates({ [sid]: v });
        keepOpen(); renderPanel(); document.getElementById(`gp-absent-${sid}`)?.focus();
      } });
    const chips = chosen.map((e) => {
      const blocked = isBlocked(e, ranges, missed);
      const on = using.includes(e.id);
      return h('label', { class: ['check-row', 'small', 'assign-chip', blocked && 'is-blocked'], for: `gp-asg-${r.rec.id}-${e.id}`, title: blocked ? '결석했거나 빠진 행사라 쓰지 않음 (행사 목록의 [결석]에서 고침)' : '' },
        h('input', { type: 'checkbox', id: `gp-asg-${r.rec.id}-${e.id}`, checked: on, disabled: blocked,
          onchange: (ev) => {
            const cur = new Set(G.evAssign.get(r.rec.id) || ids);
            if (ev.target.checked) cur.add(e.id); else cur.delete(e.id);
            G.evAssign.set(r.rec.id, ids.filter((x) => cur.has(x)));
            keepOpen(); renderPanel(); updateMakeButtons(); document.getElementById(`gp-asg-${r.rec.id}-${e.id}`)?.focus();
          } }),
        h('span', {}, blocked ? `${e.name} (결석)` : e.name));
    });
    return h('li', { class: 'stack gap-1 assign-row' },
      h('div', { class: 'row-between' }, h('strong', { class: 'small' }, `${Number(String(sid).slice(3)) || ''}번 ${r.student.name}`), h('span', { class: 'small text-muted' }, `${using.length}개${mine ? '' : ' (모두)'}`)),
      absentIn,
      h('div', { class: 'row assign-chips', role: 'group', 'aria-label': `${r.student.name}이 쓸 행사` }, chips));
  });
  const open = G.assignOpen ?? (assignedN > 0 || absentN > 0);
  return h('details', { id: 'gp-assign', open, ontoggle: (e) => { G.assignOpen = e.target.open; } },
    h('summary', {}, `학생별 행사 배정${assignedN ? ` (${assignedN}명 배정)` : ''}${absentN ? ` · 결석 ${absentN}명` : ''}`),
    h('div', { class: 'stack gap-1' },
      h('p', { class: 'hint' }, '배정하지 않으면 고른 행사를 모두 씁니다. 결석한 날 행사와 행사 목록에서 [결석]으로 체크한 행사는 배정과 상관없이 그 학생 글에서 뺍니다. 결석 기록은 저장해 두고 다음에도 씁니다.'),
      h('div', { class: 'row align-end' }, field('학생당 행사 수', kIn),
        h('button', { type: 'button', class: 'btn btn-secondary btn-sm', id: 'gp-ev-random', onclick: randomize }, icon('spark'), assignedN ? '다시 랜덤 배정' : '랜덤 배정'),
        assignedN ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: clearAll }, '배정 지우기') : null),
      h('details', {}, h('summary', { class: 'small' }, '결석한 날 한꺼번에 붙여넣기'),
        h('div', { class: 'stack gap-1' }, paste, pasteErr, h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn btn-secondary btn-sm', id: 'gp-absent-apply', onclick: applyPaste }, '넣기')))),
      h('ul', { class: 'stack gap-1 assign-list', 'aria-label': '학생별 행사' }, rowsEl)));
}

// 패널: 이번 초안에 쓸 성취기준 (고른 학생들 반에 올려 둔 것을 모아 보여 준다)
function standardsBox(sel) {
  if (G.area !== 'subject') return null;
  const list = [];
  const seen = new Set();
  for (const r of sel) for (const x of parseStandards(r.cls.achievement)) if (!seen.has(x.line)) { seen.add(x.line); list.push(x.line); }
  for (const l of [...G.stds]) if (!seen.has(l)) G.stds.delete(l); // 다른 반을 고르면 없는 줄은 뺀다
  if (!list.length) return h('p', { class: 'hint' }, '반에 올려 둔 성취기준이 없습니다. 명단 화면의 반 설정에서 올리면 여기서 고를 수 있습니다.');
  return h('div', { class: 'field' }, h('span', { class: 'label', id: 'gp-std' }, '이번 글에 포함할 성취기준 (성취한 것을 체크)'),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { list.forEach((l) => G.stds.add(l)); renderPanel(); } }, '모두 체크'),
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { G.stds.clear(); renderPanel(); } }, '모두 풀기')),
    h('div', { class: 'stack gap-1', role: 'group', 'aria-labelledby': 'gp-std' }, list.map((l, i) => h('label', { class: 'check-row grid-std', for: `gp-std-${i}` },
      h('input', { type: 'checkbox', id: `gp-std-${i}`, checked: G.stds.has(l), onchange: (e) => { if (e.target.checked) G.stds.add(l); else G.stds.delete(l); } }),
      h('span', {}, l)))),
    h('p', { class: 'hint' }, G.stds.size ? '체크한 성취기준으로 글을 만듭니다 (학생별로 고른 것보다 우선).' : '아무것도 체크하지 않으면 학생별로 고른 성취기준, 없으면 반에 올려 둔 전체를 씁니다.'));
}

// 목표 바이트: 영역 한도 안에서. 메모가 짧아도 이 분량에 가깝게 풀어 쓴다
function targetBytesOf() {
  const lim = store.limitOf(G.area);
  const v = Number(G.targetBytes);
  return v > 0 ? Math.min(v, lim) : Math.round((lim * 0.7) / 10) * 10;
}
function targetBytesField() {
  const lim = store.limitOf(G.area);
  const hint = h('span', { class: 'hint', id: 'gp-bytes-hint' });
  const paint = () => clear(hint, `한도 ${lim}바이트 중. 대략 ${Math.floor(targetBytesOf() / 2.6)}자. 메모가 짧아도 메모의 사실을 과정·태도·배운 점으로 풀어 이 분량에 가깝게 씁니다.`);
  const input = h('input', {
    class: 'input', type: 'number', id: 'gp-bytes', min: '100', max: String(lim), step: '10', inputmode: 'numeric', value: String(targetBytesOf()), 'aria-describedby': 'gp-bytes-hint',
    oninput: (e) => { const v = Number(e.target.value); G.targetBytes = v > 0 ? v : null; paint(); },
  });
  paint();
  return h('div', { class: 'field' }, h('label', { class: 'label', for: 'gp-bytes' }, '목표 바이트'),
    h('div', { class: 'row' }, input, h('span', { class: 'small muted' }, `/ ${lim}바이트`)), hint);
}

function methodSeg() {
  return h('div', { class: 'field' }, h('span', { class: 'label', id: 'gp-method' }, '초안 만드는 방식'),
    seg({
      labelledby: 'gp-method',
      options: [['shared', '후보를 만들어 학생에게 나눠 붙이기'], ['each', '학생마다 따로 만들기']],
      value: G.method,
      onChange: (v) => { G.method = v; renderPanel(); },
    }));
}

function pasteSection(count, onPaste, hint) {
  return h('section', { class: 'stack', 'aria-labelledby': 'gp-5' },
    h('h3', { class: 'section-title', id: 'gp-5' }, '표에 붙여넣기'),
    h('div', { class: 'field' }, h('label', { class: 'label', for: 'gp-mode' }, '최종본 칸에 이미 글이 있을 때'),
      h('select', { class: 'select', id: 'gp-mode', value: G.mode, onchange: (e) => { G.mode = e.target.value; G.modeTouched = true; renderPanel(); document.getElementById('gp-mode')?.focus(); } },
        Object.entries(PASTE_MODES).map(([k, v]) => h('option', { value: k }, v)))),
    h('button', { type: 'button', class: 'btn btn-primary', disabled: !count || !!G.job || G.candBusy, onclick: onPaste }, icon('send'), `표에 순서대로 붙여넣기${count ? ` (${count}명)` : ''}`),
    h('p', { class: 'hint' }, hint));
}

function methodSections(sel, generated, canMake) {
  if (G.method === 'shared') return sharedSections(sel);
  return [
    h('section', { class: 'stack', 'aria-labelledby': 'gp-3' },
      h('h3', { class: 'section-title', id: 'gp-3' }, '초안 만들기'),
      methodSeg(),
      noKey() ? h('p', { class: 'hint' }, '설정에서 API 키를 넣으면 만들 수 있습니다. ', h('a', { href: '#settings' }, '설정으로 가기')) : null,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn btn-primary', 'data-make': 'each', disabled: !canMake, onclick: makeSelected }, icon('spark'), G.job ? '만드는 중' : `${sel.length}명 초안 만들기`),
        ctx.isFakeAI() ? badge('가짜 AI', 'warn') : null),
      G.short.size ? alertBox('info', `메모와 특징이 부족해 초안을 만들지 않은 학생: ${[...G.short].map((id) => store.getStudent(store.state.records.get(id)?.studentId)?.name).filter(Boolean).join(', ')}`) : null,
      G.thin.size ? alertBox('warn', `재료가 적어 행사 참여와 특징만으로 짧게 쓴 학생: ${[...G.thin].map((id) => store.getStudent(store.state.records.get(id)?.studentId)?.name).filter(Boolean).join(', ')}. 사실과 맞는지 확인하고, 한 활동을 알면 메모에 한두 낱말 적어 다시 만들면 더 구체적으로 씁니다.`) : null),
    h('section', { class: 'stack', 'aria-labelledby': 'gp-4' },
      h('h3', { class: 'section-title', id: 'gp-4' }, `초안 확인과 수정 (${generated.length}명)`),
      generated.length ? [h('p', { class: 'hint' }, '한 명씩 읽고 고친 뒤 [붙여넣기]를 누르면 마침표와 띄어쓰기를 정리해 그 학생 최종본 칸에 붙이고, 목록에서 빠집니다. 마음에 안 들면 [다시 쓰기]로 이 글을 토대로 다시 쓰게 할 수 있습니다.'), ...generated.map(draftEditor)] : h('p', { class: 'hint' }, '초안을 만들면 여기에 학생 순서대로 나옵니다. 고쳐 쓴 글이 표에 붙습니다.')),
    pasteSection(generated.length, pasteToTable, '남은 학생을 한꺼번에 표의 명렬 순서대로 각 학생의 최종본 칸에 넣습니다. 완료한 학생은 건드리지 않습니다.'),
  ];
}

// 후보를 만들어 학생에게 나눠 붙이기: 비슷한 학생끼리 같은 후보를 쓴다
function sharedSections(sel) {
  const assigned = sel.filter((r) => G.assign.has(r.rec.id) && G.cands[G.assign.get(r.rec.id)]?.trim());
  const target = candidateTarget(sel.length);
  const remain = Math.max(0, target - G.cands.length);
  const canMake = !G.candBusy && !G.job && !noKey() && sel.length > 0 && (hasShared() || G.traits.size > 0) && remain > 0;
  return [
    h('section', { class: 'stack', 'aria-labelledby': 'gp-3' },
      h('h3', { class: 'section-title', id: 'gp-3' }, '후보 만들기'),
      methodSeg(),
      h('p', { class: 'hint' }, `위의 공통 특징과 행사별 활동만으로 후보를 만듭니다 (학생 메모와 모둠 메모는 쓰지 않음). 고른 학생 ${sel.length}명에 5개를 더해 ${target}개까지 만들고, 만든 뒤 후보마다 붙일 학생을 고르세요.`),
      noKey() ? h('p', { class: 'hint' }, '설정에서 API 키를 넣으면 만들 수 있습니다. ', h('a', { href: '#settings' }, '설정으로 가기')) : null,
      !hasShared() && !G.traits.size ? h('p', { class: 'hint' }, '공통 특징이나 행사에서 한 활동을 적거나 드러낼 모습을 골라 주세요.') : null,
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn btn-primary', 'data-make': 'shared', disabled: !canMake, onclick: () => makeShared() }, icon('spark'), G.candBusy ? '만드는 중' : (G.cands.length ? `후보 ${remain}개 더 만들기` : `후보 ${target}개 만들기`)),
        G.cands.length ? h('button', { type: 'button', class: 'btn btn-ghost', disabled: G.candBusy, onclick: () => { G.cands = []; G.assign = new Map(); renderPanel(); } }, '후보 모두 지우기') : null,
        ctx.isFakeAI() ? badge('가짜 AI', 'warn') : null),
      G.cands.length >= target ? h('p', { class: 'hint' }, `후보가 ${G.cands.length}개 있습니다.`) : null),
    h('section', { class: 'stack', 'aria-labelledby': 'gp-4' },
      h('h3', { class: 'section-title', id: 'gp-4' }, `후보 수정과 학생 배정 (후보 ${G.cands.length}개)`),
      G.cands.length ? h('div', { class: 'row' },
        h('p', { class: 'small', role: 'status' }, `배정 ${assigned.length}명 · 미배정 ${sel.length - assigned.length}명`),
        h('button', { type: 'button', class: 'btn btn-secondary btn-sm', disabled: !sel.length, onclick: () => { G.assign = autoAssign(sel.map((r) => r.rec.id), G.assign, G.cands.length); renderPanel(); } }, '배정 안 된 학생에게 후보를 차례로 하나씩')) : null,
      G.cands.length ? G.cands.map((t, i) => candCard(i, sel)) : h('p', { class: 'hint' }, '후보를 만들면 여기에 나옵니다. 고쳐 쓰고, 이름 칩을 눌러 그 후보를 붙일 학생을 고르세요.')),
    pasteSection(assigned.length, pasteShared, '표의 명렬 순서대로 배정된 학생의 최종본 칸에 후보 글을 넣습니다. 같은 후보를 여러 학생에게 붙이면 표의 점검에 비슷한 글 경고가 뜨니 학생마다 한 줄씩 고쳐 주세요. 붙인 학생은 선택에서 빠집니다 (다음 무리를 이어서 고르세요).'),
  ];
}

function candCard(i, sel) {
  const meta = h('span', { class: 'small muted grid-draft-meta' });
  const ta = h('textarea', {
    class: 'textarea grid-ta', rows: '4', value: G.cands[i], 'aria-label': `후보 ${i + 1}`,
    oninput: (e) => { autosize(e.target); G.cands[i] = e.target.value; paint(); },
  });
  const first = sel[0] ? (store.state.records.get(sel[0].rec.id) || sel[0].rec) : null;
  function paint() {
    const text = ta.value;
    const chk = first ? checkOfText(first, text) : null;
    const n = [...G.assign.values()].filter((x) => x === i).length;
    clear(meta, `${byteLength(text)}바이트 · 붙일 학생 ${n}명`, chk && chk.count ? ` · 문제 ${chk.count}건: ${chk.issues.slice(0, 2).map((x) => x.message).join(', ')}` : '');
    meta.classList.toggle('text-danger', !!(chk && chk.count));
  }
  setTimeout(() => { autosize(ta); paint(); }, 0);
  const chips = sel.map((r) => {
    const id = r.rec.id;
    const cur = G.assign.get(id);
    const on = cur === i;
    return chip(`${r.student.name}${cur !== undefined && !on ? ` (후보${cur + 1})` : ''}`, on, (flag) => {
      if (flag) G.assign.set(id, i); else G.assign.delete(id);
      renderPanel();
    });
  });
  return h('div', { class: 'stack gap-1 grid-draft' },
    h('div', { class: 'row-between' }, h('strong', {}, `후보 ${i + 1}`),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { ta.value = tidyText(ta.value); G.cands[i] = ta.value; autosize(ta); paint(); } }, '정리'),
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { G.cands.splice(i, 1); G.assign = removeCandidate(G.assign, i); renderPanel(); } }, '삭제'))),
    ta, meta,
    h('div', { class: 'field' }, h('span', { class: 'label' }, '이 후보를 붙일 학생'),
      h('div', { class: 'row chips', role: 'group', 'aria-label': `후보 ${i + 1}을 붙일 학생` }, chips)),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: () => { for (const r of sel) if (!G.assign.has(r.rec.id)) G.assign.set(r.rec.id, i); renderPanel(); } }, '배정 안 된 학생 모두'),
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { for (const [id, x] of [...G.assign]) if (x === i) G.assign.delete(id); renderPanel(); } }, '이 후보 배정 풀기')));
}

// 후보 만들기: (고른 학생 수 + 5)개를 3개씩 여러 번 불러 채운다. 멈추기·이어서 하기가 된다
// round: 모자란 만큼 다시 부른 횟수. AI가 부탁한 개수보다 적게 줄 때가 있어 목표 개수까지 채운다 (최대 3번 더)
function makeShared(round = 0, perCall = 3) {
  const sel = selectedRows();
  if (!sel.length) { toast('표에서 학생을 먼저 고르세요'); return; }
  if (!hasShared() && !G.traits.size) { toast('공통 특징, 행사에서 한 활동, 참고 파일 가운데 하나를 넣거나 드러낼 모습을 골라 주세요'); return; }
  const need = candidateTarget(sel.length) - G.cands.length;
  if (need <= 0) { toast('후보가 이미 충분합니다'); return; }
  flushEdits();
  const startCount = G.cands.length;
  const first = sel[0];
  const rec = store.state.records.get(first.rec.id) || first.rec;
  const settings = store.state.settings;
  const roster = rosterAll();
  const common = G.common; const traits = [...G.traits]; const targetBytes = targetBytesOf(); const stdText = G.stds.size ? standardsText(G.stds) : ''; const request = G.request; const events = pickedEvents(first); const refs = refsForPrompt();
  const calls = Math.ceil(need / perCall); // 한 번에 실제로 받은 개수에 맞춰 부르는 횟수를 정한다
  const job = { label: '후보 만들기', total: calls, done: 0, failed: [], short: 0, stopReason: '', batch: null, summary: () => `후보 ${G.cands.length}개` };
  const target = candidateTarget(sel.length);
  job.batch = createBatch({
    targets: Array.from({ length: calls }, (_, i) => String(i)),
    ...batchOptions(settings),
    onProgress: (st) => { job.done = st.done + st.skipped + st.failed.length; job.failed = st.failed; job.stopReason = st.stopReason ? (st.stopMessage || '오류로 멈췄습니다') : ''; renderJob(); },
    run: async () => {
      const left = target - G.cands.length;
      if (left <= 0) return 'skipped';
      const res = await generateDrafts({
        record: { ...rec, memo: common, traits, targetBytes, achievement: stdText || first.cls.achievement || '', achievementReached: !!stdText, events, request, refs }, // 후보는 여러 학생이 같이 쓰니 학생별 성취기준은 넣지 않는다
        studentName: '', roster, settings, apiKey: store.getApiKey(), count: Math.min(3, left), fake: ctx.isFakeAI(), style: styleFor(rec),
      });
      const have = new Set(G.cands.map((c) => c.trim()));
      const drafts = (res?.drafts || []).filter((d) => d && d.trim()).map((d) => d.trim()).filter((d) => !have.has(d)); // 같은 글은 한 번만
      if (res?.insufficient || !drafts.length) { job.short += 1; return 'skipped'; }
      G.cands = [...G.cands, ...drafts].slice(0, target);
      if (G.panel) renderPanel();
    },
  });
  G.job = job; G.candBusy = true;
  G.step = 3;
  renderBar(); renderJob(); renderPanel();
  Promise.resolve(job.batch.start()).catch((e) => { if (!(e instanceof AiError)) console.warn('후보 만들기 중 예상 못 한 오류:', e?.name || 'Error'); }).finally(() => {
    if (G.job === job && !job.batch.state.running && job.batch.state.next >= job.total) {
      // 모자라면 이어서 채운다: 실패나 멈춤이 없고 이번에 하나라도 늘었을 때만 (재료가 부족해 계속 0개면 멈춤)
      const gained = G.cands.length - startCount;
      if (G.cands.length < target && round < 3 && !job.failed.length && !job.stopReason && gained > 0) {
        G.job = null; G.candBusy = false;
        makeShared(round + 1, Math.max(1, Math.min(3, gained / job.total)));
        return;
      }
      finishJob();
      if (G.cands.length < target) toast(`후보를 ${G.cands.length}개까지 만들었습니다 (목표 ${target}개). [후보 ${target - G.cands.length}개 더 만들기]로 더 만들 수 있습니다.`);
    } else renderJob();
  });
}

function pasteShared() {
  flushEdits();
  const sel = selectedRows();
  const drafts = assignedDrafts(G.cands, G.assign);
  const target = sel.filter((r) => drafts[r.rec.id]);
  applyPaste(target, drafts, afterPaste);
}

function draftEditor(r) {
  const id = r.rec.id;
  const rec = store.state.records.get(id) || r.rec;
  const meta = h('span', { class: 'small muted grid-draft-meta' });
  const ta = h('textarea', {
    class: 'textarea grid-ta', rows: '3', value: liveRec(rec).draft || '', 'aria-label': `${r.student.name} 초안`,
    oninput: (e) => { autosize(e.target); queue(id, { draft: e.target.value }); paint(); },
  });
  function paint() {
    const text = ta.value;
    const chk = checkOfText(rec, text);
    const miss = missingEventLabels(text, pickedEventList(r));
    clear(meta, `${byteLength(text)}바이트`, chk.count ? ` · 문제 ${chk.count}건: ${chk.issues.slice(0, 2).map((i) => i.message).join(', ')}` : '', miss.length ? ` · 행사 표기 빠짐: ${miss.join(', ')}` : '');
    meta.classList.toggle('text-danger', chk.count > 0 || miss.length > 0);
  }
  setTimeout(() => { autosize(ta); paint(); }, 0);
  const busy = G.rwBusy.has(id);
  const reqIn = h('input', { class: 'input input-sm', type: 'text', id: `gp-rw-req-${id}`, 'aria-label': `${r.student.name} 다시 쓰기 요청`, placeholder: '요청 (예: 탐구 과정을 앞으로)', disabled: busy,
    onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); rewriteOne(r, ta.value, reqIn.value); } } });
  const redo = h('div', { class: 'stack gap-1 grid-rw-one' },
    h('div', { class: 'row', role: 'group', 'aria-label': `${r.student.name} 다시 쓰기 빠른 요청` },
      REWRITE_CHIPS.map(([t, req]) => h('button', { type: 'button', class: 'chip chip-sm', disabled: busy || !!G.job || noKey(), onclick: () => rewriteOne(r, ta.value, req) }, t))),
    h('div', { class: 'row' }, reqIn,
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', id: `gp-rw-one-${id}`, disabled: busy || !!G.job || noKey(), onclick: () => rewriteOne(r, ta.value, reqIn.value) }, icon('spark'), busy ? '다시 쓰는 중' : '다시 쓰기'),
      G.prevDraft.has(id) ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', disabled: busy, onclick: () => {
        const prev = G.prevDraft.get(id);
        G.prevDraft.set(id, ta.value);
        queue(id, { draft: prev }); flushEdits(); renderPanel(); toast('이전 글로 되돌렸습니다. 다시 누르면 방금 글로 돌아갑니다.');
      } }, '이전 글') : null));
  return h('div', { class: 'stack gap-1 grid-draft' },
    h('div', { class: 'row-between' }, h('span', {}, h('strong', {}, `${Number(String(r.student.studentId).slice(3))}번 ${r.student.name}`), G.rewrite.has(id) ? h('span', { class: 'small muted' }, ' · 지금 글로 다시 씀 (붙이면 최종본을 바꿈)') : String(liveRec(rec).final || '').trim() ? h('span', { class: 'small muted' }, ` · 최종본 있음: 붙이면 ${MODE_SHORT[G.mode]}`) : null),
      h('button', {
        type: 'button', class: 'btn btn-secondary btn-sm', 'aria-label': `${r.student.name} 초안을 표에 붙여넣기`, disabled: !!G.job,
        // 한 명씩 확인하며 붙이기: 정리(마침표·띄어쓰기·맞춤법)한 뒤 이 학생 최종본 칸에만 붙이고 선택을 푼다
        onclick: () => {
          const text = tidyText(ta.value);
          if (!text.trim()) { toast('붙일 글이 없습니다'); ta.focus(); return; }
          ta.value = text; queue(id, { draft: text }); flushEdits();
          applyPaste([r], { [id]: text }, afterPaste);
        },
      }, icon('send'), '붙여넣기')),
    ta, meta, redo);
}

// ---------- 지금 글을 토대로 다시 쓰기 ----------
const REWRITE_CHIPS = [
  ['다르게', '같은 사실로 표현과 문장 짜임을 새로 바꿔 다시 씀'],
  ['더 짧게', '더 짧게'],
  ['더 자세히', '지금 글과 메모에 있는 사실 안에서 과정과 행동을 더 자세히'],
  ['문장 나누기', '긴 문장을 나눠 읽기 쉽게'],
  ['평가어 줄이기', '평가어와 꾸밈말을 줄이고 행동 중심으로'],
];
const REWRITE_DEFAULT = REWRITE_CHIPS[0][1];
// 다시 쓸 글: 이번에 만든 초안이 있으면 그것, 아니면 최종본(없으면 초안)
function rewriteSource(r) {
  const l = liveRec(r.rec);
  if (G.generated.has(r.rec.id) && String(l.draft || '').trim()) return { text: l.draft, fromFinal: G.rewrite.has(r.rec.id) };
  if (String(l.final || '').trim()) return { text: l.final, fromFinal: true };
  return { text: l.draft || '', fromFinal: false };
}
function rewriteRecord(rec, row) { return { ...rec, memo: memoFor(rec, row, G.common, G.withOwn), targetBytes: targetBytesOf() }; }
const rewriteRich = () => store.state.settings.writeMode === 'rich';
function takeRewrite(rid, text, fromFinal) {
  const cur = store.state.records.get(rid);
  G.prevDraft.set(rid, (G.generated.has(rid) ? cur?.draft : '') || '');
  store.updateRecord(rid, { draft: text });
  G.generated.add(rid);
  if (fromFinal) G.rewrite.add(rid);
}
// 한 명: 초안 칸의 지금 글을 토대로
async function rewriteOne(r, text, request) {
  const id = r.rec.id;
  if (!String(text || '').trim()) { toast('다시 쓸 글이 없습니다'); return; }
  if (G.rwBusy.has(id) || G.job) return;
  queue(id, { draft: text }); flushEdits();
  G.rwBusy.add(id); renderPanel();
  announce(`${r.student.name} 글을 다시 쓰고 있습니다`);
  try {
    const rec = store.state.records.get(id) || r.rec;
    const st = store.getStudent(rec.studentId);
    const out = await refineDraft({ record: rewriteRecord(rec, r), text, request: String(request || '').trim() || REWRITE_DEFAULT, studentName: st?.name || '', roster: rosterAll(), settings: store.state.settings, apiKey: store.getApiKey(), style: styleFor(rec), fake: ctx.isFakeAI(), rich: rewriteRich() });
    G.prevDraft.set(id, text);
    store.updateRecord(id, { draft: out.text.trim() });
    toast(`${r.student.name} 글을 다시 썼습니다. [이전 글]로 되돌릴 수 있습니다.`);
  } catch (e) {
    if (!(e instanceof AiError)) console.warn('다시 쓰기 중 예상 못 한 오류:', e?.name || 'Error');
    toast(e?.userMessage || '다시 쓰지 못했습니다. 잠시 뒤 다시 시도해 주세요.', { danger: true });
  } finally {
    G.rwBusy.delete(id);
    if (G.panel) renderPanel();
    document.getElementById(`gp-rw-one-${id}`)?.focus();
  }
}
// 고른 학생 모두: 표의 지금 글(최종본)을 토대로 다시 쓴다. 결과는 초안 칸에 두고 확인한 뒤 붙인다
function rewriteSelected() {
  const sel = selectedRows().filter((r) => statusOf(r.rec) !== 'done' && rewriteSource(r).text.trim());
  if (!sel.length) { toast('다시 쓸 글이 있는 학생이 없습니다'); return; }
  const request = G.rwReq.trim() || REWRITE_DEFAULT;
  const rich = rewriteRich();
  const src = new Map(sel.map((r) => [r.rec.id, rewriteSource(r)]));
  startJob({
    ids: sel.map((r) => r.rec.id), label: '지금 글로 다시 쓰기',
    makeRecord: (rec, row) => rewriteRecord(rec, row),
    rewrite: (rec) => ({ text: src.get(rec.id)?.text || '', request, rich }),
    onText: (rid, text) => { takeRewrite(rid, text, !!src.get(rid)?.fromFinal); if (G.panel) renderPanel(); },
  });
}
function rewriteSection(sel) {
  const withText = sel.filter((r) => statusOf(r.rec) !== 'done' && rewriteSource(r).text.trim());
  const reqIn = h('input', { class: 'input', type: 'text', id: 'gp-rw-req', value: G.rwReq, placeholder: `비우면: ${REWRITE_DEFAULT}`, oninput: (e) => { G.rwReq = e.target.value; } });
  const shownHere = sel.filter((r) => G.rewrite.has(r.rec.id));
  return h('section', { class: 'stack', 'aria-labelledby': 'gp-rw' },
    h('h3', { class: 'section-title', id: 'gp-rw' }, `지금 글로 다시 쓰기${withText.length ? ` (${withText.length}명)` : ''}`),
    h('p', { class: 'hint' }, `이미 써 둔 최종본이 마음에 들지 않을 때, 그 글을 토대로 AI가 다시 씁니다. ${rewriteRich() ? `풍성하게 쓰기: 글과 메모가 짧아도 목표 ${targetBytesOf()}바이트에 가깝게, 그 과목·활동의 흔한 학습 장면으로 풀어 씁니다.` : '글에 있는 사실과 메모만 쓰고 새 사실은 더하지 않습니다.'} 행사 표기는 그대로 둡니다. 다시 쓴 글은 초안으로 나오고, 확인한 뒤 [붙여넣기]하면 최종본을 바꿉니다.`),
    writeModeField({ id: 'gp-rw-writemode', value: store.state.settings.writeMode, onChange: (v) => { store.updateSettings({ writeMode: v }); renderPanel(); document.querySelector(`[aria-labelledby=gp-rw-writemode] [data-value=${v}]`)?.focus(); } }),
    rewriteRich() ? targetBytesField() : null,
    h('div', { class: 'row', role: 'group', 'aria-label': '다시 쓰기 빠른 요청' },
      REWRITE_CHIPS.map(([t, req]) => chip(t, G.rwReq === req, (on) => { G.rwReq = on ? req : ''; renderPanel(); }))),
    field('요청 (선택)', reqIn),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn btn-secondary', id: 'gp-rw-run', disabled: !withText.length || !!G.job || noKey(), onclick: rewriteSelected }, icon('spark'), withText.length ? `${withText.length}명 지금 글로 다시 쓰기` : '다시 쓸 글이 있는 학생이 없음')),
    shownHere.length ? [h('p', { class: 'hint' }, '다시 쓴 글: 한 명씩 고친 뒤 [붙여넣기]를 누르면 그 학생 최종본을 바꿉니다.'), ...shownHere.map(draftEditor),
      h('button', { type: 'button', class: 'btn btn-primary', disabled: !!G.job, onclick: () => { flushEdits(); const drafts = {}; for (const r of shownHere) drafts[r.rec.id] = (store.state.records.get(r.rec.id) || r.rec).draft; applyPaste(shownHere, drafts, afterPaste); } }, icon('send'), `다시 쓴 글 ${shownHere.length}명 표에 붙여넣기`)] : null);
}

function makeSelected() {
  const sel = selectedRows().filter((r) => statusOf(r.rec) !== 'done');
  if (!sel.length) { toast('고른 학생이 없습니다'); return; }
  const common = G.common; const withOwn = G.withOwn; const traits = [...G.traits]; const targetBytes = targetBytesOf(); const stdText = G.stds.size ? standardsText(G.stds) : ''; const request = G.request;
  G.generated = new Set([...G.generated].filter((id) => !sel.some((r) => r.rec.id === id)));
  for (const r of sel) G.rewrite.delete(r.rec.id);
  G.step = 3; // 만들어지는 대로 확인 단계에서 보여 준다
  // 같은 재료를 받은 학생끼리 글이 겹치지 않게 고른 순서대로 관점을 돌려 준다 (강조점만, 사실은 그대로)
  const angleOf = new Map(sel.map((r, i) => [r.rec.id, angleFor(i)]));
  startJob({
    ids: sel.map((r) => r.rec.id), label: '초안 만들기',
    makeRecord: (rec, row) => ({ ...rec, memo: memoFor(rec, row, common, withOwn), traits, targetBytes, achievement: stdText || rec.achievement || row?.cls?.achievement || '', achievementReached: !!(stdText || rec.achievement), events: pickedEvents(row), request, angle: sel.length > 1 ? angleOf.get(rec.id) : '', ...refsOfStudent(rec.studentId) }),
    onText: (rid, text) => {
      store.updateRecord(rid, { draft: text, candidates: [newCandidate(text)] });
      G.generated.add(rid);
      if (G.panel) renderPanel();
    },
  });
}

function pasteToTable() {
  flushEdits();
  const sel = selectedRows().filter((r) => G.generated.has(r.rec.id));
  const drafts = {};
  for (const r of sel) drafts[r.rec.id] = (store.state.records.get(r.rec.id) || r.rec).draft;
  applyPaste(sel, drafts, afterPaste);
}

// 표에 붙인 학생은 선택에서 빼서 다음 학생을 고를 수 있게 한다 (모두 빠지면 패널이 닫힘)
function afterPaste(patched) {
  for (const id of patched) { G.selected.delete(id); G.generated.delete(id); G.assign.delete(id); G.rewrite.delete(id); G.prevDraft.delete(id); }
  if (!G.generated.size) G.step = null; // 다 붙였으면 다음 무리는 재료부터
  onSelection();
  if (patched.length) toast(`붙인 ${patched.length}명은 선택을 풀었습니다. 다음 학생을 고르세요.`);
}

/** 표의 명렬 순서대로 최종본 칸에 붙인다. after(붙은 기록 id 목록) 는 붙인 뒤 화면 정리용 */
function applyPaste(sel, drafts, after) {
  // 지금 글로 다시 쓴 학생은 최종본을 바꾸고(덮어씀), 나머지는 고른 방식대로
  const rowsOf = (list) => list.map((r) => { const l = store.state.records.get(r.rec.id) || r.rec; return { id: l.id, final: l.final, status: l.status }; });
  const a = planPaste(rowsOf(sel.filter((r) => !G.rewrite.has(r.rec.id))), drafts, { mode: G.mode });
  const b = planPaste(rowsOf(sel.filter((r) => G.rewrite.has(r.rec.id))), drafts, { mode: 'overwrite' });
  const order = new Map(sel.map((r, i) => [r.rec.id, i]));
  const plan = { patches: [...a.patches, ...b.patches].sort((x, y) => order.get(x.id) - order.get(y.id)), summary: Object.fromEntries(Object.keys(a.summary).map((k) => [k, a.summary[k] + b.summary[k]])) };
  if (!plan.patches.length) { toast(plan.summary.keptExisting ? '최종본이 이미 있어 붙이지 않았습니다. 위에서 이어쓰기나 덮어쓰기를 고르세요.' : '붙일 글이 없습니다'); return; }
  const before = new Map(plan.patches.map((p) => [p.id, (store.state.records.get(p.id) || {}).final || '']));
  for (const p of plan.patches) { store.updateRecord(p.id, { final: p.final }); refreshRow(p.id, { setText: true }); }
  const s = plan.summary;
  const parts = [s.pasted && `새로 ${s.pasted}`, s.appended && `이어씀 ${s.appended}`, s.overwritten && `덮어씀 ${s.overwritten}`, s.keptExisting && `그대로 ${s.keptExisting}`, s.done && `완료 건너뜀 ${s.done}`].filter(Boolean);
  toast(`표에 붙였습니다: ${parts.join(', ')}`, { action: '되돌리기', onAction: () => { for (const [id, f] of before) { store.updateRecord(id, { final: f }); refreshRow(id, { setText: true }); } toast('붙이기를 되돌렸습니다'); } });
  announce(`${plan.patches.length}명의 최종본에 붙였습니다`);
  resizeAll();
  if (after) after(plan.patches.map((p) => p.id));
}

// ---------- 전체 ----------
function pickDefaults(params) {
  const areas = allAreas();
  const pa = params?.get('area');
  if (pa && areas.includes(pa)) G.area = pa;
  if (!areas.includes(G.area)) G.area = areas[0] || null;
  if (!G.inited) { G.inited = true; G.hidden = defaultHidden(); G.method = G.area === 'subject' ? 'shared' : 'each'; G.onlySelected = G.area === 'subject'; }
  const pc = params?.get('class');
  if (pc && store.getClass(pc)) {
    // 주소로 반을 지정하면 그 반만 보이게 한다 (같은 영역의 다른 반은 켜서 볼 수 있음)
    G.hidden = new Set(classesForArea().filter((c) => c.id !== pc).map((c) => c.id));
  }
  for (const id of [...G.hidden]) if (!store.getClass(id)) G.hidden.delete(id);
  seedWritten();
}

function renderAll() {
  if (!root) return;
  els = {};
  cellRefs.clear();
  const classes = store.listClasses();
  if (!classes.length) {
    clear(root, h('h1', { class: 'view-title', tabindex: '-1' }, '작성'),
      emptyState('users', '먼저 명단 화면에서 반을 만들고 학생을 등록해 주세요.', h('a', { class: 'btn btn-primary', href: '#roster' }, '명단으로 가기')));
    return;
  }
  const areas = allAreas();
  els.save = h('span', { class: 'small muted save-state' });
  els.bar = h('div', { class: 'stack gap-1' });
  els.job = h('div', { class: 'stack gap-1 grid-jobbox', hidden: true });
  els.board = h('section', { class: 'card stack grid-board', hidden: true });
  els.tableHost = h('div', { class: 'write-table-host' });
  els.panel = h('aside', { class: 'panel write-panel', 'aria-label': '일괄 작성 패널', hidden: !G.panel });
  els.layout = h('div', { class: ['write-layout', G.panel && 'has-panel'] }, els.tableHost, els.panel);
  const classChips = classesForArea().map((c) => chip(`${c.name}${c.subject ? ` (${c.subject})` : ''}`, !G.hidden.has(c.id), (on) => {
    if (on) G.hidden.delete(c.id); else G.hidden.add(c.id);
    for (const id of [...G.selected]) { /* 숨긴 반의 선택은 그대로 둔다 */ void id; }
    renderTable(); renderBoard(); renderBar(); if (G.panel) renderPanel();
  }));
  const onlyChip = chip('체크한 학생만', G.onlySelected, (on) => { G.onlySelected = on; renderTable(); renderBar(); if (G.panel) renderPanel(); });
  clear(root,
    h('div', { class: 'view-head row-between' }, h('h1', { class: 'view-title', tabindex: '-1' }, '작성'), els.save),
    noKey() ? alertBox('info', h('p', {}, 'AI 초안을 만들려면 설정에서 Gemini API 키를 넣어 주세요. 표에서 직접 쓰기와 점검은 키 없이도 됩니다. ', h('a', { href: '#settings' }, '설정으로 가기'))) : null,
    h('div', { class: 'write-toolbar' },
      h('div', { class: 'tabs', role: 'tablist', 'aria-label': '영역' }, areas.map((a) => h('button', {
        type: 'button', class: 'tab', role: 'tab', 'aria-selected': a === G.area, tabindex: a === G.area ? '0' : '-1',
        onclick: () => { flushEdits(); G.area = a; G.seeded = null; G.step = null; G.tab = 'new'; G.mode = 'overwrite'; G.modeTouched = false; G.selected.clear(); G.listed.clear(); G.generated.clear(); G.cands = []; G.assign = new Map(); G.hidden = defaultHidden(); G.method = a === 'subject' ? 'shared' : 'each'; G.stds.clear(); G.onlySelected = a === 'subject'; G.boardQuery = ''; ctx.setParams('write', { area: a }); seedWritten(); renderAll(); },
      }, AREA_LABELS[a]))),
      h('button', { type: 'button', class: 'btn btn-secondary', onclick: sendToChecker }, icon('send'), '점검기로 보내기'),
      h('div', { class: 'field' }, h('span', { class: 'label', id: 'grid-class-label' }, G.area === 'subject' ? '명단을 불러올 반 (체크)' : '보이는 반'),
        h('div', { class: 'row chips', role: 'group', 'aria-labelledby': 'grid-class-label' }, classChips, onlyChip))),
    els.bar, els.job, els.board,
    els.layout);
  renderTable(); renderBoard(); renderBar(); renderJob(); renderPanel(); setSave();
}

const typing = () => !!root && root.contains(document.activeElement) && document.activeElement.matches('textarea,input:not([type="checkbox"])');

export const gridView = {
  mount(el, params, c) {
    ctx = c;
    root = h('div', { class: 'view view-write view-grid stack' });
    el.appendChild(root);
    pickDefaults(params);
    renderAll();
    root.addEventListener('focusout', () => { setTimeout(() => { if (staleAll && root && !typing()) { flushEdits(); staleAll = false; pickDefaults(null); renderAll(); } }, 0); });
    window.addEventListener('resize', resizeAll);
  },
  update(kind, detail) {
    if (!root) return;
    if (kind === 'save') { setSave(); return; }
    if (kind === 'key') { renderAll(); return; }
    if (kind === 'records') {
      for (const id of detail?.ids || []) if (cellRefs.has(id)) refreshRow(id, { setText: !edits.has(id) });
      renderBar();
      return;
    }
    if (kind === 'classes' && quietClass) return;
    if (kind === 'settings' && quietNotes) return;
    if (['classes', 'students', 'settings', 'all', 'styles'].includes(kind)) {
      if (typing() || edits.size) { staleAll = true; return; }
      pickDefaults(null); renderAll();
    }
  },
  flush() { flushEdits(); },
  unmount() { flushEdits(); window.removeEventListener('resize', resizeAll); root = null; els = {}; cellRefs.clear(); staleAll = false; },
};
