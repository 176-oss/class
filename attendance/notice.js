// 서류 미제출 안내 메시지 만들기 (기록 탭 > 미제출 서류). 만든 글은 복사만 하고 저장하거나 보내지 않는다.
// 학생에게 보내는 글이므로 구분(질병 등)과 사유는 넣지 않는다. 날짜, 종류(결석 등), 서류 이름만 쓴다.
import { KINDS, formatDateKo, formatRangeKo, todayStr } from './shared/model.js';
import { stuLabel } from './roster.js';
import { esc, openSheet, closeSheet, seg, toast } from './ui.js';

const whenText = (m) => (m.startDate === m.endDate ? formatDateKo(m.startDate) : formatRangeKo(m.startDate, m.endDate));

// missingDocs 항목 → [{no, lines:[{when, kind, docs:[서류 이름]}]}] (번호순, 날짜순. 같은 날 같은 종류는 한 줄)
export function groupByStudent(items) {
  const students = new Map();
  const sorted = items.slice().sort((a, b) => a.no - b.no || (a.startDate < b.startDate ? -1 : a.startDate > b.startDate ? 1 : 0));
  for (const m of sorted) {
    if (!students.has(m.no)) students.set(m.no, new Map());
    const lines = students.get(m.no);
    const key = `${m.startDate}|${m.endDate}|${m.record.kind}`;
    if (!lines.has(key)) lines.set(key, { when: whenText(m), kind: KINDS[m.record.kind]?.ko || '', docs: [] });
    const { docs } = lines.get(key);
    if (!docs.includes(m.docLabel)) docs.push(m.docLabel);
  }
  return [...students].map(([no, lines]) => ({ no, lines: [...lines.values()] }));
}

const lineText = (l) => `${l.when} ${l.kind}, ${l.docs.join('·')}`;
const dueLine = (due) => (due ? [`${formatDateKo(due)}까지 내주세요.`] : []);

// 한 학생에게 보내는 글: '12월 3일 (목) 결석, 학부모확인서 확인해주세요!'
export function studentMessage(student, due) {
  return [...student.lines.map((l) => `${lineText(l)} 확인해주세요!`), ...dueLine(due)].join('\n');
}

// 학급 전체에 올리는 글: 이름 대신 번호만 쓴다
export function classMessage(students, due) {
  return [
    ...students.flatMap((s) => s.lines.map((l) => `${s.no}번 ${lineText(l)}`)),
    '서류 확인해주세요!',
    ...dueLine(due),
  ].join('\n');
}

async function copyFrom(area) {
  try {
    await navigator.clipboard.writeText(area.value);
    return true;
  } catch {
    // 클립보드 권한이 없는 브라우저: 글을 선택해 복사
    area.focus();
    area.select();
    try { return document.execCommand('copy'); } catch { return false; }
  }
}

export function openNoticeSheet(items) {
  const students = groupByStudent(items);
  if (!students.length) return;
  let mode = 'each';
  let due = '';

  const areaHtml = (id, label, text) => `<textarea class="input notice-text" id="${id}" rows="${text.split('\n').length + 1}" aria-label="${esc(label)}" spellcheck="false">${esc(text)}</textarea>`;
  const bodyHtml = () => (mode === 'class'
    ? `<div class="hint">학급 전체가 보는 곳에 올리는 글입니다. 이름 없이 번호와 서류만 넣었습니다.</div>
      ${areaHtml('nt-class', '학급 전체 안내 메시지', classMessage(students, due))}
      <button type="button" class="btn btn-primary btn-block" data-copy="nt-class" data-who="학급 전체">복사</button>`
    : `<div class="hint">한 명씩 따로 보내는 글입니다. 질병 같은 구분과 사유는 넣지 않았습니다.</div>
      ${students.map((s) => `<div class="notice-item">
        <div class="label-row"><span class="label num">${esc(stuLabel(s.no))}</span>
          <button type="button" class="btn btn-secondary btn-sm" data-copy="nt-${s.no}" data-who="${esc(stuLabel(s.no))}" aria-label="${esc(stuLabel(s.no))} 메시지 복사">복사</button></div>
        ${areaHtml(`nt-${s.no}`, `${stuLabel(s.no)} 안내 메시지`, studentMessage(s, due))}
      </div>`).join('')}`);

  const el = openSheet(`
    <div class="sheet-head"><h2 class="sheet-title" id="sheet-title">서류 안내 메시지 <span class="num">${students.length}명</span></h2></div>
    <div class="stack-sm">
      <div id="nt-mode"></div>
      <div class="field"><label class="label" for="nt-due">제출 기한 (선택)</label><input class="input num" type="date" id="nt-due" min="${todayStr()}"></div>
      <div class="hint">글은 복사하기 전에 고칠 수 있습니다. 보내기 방식이나 기한을 바꾸면 처음 글로 돌아갑니다.</div>
      <div id="nt-body" class="stack-sm"></div>
    </div>
    <div class="sheet-actions"><button type="button" class="btn btn-secondary" data-close>닫기</button></div>`);
  const render = () => {
    el.querySelector('#nt-mode').innerHTML = seg('nt-mode', '보내기 방식', [['each', '학생별'], ['class', '학급 전체']], mode);
    el.querySelector('#nt-body').innerHTML = bodyHtml();
  };
  el.addEventListener('change', (e) => {
    if (e.target.id === 'nt-due') { due = e.target.value; render(); }
  });
  el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-close]')) { closeSheet(); return; }
    const s = e.target.closest('[data-seg-value]');
    if (s) { if (s.dataset.segValue !== mode) { mode = s.dataset.segValue; render(); } return; }
    const b = e.target.closest('[data-copy]');
    if (!b) return;
    if (await copyFrom(document.getElementById(b.dataset.copy))) {
      b.textContent = '복사함';
      toast(`${b.dataset.who} 안내 메시지를 복사했습니다`);
    } else {
      toast('복사하지 못했습니다. 글을 길게 눌러 직접 복사하세요.', { danger: true });
    }
  });
  render();
}
