// 참고 파일 글을 학생별로 나누기 (순수 함수)
// 파일 안에서 명단 학생의 이름(전체 이름)이나 학번이 나오는 줄부터 그 학생 몫으로 본다.
// - 표(칸이 ' | ' 로 이어진 줄): 그 줄만 그 학생 몫
// - 글: 이름이 나온 줄 뒤로, 다른 학생 이름이 나오기 전까지 이어지는 줄도 그 학생 몫 (최대 CONT_MAX 줄)
// - 아무 학생도 나오지 않는 줄(앞에 학생이 없을 때)은 공통 글

export const CONT_MAX = 20; // 이름 줄 뒤로 이어 붙이는 줄 수 상한
export const OWN_MAX = 3000; // 한 학생 몫으로 보내는 글 상한 (자)
export const OTHERS_MAX = 300; // 자기 글이 없을 때 보내는 다른 학생 글 상한 (자)
const OTHER_EACH = 150; // 다른 학생 한 명에서 가져오는 글 상한 (자)
const OTHER_PEOPLE = 2; // 다른 학생 몇 명 글을 가져올지

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function matchers(students) {
  const out = [];
  for (const s of Array.isArray(students) ? students : []) {
    const id = String(s?.studentId ?? '').trim();
    const name = String(s?.name ?? '').trim();
    if (!id) continue;
    const res = [];
    // 이름은 두 글자 이상, 앞이 한글이 아닐 때만 (예: '이가온'이 '김이가온'의 일부로 잡히지 않게)
    if (name.length >= 2) res.push(new RegExp(`(?<![가-힣])${esc(name)}`));
    if (/^\d{5}$/.test(id)) res.push(new RegExp(`(?<!\\d)${id}(?!\\d)`));
    if (res.length) out.push({ id, res });
  }
  return out;
}

/**
 * 글을 학생별로 나눈다.
 * @param {string} text 파일에서 꺼낸 글
 * @param {{studentId:string,name:string}[]} students 명단
 * @returns {{ common: string, own: Map<string,string> }} own: 학번 -> 그 학생 몫 글
 */
export function splitRefByStudent(text, students) {
  const ms = matchers(students);
  const common = [];
  const own = new Map();
  const add = (id, line) => { const a = own.get(id) || []; a.push(line); own.set(id, a); };
  let cur = null; let cont = 0;
  for (const line of String(text ?? '').split('\n')) {
    if (!line.trim()) continue;
    const hits = ms.filter((m) => m.res.some((re) => re.test(line))).map((m) => m.id);
    const table = line.includes(' | ');
    if (hits.length) {
      for (const id of hits) add(id, line);
      cur = hits.length === 1 && !table ? hits[0] : null;
      cont = 0;
      continue;
    }
    if (cur && !table && cont < CONT_MAX) { add(cur, line); cont += 1; continue; }
    cur = null;
    common.push(line);
  }
  const joined = new Map([...own].map(([id, a]) => [id, a.join('\n')]));
  return { common: common.join('\n'), own: joined };
}

/**
 * 한 학생에게 보낼 참고 자료.
 * refs: [{ name, text }], students: 명단, studentId: 이 학생
 * 반환: { refs: [{name,text}] 공통 글, own: 이 학생 글, others: 자기 글이 없을 때 다른 학생 글 조금 }
 * 파일에 학생별 글이 하나도 없으면 지금처럼 파일 전체를 공통 글로 보낸다.
 */
export function refsForStudent(refs, students, studentId) {
  const list = Array.isArray(refs) ? refs : [];
  const id = String(studentId ?? '');
  const common = [];
  const mine = [];
  const others = [];
  for (const r of list) {
    const text = String(r?.text ?? '');
    if (!text.trim()) continue;
    const { common: c, own } = splitRefByStudent(text, students);
    if (!own.size) { common.push({ name: r.name, text }); continue; }
    if (c.trim()) common.push({ name: r.name, text: c });
    if (own.has(id)) mine.push(own.get(id));
    for (const [oid, t] of own) if (oid !== id) others.push(t);
  }
  const ownText = mine.join('\n').slice(0, OWN_MAX);
  let othersText = '';
  if (!ownText && others.length) {
    othersText = others.slice(0, OTHER_PEOPLE).map((t) => t.replace(/\s+/g, ' ').trim().slice(0, OTHER_EACH)).join('\n').slice(0, OTHERS_MAX);
  }
  return { refs: common, own: ownText, others: othersText };
}

/** 파일 하나에서 글을 찾은 학생 학번 목록 (명단 순서) */
export function studentsInRef(text, students) {
  const { own } = splitRefByStudent(text, students);
  return (Array.isArray(students) ? students : []).filter((s) => own.has(String(s.studentId))).map((s) => String(s.studentId));
}
