// 생기부 탭: 데이터 받기 -> 나이스 화면 감지 -> 입력 -> 선생님 확인 -> 저장
// 나중에 출결 확장에 합칠 때는 mount(root) 를 출결 사이드 패널의 '생기부' 탭에서 부른다.
import { parseExcelSheets, MAX_ROWS } from '../shared/sgb-excel.js';
import { neisBytes, parseBatch, fromDriveData, applyNeisDone, itemsFor, ensureSources, activeItems, addSource, limitFor, condLabel, groupSummary, onScreen, classesOf } from '../shared/sgb-model.js';
import { hasClientId, redirectUrl, getToken, peekToken, forgetToken, download, downloadById, fileStamp, upload, getMeta, metaStamp } from './sgb-drive.js';

// shortcut: localhost 주소는 가상 나이스 시험용. 학교 배포 전 manifest 와 여기서 뺀다.
const EXT_VER = (() => { try { return chrome.runtime.getManifest().version; } catch (e) { return ''; } })();
// 새 버전 안내: 작성 도우미와 같은 폴더의 최신 버전 정보 (출결 확장과 같은 방식)
const APP_BASE = 'https://176-oss.github.io/class/textgenerator-v2/';
const VERSION_URL = `${APP_BASE}sgb-extension-version.json`;
const NEIS_URLS = ['https://*.neis.go.kr/*', 'http://localhost/*', 'http://127.0.0.1/*'];
const K = { data: 'sgb.data', done: 'sgb.done', drive: 'sgb.drive' };

const S = {
  data: null,        // { schoolYear, semester, source, receivedAt, items }
  done: {},          // { [id]: { hash, doneAt } } 나이스 저장 완료 (이 PC). 드라이브에 연결되면 records[].neis 로 올린다
  drive: { connected: false },  // { connected, lastSyncAt, stamp: 마지막으로 받은 드라이브 파일의 version|modifiedTime }
  driveExpired: false, // 구글 연결이 만료되어 자동으로 받지 못함
  tabId: null,
  det: null,         // page detect 결과
  phase: 'idle',     // idle | filling | review | confirm | saving
  run: null,         // { cond, rowKeys, targets }
  results: {},       // { [id]: { status, neisText } }
  progress: null,
  notice: null,      // { kind: 'info'|'block', title, body }
  logs: [],
  survey: '',
  values: '',
};

let root;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const timeStr = (t) => (t ? new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

function toast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { el.hidden = true; }, 3000);
}
function addLog(msg, level) {
  S.logs.push({ at: Date.now(), msg: String(msg), level: level || 'info' });
  if (S.logs.length > 300) S.logs.shift();
}

// ---------- 저장소 ----------
async function loadState() {
  const o = await chrome.storage.local.get([K.data, K.done, K.drive]);
  S.data = o[K.data] ? ensureSources(o[K.data]) : null;
  S.done = o[K.done] || {};
  S.drive = o[K.drive] || { connected: false };
}
const saveKey = (k, v) => chrome.storage.local.set({ [k]: v });

// ---------- 나이스 탭 ----------
async function findTab() {
  let tabs = [];
  try { tabs = await chrome.tabs.query({ url: NEIS_URLS }); } catch (e) { tabs = []; }
  if (!tabs.length) return null;
  let cur = null;
  try { [cur] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); } catch (e) { /* 없음 */ }
  return (cur && tabs.find((t) => t.id === cur.id)) || tabs.find((t) => t.active) || tabs[0];
}
class CmdError extends Error { constructor(e) { super(e.message); this.code = e.code; this.data = e.data || null; } }
async function cmd(name, args) {
  if (S.tabId == null) throw new CmdError({ code: 'no_tab', message: '나이스 탭을 찾지 못했습니다.' });
  let res;
  try {
    res = await chrome.tabs.sendMessage(S.tabId, { sgb: 'neis-cmd', cmd: name, args: args || {} }, { frameId: 0 });
  } catch (e) {
    throw new CmdError({ code: 'no_bridge', message: '나이스 페이지와 연결하지 못했습니다. 나이스 페이지를 새로고침(F5)한 뒤 다시 시도하세요.' });
  }
  if (!res) throw new CmdError({ code: 'no_bridge', message: '나이스 페이지가 응답하지 않았습니다.' });
  if (!res.ok) throw new CmdError(res.error || { code: 'error', message: '알 수 없는 오류' });
  return res.result;
}

let detecting = false;
async function detect() {
  if (detecting || S.phase !== 'idle') return;
  detecting = true;
  const before = JSON.stringify([S.tabId, S.det]);
  const view = (d) => JSON.stringify(d && d.cond ? [d.cond, d.rowKeys, d.rowCount] : null);
  const beforeView = view(S.det);
  try {
    const tab = await findTab();
    S.tabId = tab ? tab.id : null;
    S.det = tab ? await cmd('detect').catch(() => null) : null;
    if (S.det && S.det.cond && view(S.det) !== beforeView) autoPull(true); // 강의실·조건을 바꿔 조회함
  } finally {
    detecting = false;
    if (JSON.stringify([S.tabId, S.det]) !== before) render(); // 2초마다 다시 그리면 선택·스크롤이 풀리므로 바뀐 때만
  }
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || sender.id !== chrome.runtime.id || msg.sgb !== 'neis-event' || !msg.event) return;
  const ev = msg.event;
  if (ev.type === 'log') addLog(ev.msg, ev.level);
  if (ev.type === 'progress') S.progress = ev;
  render();
});

// 이 화면(조회 조건 + 지금 표에 있는 학생)의 글. 교과세특은 강의실을 바꿔 조회하면 그 반 학생만 나온다.
// 반환 { list, hidden: 조건은 맞지만 지금 표에 없는 학생 글 수 }
function screenItems(items, cond, rowKeys) {
  return onScreen(itemsFor(items, cond), rowKeys);
}
const curScreen = () => (S.run ? screenItems(activeItems(S.data), S.run.cond, S.run.rowKeys) : screenItems(activeItems(S.data), S.det.cond, S.det.rowKeys));

// ---------- 학생별 상태 ----------
function itemState(it) {
  const d = S.done[it.id];
  if ((d && d.hash === it.hash) || it.neisHash === it.hash) return { key: 'saved', label: '저장됨', cls: 'badge-neis-done' };
  if (it.dup) return { key: 'manual', label: '직접 확인', why: '같은 학생 글이 2개 이상입니다.', cls: 'badge-missing' };
  const limit = limitFor(S.data, it.area);
  if (it.bytes > limit) return { key: 'manual', label: '직접 확인', why: `한도(${limit}바이트)를 넘습니다.`, cls: 'badge-missing' };
  const r = S.results[it.id];
  if (!r) return { key: 'wait', label: '대기', cls: '' };
  if (r.status === 'existing') return { key: 'choose', label: '선택 필요', why: '나이스에 이미 글이 있어 넣지 않았습니다. 덮어쓸지 뒤에 이어쓸지 고르세요.', cls: 'badge-missing' };
  if (r.status === 'contained') return { key: 'contained', label: '이미 포함됨', why: '나이스 글에 새 글이 이미 들어 있습니다.', cls: 'badge-info' };
  const why = {
    name_mismatch: '나이스 이름과 다릅니다.',
    not_found: '나이스 표에 없는 번호입니다.',
    mismatch: '넣은 뒤 나이스 값이 보낸 글과 다릅니다.',
    locked: '나이스에서 입력할 수 없는 행입니다 (학생부 반영 또는 마감).',
    too_long: `바이트 한도(${r.capacity})를 넘습니다. 교과세특은 다른 학기 입력분 때문에 한도가 줄었을 수 있습니다.`,
  }[r.status];
  if (why) return { key: 'manual', label: '직접 확인', why, cls: 'badge-missing' };
  if (r.status === 'already') return { key: 'already', label: '나이스에 같은 글', cls: 'badge-info' };
  return { key: 'entered', label: r.mode === 'append' ? '이어씀' : r.mode === 'overwrite' ? '덮어씀' : '입력됨', cls: 'badge-neis-wait' };
}

// 지금 화면에서 입력을 시작할 수 있는지. 안 되면 이유 문장
function blockReason(list, hidden) {
  const det = S.det;
  if (det && det.ver !== EXT_VER) return '나이스 페이지에 옛 버전 확장 코드가 남아 있습니다. 나이스 탭을 새로고침(F5)하세요.';
  if (!det || det.state === 'none') return '나이스 생기부 입력 화면이 열려 있지 않습니다.';
  if (det.state === 'hidden') return `'${det.hiddenLabel}' 화면이 열려 있지만 지금 보이지 않습니다. 입력하려는 탭(학생부 자료 기록)을 화면에 띄우세요.`;
  if (!det.cond) return '나이스 조회 조건을 읽지 못했습니다. 나이스에서 [조회]를 눌러 학생 표가 나온 뒤 다시 확인하세요.';
  if (!det.writeAllowed) return '실제 나이스 생기부 입력 방식을 아직 시험하지 않아 입력할 수 없습니다. 지금은 화면 감지와 값 읽기만 합니다.';
  if (det.closed) return det.closed;
  if (!S.data) return '먼저 생기부 글을 불러오세요.';
  if (!activeItems(S.data).length) return '적용할 파일이 하나도 선택되어 있지 않습니다. "생기부 글"에서 적용할 파일을 체크하세요.';
  const c = det.cond;
  if (S.data.schoolYear && c.schoolYear && S.data.schoolYear !== c.schoolYear) return `나이스 화면은 ${c.schoolYear}학년도, 불러온 글은 ${S.data.schoolYear}학년도입니다.`;
  if (S.data.semester && c.semester && S.data.semester !== c.semester) return `나이스 화면은 ${c.semester}학기, 불러온 글은 ${S.data.semester}학기입니다.`;
  if (!list.length && hidden) return `지금 나이스 표(${classesOf(det.rowKeys) || '이 강의실'})에는 불러온 글의 학생이 없습니다. 나이스에서 다른 강의실(반)을 골라 [조회]하세요.`;
  if (!list.length) return `불러온 글 중 이 화면 조건(${condLabel(c)})에 맞는 글이 없습니다. 나이스에서 조회 조건을 바꾸세요.`;
  if (det.dirtyRows) return `나이스 표에 저장하지 않은 변경이 ${det.dirtyRows}행 있습니다. 나이스 [조회]로 되돌린 뒤 시작하세요.`;
  if (det.dialog) return `나이스 창이 떠 있습니다: ${det.dialog}`;
  if (!list.some((it) => itemState(it).key === 'wait')) return '이 조건에서 입력할 글이 없습니다 (모두 저장됨 또는 직접 확인).';
  return null;
}

// ---------- 동작 ----------
async function startFill() {
  const rowKeys = S.det.rowKeys;
  let { list, hidden } = screenItems(activeItems(S.data), S.det.cond, rowKeys);
  const reason = blockReason(list, hidden);
  if (reason) { toast(reason); return; }
  // 드라이브 글이면 입력 직전에 다시 받는다. 그 사이 웹앱에서 바뀐 글은 입력하지 않고 새 글을 보여 준 뒤 멈춘다 (계약 19절)
  const driveSrc = S.data.sources.find((x) => x.kind === 'drive' && x.on);
  if (driveSrc) {
    let fresh;
    try { fresh = await fromDriveData((await download(await getToken(false))).data); } catch (e) {
      S.notice = { kind: 'block', title: '시작하지 않았습니다', body: `드라이브에서 최신 글을 받지 못했습니다. [드라이브에서 다시 받기]를 누르세요.\n${e.message}` };
      render();
      return;
    }
    const sig = (items) => screenItems(items, S.det.cond, rowKeys).list.map((it) => `${it.id}:${it.hash}`).join(',');
    if (sig(fresh.items) !== sig(S.data.items.filter((it) => it.src === 'drive'))) {
      await setData(fresh, DRIVE_SRC());
      S.notice = { kind: 'info', title: '웹앱에서 바뀐 글을 새로 받았습니다', body: '학생 목록을 확인한 뒤 [입력 시작]을 다시 누르세요.' };
      render();
      return;
    }
    list = screenItems(activeItems(S.data), S.det.cond, rowKeys).list;
  }
  const targets = list.filter((it) => itemState(it).key === 'wait');
  S.run = { cond: S.det.cond, rowKeys, targets };
  S.results = {};
  S.notice = null;
  S.phase = 'filling';
  S.progress = { done: 0, total: targets.length };
  addLog(`입력 시작: ${condLabel(S.run.cond)} ${targets.length}명`);
  render();
  try {
    const res = await cmd('fill', { cond: S.run.cond, items: targets.map((it) => fillItem(it)) });
    for (const r of res.results) S.results[r.id] = r;
    S.phase = 'review';
  } catch (e) {
    S.phase = 'review';
    if (e.code !== 'aborted') S.notice = { kind: 'block', title: '입력을 멈췄습니다', body: `${e.message}\n저장하지 않았습니다. 나이스 [조회]를 누르면 입력 전으로 돌아갑니다.` };
  }
  render();
}

async function stop() {
  await cmd('abort').catch(() => {});
  S.phase = 'idle';
  S.run = null;
  S.results = {};
  S.notice = { kind: 'info', title: '멈췄습니다', body: '나이스에는 저장하지 않았습니다. 나이스 [조회]를 누르면 입력 전으로 돌아갑니다.' };
  addLog('멈춤');
  render();
  detect();
}

// 나이스로 보내는 한 학생분 (mode: 이미 글이 있을 때 선생님이 고른 방식)
const fillItem = (it, mode) => ({ id: it.id, grade: it.grade, classNo: it.classNo, no: it.no, name: it.name, text: it.text, limit: limitFor(S.data, it.area), mode });
// 나이스에 이미 글이 있는 학생에게 선택한 방식으로 넣기 (ids 가 비면 선택 대기 중인 학생 모두)
async function applyExisting(mode, ids) {
  if (!S.run || S.phase !== 'review') return;
  const pending = S.run.targets.filter((it) => S.results[it.id] && S.results[it.id].status === 'existing' && (!ids || ids.includes(it.id)));
  if (!pending.length) return;
  if (mode === 'overwrite' && !confirm(`나이스에 있는 글 ${pending.length}명분을 지우고 새 글로 바꿉니다.
저장하기 전에는 나이스 [조회]로 원래대로 되돌릴 수 있습니다. 계속할까요?`)) return;
  if (mode === 'append' && pending.length > 1 && !confirm(`나이스에 있는 글 ${pending.length}명분 뒤에 새 글을 이어 씁니다. 계속할까요?`)) return;
  S.phase = 'filling';
  S.progress = { done: 0, total: pending.length };
  render();
  try {
    const res = await cmd('fill', { cond: S.run.cond, items: pending.map((it) => fillItem(it, mode)) });
    for (const r of res.results) S.results[r.id] = r;
    S.notice = null;
  } catch (e) {
    if (e.code !== 'aborted') S.notice = { kind: 'block', title: '입력을 멈췄습니다', body: `${e.message}
저장하지 않았습니다. 나이스 [조회]를 누르면 입력 전으로 돌아갑니다.` };
  }
  S.phase = 'review';
  render();
}

const enteredItems = () => (S.run ? S.run.targets.filter((it) => S.results[it.id] && S.results[it.id].status === 'entered') : []);
const enteredText = (it) => { const r = S.results[it.id]; return r && r.entered != null ? r.entered : it.text; };
const alreadyItems = () => (S.run ? S.run.targets.filter((it) => S.results[it.id] && S.results[it.id].status === 'already') : []);

async function saveNow() {
  const list = enteredItems();
  // 저장 직전 마지막 확인 팝업: 선생님이 직접 [확인]을 눌러야만 저장한다 (자동화로 대신 누르지 않는다)
  const lines = list.slice(0, 15).map((it) => `${it.grade}학년 ${it.classNo}반 ${it.no}번 ${it.name} (${neisBytes(enteredText(it))}바이트)`).join(String.fromCharCode(10));
  if (!confirm(`나이스에 ${list.length}명을 저장합니다.

${lines}${list.length > 15 ? `
... 외 ${list.length - 15}명` : ''}

저장하면 나이스 [조회]로 되돌릴 수 없습니다. 저장할까요?`)) { toast('저장하지 않았습니다.'); return; }
  S.phase = 'saving';
  S.notice = null;
  render();
  try {
    await cmd('save', { cond: S.run.cond, expect: list.map((it) => ({ grade: it.grade, classNo: it.classNo, no: it.no, text: enteredText(it) })) });
    const doneAt = new Date().toISOString();
    // 이어쓴 학생은 나이스 글이 웹앱 최종본과 달라서 '입력 완료'로 표시하지 않는다
    const saved = [...list.filter((it) => S.results[it.id].mode !== 'append'), ...alreadyItems()].map((it) => ({ id: it.id, hash: it.hash, doneAt }));
    for (const s of saved) S.done[s.id] = { hash: s.hash, doneAt };
    await saveKey(K.done, S.done);
    addLog(`저장 완료 ${list.length}명`);
    S.notice = { kind: 'info', title: `${list.length}명 저장했습니다`, body: '다른 영역이나 반은 나이스에서 조회 조건을 바꾸면 다시 감지합니다.' };
    S.phase = 'idle';
    S.run = null;
    for (const s of saved) delete S.results[s.id]; // '직접 확인' 표시는 남긴다 (다시 받거나 패널을 열면 초기화)
    await pushDoneToDrive();
  } catch (e) {
    const after = e.data && e.data.afterConfirm;
    S.phase = 'review';
    S.notice = after
      ? { kind: 'block', title: '저장됐을 수 있습니다', body: `${e.message}\n나이스 표를 직접 확인하세요. 확장프로그램은 더 진행하지 않았습니다.` }
      : { kind: 'block', title: '저장하지 않았습니다', body: e.message };
    addLog(`저장 실패: ${e.message}`, 'error');
  }
  render();
  detect();
}

// ---------- 데이터 ----------
const DRIVE_SRC = (mod) => ({ id: 'drive', kind: 'drive', name: 'sgb-data.json', detail: `구글 드라이브 (웹앱이 저장한 전체 데이터)${mod ? ` · 드라이브 수정 ${timeStr(Date.parse(mod))}` : ''}` });
async function setData(d, src, msg) {
  const r = addSource(S.data, d, src);
  S.data = r.data;
  await saveKey(K.data, S.data);
  S.results = {};
  toast(`${msg || `${src.name}: 글 ${d.items.length}개를 불러왔습니다.`}${r.replacedOthers ? ' 학년도·학기가 달라 이전에 불러온 파일은 뺐습니다.' : ''}`);
  addLog(`불러옴: ${src.name} (${src.kind}, ${d.items.length}개)`);
  render();
}
// 엑셀(.xlsx, .xls) 읽기: 크기·시트·행 수를 제한하고 수식·서식은 읽지 않는다
const MAX_XLSX_BYTES = 5 * 1024 * 1024;
async function readExcel(file) {
  if (typeof XLSX === 'undefined') throw new Error('엑셀 읽기 도구를 불러오지 못했습니다. 확장프로그램을 새로고침하세요.');
  if (file.size > MAX_XLSX_BYTES) throw new Error('엑셀 파일이 5MB를 넘습니다. 필요한 시트만 따로 저장해 올려 주세요.');
  let wb;
  try { wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellFormula: false, cellHTML: false, cellStyles: false, sheetRows: MAX_ROWS + 60 }); }
  catch (e) { throw new Error('엑셀 파일을 읽지 못했습니다. 암호가 걸려 있거나 손상된 파일일 수 있습니다.'); }
  if (wb.SheetNames.length > 30) throw new Error('시트가 30개를 넘습니다.');
  const sheets = wb.SheetNames.map((name) => {
    const ws = wb.Sheets[name];
    const off = ws && ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']).s.r : 0;
    return { name, rowOffset: off, rows: ws ? XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '', blankrows: true }) : [] };
  });
  return parseExcelSheets(sheets);
}
function excelNotice(d) {
  const n = d.notes || {};
  const lines = [`시트 ${n.sheetsRead}개에서 글 ${d.items.length}개를 읽었습니다.`];
  if (n.notDone) lines.push(`상태가 '완료'가 아니라서 뺀 행: ${n.notDone}개 (웹앱에서 '완료로 표시'하거나 엑셀의 상태 열을 '완료'로 고치세요)`);
  if (n.noText) lines.push(`글이 비어 있는 행: ${n.noText}개 (건너뜀)`);
  if (n.sheetsIgnored && n.sheetsIgnored.length) lines.push(`표를 찾지 못한 시트: ${n.sheetsIgnored.join(', ')}`);
  for (const e of (d.errors || []).slice(0, 10)) lines.push(`${e.sheet} ${e.row}행: ${e.message}`);
  if ((d.errors || []).length > 10) lines.push(`그 밖에 ${d.errors.length - 10}개 행에 문제가 있습니다.`);
  return { kind: (d.errors && d.errors.length) || n.notDone ? 'block' : 'info', title: '엑셀 불러오기 결과', body: lines.join('\n') };
}
async function importFile(file) {
  try {
    if (/.xlsx?$/i.test(file.name)) {
      const d = await readExcel(file);
      await setData(d, { id: 'file:' + file.name, kind: 'excel', name: file.name, detail: '엑셀 파일 (' + (d.notes.sheetsRead) + '개 시트)' });
      S.notice = excelNotice(d);
      render();
      return;
    }
    const d = await parseBatch(await file.text());
    await setData(d, { id: 'file:' + file.name, kind: 'json', name: file.name, detail: '작성기 NEIS 입력 파일' });
    if (d.skipped) toast(`학생 이름이 없는 ${d.skipped}개는 뺐습니다.`);
  } catch (e) { toast(file.name + ': ' + e.message); }
}
async function pullDrive(interactive) {
  try {
    const token = await getToken(interactive);
    const { fileId, data, modifiedTime, stamp } = await download(token);
    if (!fileId) { toast('드라이브에 생기부 데이터(sgb-data.json)가 없습니다. 웹앱에서 드라이브 연결을 먼저 하세요.'); return; }
    S.drive = { connected: true, lastSyncAt: Date.now(), stamp };
    S.driveExpired = false;
    await saveKey(K.drive, S.drive);
    const d = await fromDriveData(data);
    await setData(d, DRIVE_SRC(modifiedTime));
    if (d.skipped) toast(`학생 이름이나 번호가 없는 ${d.skipped}개는 뺐습니다.`);
    await pushDoneToDrive(); // 전에 못 올린 입력 완료가 있으면 이때 올린다
  } catch (e) { toast(e.message); }
}
// 드라이브 글 자동으로 다시 받기: 웹앱에서 고친 글이 [드라이브에서 다시 받기] 없이 들어온다.
// 30초마다와 나이스 조회 결과가 바뀔 때(강의실을 바꿔 조회) 파일의 바뀜 표시만 보고, 바뀌었을 때만 본문을 받는다.
// 입력 중·확인 중에는 받지 않는다. 저장된 토큰만 쓰고, 만료되면 조회가 바뀔 때만 로그인 창 없이 다시 받아 본다 (5분에 한 번).
let autoBusy = false;
let lastRenew = 0;
// 반환: 'changed' | 'same' | 'skip' | 'expired' | 'busy' | 'error'. interactive 는 선생님이 [새로고침]을 누른 때 (만료되면 로그인 창을 띄움)
async function autoPull(renew, interactive) {
  if (autoBusy) return 'busy';
  if (S.phase !== 'idle' || !hasClientId() || !S.drive.connected) return 'skip';
  const src = S.data && S.data.sources.find((x) => x.kind === 'drive');
  if (!src || !src.on) return 'skip'; // 드라이브 글을 빼거나 체크를 끈 경우는 그대로 둔다
  autoBusy = true;
  try {
    let token = await peekToken();
    if (!token && interactive) token = await getToken(true).catch(() => null);
    else if (!token && renew && Date.now() - lastRenew > 5 * 60000) {
      lastRenew = Date.now();
      token = await getToken(false).catch(() => null);
    }
    if (!token) { if (!S.driveExpired) { S.driveExpired = true; render(); } return 'expired'; }
    if (S.driveExpired) { S.driveExpired = false; render(); }
    const f = await fileStamp(token);
    if (!f || !f.stamp || f.stamp === S.drive.stamp) return 'same';
    const data = await downloadById(token, f.fileId);
    if (S.phase !== 'idle') return 'skip';
    const d = await fromDriveData(data);
    S.drive = { ...S.drive, connected: true, lastSyncAt: Date.now(), stamp: f.stamp };
    await saveKey(K.drive, S.drive);
    await setData(d, DRIVE_SRC(f.modifiedTime), `드라이브에서 바뀐 글을 ${interactive ? '' : '자동으로 '}받았습니다 (글 ${d.items.length}개).`);
    return 'changed';
  } catch (e) {
    addLog(`드라이브 자동 확인 실패: ${e.message}`, 'warn');
    return 'error';
  } finally {
    autoBusy = false;
  }
}
// [새로고침]: 나이스 화면 다시 읽기 + 드라이브에서 바뀐 글 받기 + 새 버전 확인. 나이스 [조회]는 누르지 않는다.
let refreshing = false;
function setRefreshBusy(on) {
  const b = document.getElementById('sgbRefresh');
  if (!b) return;
  b.disabled = on;
  b.setAttribute('aria-busy', on ? 'true' : 'false');
}
async function refreshAll() {
  if (refreshing) return;
  if (S.phase !== 'idle') { toast('입력·확인 중에는 새로고침하지 않습니다. 저장하거나 멈춘 뒤 누르세요.'); return; }
  refreshing = true;
  setRefreshBusy(true);
  try {
    while (detecting) await new Promise((r) => setTimeout(r, 100));
    await detect();
    checkUpdate();
    const drive = await autoPull(true, true);
    if (drive === 'changed') return; // 받은 글 수는 setData 가 알림
    const screen = !S.det || S.det.state !== 'active' ? '나이스 생기부 입력 화면이 열려 있지 않습니다.'
      : !S.det.cond ? '나이스에서 [조회]를 눌러 학생 표를 띄우세요.' : '나이스 화면을 다시 읽었습니다.';
    const tail = { same: ' 드라이브 글은 바뀐 것이 없습니다.', expired: ' 구글 연결이 끝나 드라이브 글은 받지 못했습니다.', error: ' 드라이브 글을 확인하지 못했습니다.' }[drive] || '';
    toast(screen + tail);
  } finally {
    refreshing = false;
    setRefreshBusy(false);
  }
}
// 이 PC의 입력 완료를 드라이브에 반영 (계약 19절): 받기 -> 해당 기록 neis 만 고치기 -> 올리기 직전 version 확인 -> 바뀌었으면 처음부터 (최대 3번)
async function pushDoneToDrive() {
  const saved = Object.entries(S.done).map(([id, d]) => ({ id, hash: d.hash, doneAt: d.doneAt || new Date(d.at || Date.now()).toISOString() }));
  if (!S.drive.connected || !saved.length) return;
  try {
    const token = await getToken(false);
    for (let i = 0; i < 3; i++) {
      const { fileId, data, stamp } = await download(token);
      if (!fileId) return;
      const n = await applyNeisDone(data, saved);
      if (!n) return;
      if (metaStamp(await getMeta(token, fileId)) !== stamp) continue; // 받은 뒤 다른 기기가 올림
      const up = await upload(token, fileId, data);
      // 방금 올린 것은 자동 확인에서 다시 받지 않는다. 이전에 받은 것과 같은 판일 때만 (그 사이 웹앱이 바꿨으면 받아야 함)
      if (S.drive.stamp === stamp && up && up.stamp) { S.drive = { ...S.drive, stamp: up.stamp }; await saveKey(K.drive, S.drive); }
      addLog(`드라이브에 입력 완료 ${n}건 반영`);
      return;
    }
    throw new Error('다른 기기에서 동시에 고치고 있습니다.');
  } catch (e) {
    addLog(`드라이브 반영 실패: ${e.message}`, 'warn');
    toast('나이스 저장은 끝났지만 드라이브에 입력 완료 표시를 못 했습니다. 다음에 드라이브에서 받을 때 다시 올립니다.');
  }
}
async function clearAll() {
  if (!confirm('이 PC에 저장된 생기부 글과 입력 기록을 모두 지울까요? 나이스와 드라이브의 내용은 그대로입니다.')) return;
  await chrome.storage.local.remove([K.data, K.done]);
  S.data = null; S.done = {}; S.results = {};
  toast('이 PC의 생기부 데이터를 지웠습니다.');
  render();
}
async function toggleSource(id, on) {
  const x = S.data && S.data.sources.find((y) => y.id === id);
  if (!x || S.phase !== 'idle') { render(); return; }
  x.on = !!on;
  S.results = {};
  await saveKey(K.data, S.data);
  render();
}
async function removeSource(id) {
  if (!S.data || S.phase !== 'idle') return;
  S.data = { ...S.data, sources: S.data.sources.filter((x) => x.id !== id), items: S.data.items.filter((it) => it.src !== id) };
  if (!S.data.sources.length) { await chrome.storage.local.remove([K.data]); S.data = null; } else await saveKey(K.data, S.data);
  S.results = {};
  render();
}
async function doSurvey() {
  try { S.survey = JSON.stringify(await cmd('survey'), null, 2); } catch (e) { toast(e.message); }
  render();
}
async function doSurveyValues() {
  try { S.values = JSON.stringify(await cmd('surveyValues'), null, 2); } catch (e) { toast(e.message); }
  render();
}

// ---------- 화면 ----------
function cmpVer(a, b) {
  const pa = String(a || '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const x = pa[i] || 0; const y = pb[i] || 0; if (x !== y) return x < y ? -1 : 1; }
  return 0;
}
async function checkUpdate() {
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 8000);
    const res = await fetch(VERSION_URL, { cache: 'no-store', credentials: 'omit', signal: ctl.signal });
    clearTimeout(timer);
    if (!res.ok) return;
    const j = await res.json();
    if (!j || typeof j.version !== 'string' || !/^\d+(\.\d+)*$/.test(j.version)) return;
    if (cmpVer(EXT_VER, j.version) >= 0) return;
    const zip = typeof j.zip === 'string' && /^[\w.-]+\.zip$/.test(j.zip) ? j.zip : 'sgb-extension.zip';
    S.update = { version: j.version, zip };
    render();
  } catch (e) { /* 조용히 무시 */ }
}
function updateBand() {
  const u = S.update;
  if (!u) return '';
  return `<div class="alert alert-info" role="status"><div class="alert-body"><span class="alert-title">새 버전 ${esc(u.version)}이 있습니다 (지금 ${esc(EXT_VER)})</span>
    <div class="btn-row"><a class="btn btn-secondary btn-sm" href="${esc(APP_BASE + u.zip)}" target="_blank" rel="noopener">내려받기</a>
    <a class="btn btn-ghost btn-sm" href="${esc(APP_BASE)}guide.html#update" target="_blank" rel="noopener">업데이트 방법</a></div></div></div>`;
}
function noticeHtml(n) {
  if (!n) return '';
  return `<div class="alert ${n.kind === 'block' ? 'alert-block' : 'alert-info'}" role="status"><div class="alert-body">
    <span class="alert-title">${esc(n.title)}</span><div class="pre">${esc(n.body)}</div></div></div>`;
}
function screenCard() {
  const det = S.det;
  let body;
  if (S.tabId == null) body = '<div class="muted">나이스 탭이 없습니다. 나이스에 로그인한 뒤 생기부 입력 화면을 여세요.</div>';
  else if (!det) body = '<div class="muted">나이스 페이지와 연결하지 못했습니다. 나이스 페이지를 새로고침(F5)하세요.</div>';
  else if (det.ver !== EXT_VER) body = `<div class="strong">나이스 페이지를 새로고침(F5)하세요.</div><div class="small muted">확장프로그램이 v${esc(EXT_VER)}로 바뀌었지만 이 나이스 탭에는 옛 버전 코드(${esc(det.ver || '0.2 이하')})가 남아 있습니다. 크롬은 확장을 새로고침해도 이미 열린 페이지의 코드를 바꾸지 않습니다.</div>`;
  else if (det.state === 'hidden') body = `<div class="strong">'${esc(det.hiddenLabel)}' 화면이 열려 있지만 지금 보이지 않습니다.</div><div class="small muted">입력하려는 탭(학생부 자료 기록)을 화면에 띄우면 활성화됩니다.</div>`;
  else if (det.state !== 'active') body = '<div class="muted">나이스 생기부 입력 화면을 찾지 못했습니다. 입력하려는 화면을 열어 주세요.</div>';
  else if (!det.cond) body = '<div class="muted">나이스 생기부 화면이 보이지만 조회 조건을 읽지 못했습니다. 나이스에서 [조회]를 눌러 주세요.</div>';
  else {
    const c = det.cond;
    body = `<div class="strong">나이스 생기부 화면 감지됨: ${esc(c.screenLabel)}</div>
      <div class="small">${esc([c.schoolYear && `${c.schoolYear}학년도`, c.semester && `${c.semester}학기`, condLabel(c)].filter(Boolean).join(' '))} · 학생 ${det.rowCount}명${classesOf(det.rowKeys) ? ` (${esc(classesOf(det.rowKeys))})` : ''}</div>${det.closed ? `<div class="small danger-text">${esc(det.closed)}</div>` : ''}`;
  }
  const verifyNote = det && !det.verified
    ? `<div class="hint">${det.mock ? '가상 나이스 화면입니다 (시험용).' : '실제 입력 방식 시험 전이라 읽기만 합니다.'}</div>` : '';
  return `<section class="card"><div class="section-title">나이스 화면 <span class="small muted">확장 v${esc(EXT_VER)}</span></div>${body}${verifyNote}</section>`;
}
function sourceRow(x) {
  const kind = { drive: '드라이브', excel: '엑셀', json: '입력 파일', legacy: '파일' }[x.kind] || '파일';
  return `<li class="list-row"><label class="list-main"><input type="checkbox" data-act="toggle" data-id="${esc(x.id)}" ${x.on ? 'checked' : ''} ${S.phase === 'idle' ? '' : 'disabled'}>
    <span class="strong">${esc(x.name)}</span>
    <div class="list-meta wrap">${esc(kind)}${x.detail ? ` · ${esc(x.detail)}` : ''} · 글 ${x.count}개 · ${esc(timeStr(x.receivedAt))} 받음</div></label>
    <div class="list-side"><button class="btn btn-ghost btn-sm" data-act="remove" data-id="${esc(x.id)}" ${S.phase === 'idle' ? '' : 'disabled'}>빼기</button></div></li>`;
}
function dataCard() {
  const d = S.data;
  const act = d ? activeItems(d) : [];
  const summary = d
    ? `<div class="small">${esc([d.schoolYear && `${d.schoolYear}학년도`, d.semester && `${d.semester}학기`].filter(Boolean).join(' '))} · 불러온 파일 ${d.sources.length}개 중 ${d.sources.filter((x) => x.on).length}개 적용</div>
       <ul class="list">${d.sources.map(sourceRow).join('')}</ul>
       <div class="small muted">체크한 파일의 글만 나이스에 입력합니다. 같은 학생이 두 파일에 있으면 '직접 확인'으로 나오니 한쪽만 체크하세요.</div>
       <ul class="warn-list small">${groupSummary(act).map((g) => `<li>${esc(g)}</li>`).join('')}</ul>`
    : '<div class="muted small">불러온 글이 없습니다. 웹앱에서 상태가 &quot;완료&quot;인 글만 가져옵니다. [파일 불러오기]는 웹앱의 NEIS 입력 파일(JSON)과 엑셀(.xlsx)을 읽으며, 여러 파일을 한꺼번에 고르거나 이 패널에 끌어다 놓을 수 있습니다.</div>';
  const drive = hasClientId()
    ? `<button class="btn btn-secondary btn-sm" data-act="drive">${S.drive.connected ? '드라이브에서 다시 받기' : '구글 드라이브에서 받기'}</button>` : '';
  const auto = hasClientId() && S.drive.connected
    ? (S.driveExpired
      ? '<div class="hint">구글 연결이 만료되어 드라이브 글을 자동으로 받지 못합니다. 위쪽 [새로고침]을 한 번 누르면 다시 연결되고 자동으로 받습니다.</div>'
      : '<div class="small muted">웹앱에서 고친 글은 30초마다, 그리고 나이스에서 [조회]할 때 자동으로 받습니다. 바로 받으려면 위쪽 [새로고침]을 누르세요.</div>')
    : '';
  return `<section class="card stack-sm"><div class="section-title">생기부 글</div>${summary}${auto}
    <div class="btn-row">${drive}<button class="btn btn-secondary btn-sm" data-act="file">파일 불러오기</button>
    ${d ? '<button class="btn btn-ghost btn-sm" data-act="clear">이 PC의 생기부 데이터 모두 지우기</button>' : ''}</div></section>`;
}
function studentRow(it, showTexts) {
  const st = itemState(it);
  const r = S.results[it.id];
  const texts = showTexts && r && r.neisText != null
    ? `<details><summary class="small">두 글 비교</summary><div class="sgb-texts">
        <div><div class="sgb-text-label">보낸 글</div><div class="sgb-text">${esc(it.text)}</div></div>
        <div><div class="sgb-text-label">${r.status === 'entered' ? '나이스 원래 글 (바꾸기 전)' : '나이스 현재 값'}</div><div class="sgb-text">${esc(r.neisText)}</div></div></div></details>` : '';
  const choose = showTexts && r && r.status === 'existing'
    ? `<div class="btn-row"><button class="btn btn-secondary btn-sm" data-act="existing" data-id="${esc(it.id)}" data-mode="append">뒤에 이어쓰기</button>
       <button class="btn btn-secondary btn-sm" data-act="existing" data-id="${esc(it.id)}" data-mode="overwrite">덮어쓰기</button></div>` : '';
  return `<li class="list-row plan-row"><span class="list-no">${it.no}</span>
    <div class="list-main"><div class="list-title">${esc(it.name)}</div>
      <div class="list-meta wrap">${it.bytes}바이트${st.why ? ` · ${esc(st.why)}` : ''}</div>${texts}</div>
    <div class="list-side"><span class="badge ${st.cls}">${esc(st.label)}</span>${choose}</div></li>`;
}
function studentsCard(list, hidden) {
  if (!list.length) return '';
  const showTexts = S.phase === 'review';
  const rest = hidden ? `<div class="small muted sgb-head-note">다른 강의실(반) 학생 ${hidden}명은 나이스에서 그 강의실을 조회하면 나옵니다.</div>` : '';
  return `<section class="card card-flush"><div class="list-group-head sgb-head"><div class="strong">이 화면 학생 ${list.length}명</div>${rest}</div>
    <ul class="list">${list.map((it) => studentRow(it, showTexts)).join('')}</ul></section>`;
}
function actions(list, hidden) {
  if (S.phase === 'filling') {
    const p = S.progress;
    return `<div class="sgb-progress">입력 중 ${p ? `${p.done}/${p.total}` : ''}</div><button class="btn btn-danger-outline btn-block" data-act="stop">멈추기</button>`;
  }
  if (S.phase === 'review') {
    const n = enteredItems().length;
    const waiting = S.run ? S.run.targets.filter((it) => S.results[it.id] && S.results[it.id].status === 'existing').length : 0;
    const choose = waiting ? `<div class="callout"><div class="callout-who">나이스에 이미 글이 있는 학생 ${waiting}명</div>
      <div class="callout-what">바로 덮어쓰지 않았습니다. 학생마다 고르거나 한꺼번에 고르세요. '두 글 비교'로 나이스 글과 보낸 글을 볼 수 있고, 저장하기 전에는 나이스 [조회]로 되돌릴 수 있습니다.</div>
      <div class="btn-row"><button class="btn btn-secondary btn-sm" data-act="existing-all" data-mode="append">모두 뒤에 이어쓰기</button>
      <button class="btn btn-secondary btn-sm" data-act="existing-all" data-mode="overwrite">모두 덮어쓰기</button></div></div>` : '';
    return `${choose}<div class="callout"><div class="callout-who">선생님 확인</div>
      <div class="callout-what">나이스 표에서 입력된 글을 확인하세요. '직접 확인'과 '선택 필요' 학생은 자동으로 넣지 않았습니다.</div></div>
      <button class="btn btn-primary btn-block" data-act="confirm" ${n ? '' : 'disabled'}>확인 완료 · 저장 (${n}명)</button>
      <button class="btn btn-danger-outline btn-block" data-act="stop">멈추기</button>`;
  }
  if (S.phase === 'confirm') {
    const rows = enteredItems().map((it) => { const m = S.results[it.id].mode; return `<li>${it.no}번 ${esc(it.name)} (${neisBytes(enteredText(it))}바이트${m === 'append' ? ', 이어씀' : m === 'overwrite' ? ', 덮어씀' : ''})</li>`; }).join('');
    return `<div class="callout"><div class="callout-who">저장 목록 ${enteredItems().length}명</div><ul class="warn-list small">${rows}</ul>
      <div class="callout-what">이 학생들의 글만 나이스에 저장합니다. 마감·확정은 누르지 않습니다.</div></div>
      <button class="btn btn-primary btn-block" data-act="save">이대로 저장</button>
      <button class="btn btn-secondary btn-block" data-act="back">뒤로</button>`;
  }
  if (S.phase === 'saving') return '<div class="sgb-progress">나이스에 저장하는 중입니다. 나이스 화면을 건드리지 마세요.</div>';
  const reason = blockReason(list, hidden);
  return `${reason ? `<div class="hint">${esc(reason)}</div>` : ''}
    <button class="btn btn-primary btn-block" data-act="start" ${reason ? 'disabled' : ''}>입력 시작</button>`;
}
function toolsCard() {
  const drive = hasClientId()
    ? `<div class="small">구글 연결용 리디렉션 URI (구글 클라우드 콘솔에 한 번 등록)</div><input class="input" readonly value="${esc(redirectUrl())}">
       ${S.drive.connected ? '<button class="btn btn-ghost btn-sm" data-act="disconnect">구글 연결 끊기</button>' : ''}` : '';
  const survey = S.det && S.det.cpr
    ? `<button class="btn btn-secondary btn-sm" data-act="survey">화면 구조 기록 (읽기 전용)</button>
       ${S.survey ? `<div class="small">아래 내용을 복사해 분석 문서에 붙이세요. 학생 정보 값은 들어 있지 않습니다.</div><textarea class="textarea sgb-survey" readonly>${esc(S.survey)}</textarea>` : ''}
       <button class="btn btn-secondary btn-sm" data-act="values">값 읽기 (읽기 전용)</button>
       ${S.values ? `<div class="small">조회 조건 값, 마감 표시, 나이스 안내 메시지, 본문 길이 비교가 들어 있습니다. 학생 이름·번호·본문 글자는 들어 있지 않습니다. 나이스에서 조회를 마친 화면에서 누르세요.</div><textarea class="textarea sgb-values" readonly>${esc(S.values)}</textarea>` : ''}` : '';
  const logs = S.logs.slice(-80).map((l) => `<li class="is-${l.level}">${esc(timeStr(l.at))} ${esc(l.msg)}</li>`).join('');
  return `<details class="log"><summary>도구와 작업 기록</summary><div class="stack-sm">${survey}${drive}
    <ul class="log-lines">${logs || '<li>기록 없음</li>'}</ul></div></details>`;
}
function render() {
  if (!root) return;
  const { list, hidden } = S.data && S.det && S.det.cond ? curScreen() : { list: [], hidden: 0 };
  const open = root.querySelector('details.log') && root.querySelector('details.log').open;
  root.innerHTML = `${updateBand()}${noticeHtml(S.notice)}${screenCard()}${dataCard()}${studentsCard(list, hidden)}<section class="stack-sm">${actions(list, hidden)}</section>${toolsCard()}`;
  if (open) root.querySelector('details.log').open = true;
}

async function onClick(ev) {
  const b = ev.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const act = b.dataset.act;
  if (act === 'start') startFill();
  else if (act === 'stop') stop();
  else if (act === 'confirm') { S.phase = 'confirm'; render(); }
  else if (act === 'back') { S.phase = 'review'; render(); }
  else if (act === 'save') saveNow();
  else if (act === 'file') document.getElementById('sgbFile').click();
  else if (act === 'drive') pullDrive(true);
  else if (act === 'refresh') refreshAll();
  else if (act === 'clear') clearAll();
  else if (act === 'toggle') toggleSource(b.dataset.id, b.checked);
  else if (act === 'remove') removeSource(b.dataset.id);
  else if (act === 'survey') doSurvey();
  else if (act === 'values') doSurveyValues();
  else if (act === 'existing') applyExisting(b.dataset.mode, [b.dataset.id]);
  else if (act === 'existing-all') applyExisting(b.dataset.mode, null);
  else if (act === 'disconnect') { await forgetToken(); S.drive = { connected: false }; await saveKey(K.drive, S.drive); render(); }
}

export async function mount(el) {
  root = el;
  root.addEventListener('click', onClick);
  document.getElementById('sgbRefresh')?.addEventListener('click', refreshAll);
  document.getElementById('sgbFile').addEventListener('change', (e) => { const fs = Array.from(e.target.files || []); e.target.value = ''; (async () => { for (const f of fs) await importFile(f); })(); });
  // 파일을 패널에 끌어다 놓아도 불러온다 (여러 개 가능)
  const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
  root.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); root.classList.add('is-drop'); } });
  root.addEventListener('dragleave', (e) => { if (!root.contains(e.relatedTarget)) root.classList.remove('is-drop'); });
  root.addEventListener('drop', async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    root.classList.remove('is-drop');
    for (const f of Array.from(e.dataTransfer.files)) await importFile(f);
  });
  await loadState();
  render();
  checkUpdate();
  setInterval(checkUpdate, 60 * 60000); // 패널을 하루 종일 열어 두어도 새 버전을 알 수 있게 한 시간마다
  await detect();
  chrome.tabs.onActivated.addListener(() => detect());
  chrome.tabs.onUpdated.addListener((id, info) => { if (info.status === 'complete') detect(); });
  setInterval(detect, 2000); // 나이스 조회 조건은 페이지 이동 없이 바뀌므로 대기 중에만 가볍게 확인
  setInterval(() => autoPull(false), 30000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') autoPull(false); });
}

const el = document.getElementById('sgb-root');
if (el) mount(el);
