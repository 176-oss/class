// 설정: 학교급 기본값, 영역별 한도, 학교 이름·별칭·축제명, 금지 목록 보기, AI 사용·키·모델.
import { h } from './dom.js';
import { S, settings, saveSettings, keys, recheck, schoolYear, modelCheck, saveModelCheck, skipModels } from './state.js';
import { areasFor } from '../rules/areas.js';
import { FORBIDDEN } from '../rules/check.js';
import { maskKey } from '../shared/key-store.js';
import { DEFAULT_MODELS, probeModels, autoModels, listModels } from './ai.js';
import { modelChoices, newModelsSince } from '../shared/gemini-models.js';
import { announce, confirmBox, badge } from './ui.js';

let keyFormOpen = false;
let keyNote = '';

// ---------- 모델 (작성 도우미 설정의 'AI 모델과 일괄 간격'과 같은 화면) ----------
// 내 키로 쓸 수 있는 모델 확인: 키를 저장하면 저절로 한 번, [다시 확인]으로 다시. 결과는 작성 도우미와 함께 쓰는 자리에 남긴다
let modelChecking = false;
let modelCheckError = '';
let newModels = []; // 지난 확인 뒤에 새로 나온 모델
let newModelsFor = ''; // 어느 확인(at)을 기준으로 살폈는지 (설정을 열 때 한 번만 목록을 받는다)
const STALE_DAYS = 30;
const MODEL_STATUS = {
  ok: ['쓸 수 있음', 'pass'],
  paid: ['무료 키로는 못 씀 (결제 필요)', 'error'],
  limited: ['오늘 한도를 다 씀', 'warn'],
  busy: ['혼잡해서 확인 못 함', 'warn'],
  error: ['확인 못 함', 'empty'],
  unknown: ['확인 안 함', 'empty'],
};
const statusBadge = (st) => { const [t, c] = MODEL_STATUS[st] || MODEL_STATUS.unknown; return badge(c, t); };

// 새 모델 살피기: 모델 목록만 받는다 (시험 요청 없음, 한도를 쓰지 않음)
async function lookForNewModels(render) {
  const k = keys.read();
  const check = k ? modelCheck(k.key) : null;
  if (!check || modelChecking || newModelsFor === `${check.at}`) return;
  newModelsFor = `${check.at}`;
  try {
    const found = newModelsSince(check, await listModels({ apiKey: k.key }));
    if (found.join() !== newModels.join()) { newModels = found; render(); }
  } catch { /* 목록을 못 받으면 조용히 넘어감 */ }
}

async function runModelCheck(render) {
  const k = keys.read();
  if (!k) { announce('먼저 API 키를 넣어 주세요.'); return; }
  if (modelChecking) return;
  modelChecking = true; modelCheckError = '';
  render();
  try {
    const first = !modelCheck(k.key);
    const r = await probeModels({ apiKey: k.key });
    if (!saveModelCheck(r, k.key)) modelCheckError = '확인했지만 이 브라우저에 저장하지 못했습니다.';
    const pick = r.results.filter((x) => ['ok', 'limited', 'busy'].includes(x.status)).map((x) => x.model);
    if (first && pick.length) { settings.models = pick.slice(0, 8); saveSettings(); } // 처음 확인하면 쓸 수 있는 모델로 목록을 채움
    newModels = []; newModelsFor = `${r.at}`;
    const n = (st) => r.results.filter((x) => x.status === st).length;
    announce(`모델 확인: 쓸 수 있음 ${n('ok') + n('limited') + n('busy')}개${n('paid') ? `, 결제 필요 ${n('paid')}개` : ''}`);
  } catch (e) {
    modelCheckError = e?.kind === 'key' ? 'API 키가 맞지 않습니다. 키를 다시 확인해 주세요.' : (e?.message || '모델을 확인하지 못했습니다. 잠시 뒤 [다시 확인]을 눌러 주세요.');
  } finally {
    modelChecking = false;
    render();
  }
}

export function renderSettings({ render }) {
  const save = (msg) => { saveSettings(); if (S.items.length) recheck(); render(); if (msg) announce(msg); };
  const school = S.school;
  return h('div', null,
    h('h2', '설정'),
    h('p', { class: 'muted' }, '설정은 이 브라우저에만 저장됩니다. 학생 글은 저장하지 않습니다.'),

    h('section', { class: 'card stack', 'aria-labelledby': 'st-school' },
      h('h3', { id: 'st-school' }, '학교급 기본값'),
      h('div', { class: 'row' }, [['mid', '중학교'], ['high', '고등학교']].map(([v, l]) => h('label', { class: 'check' },
        h('input', { type: 'radio', name: 'def-school', value: v, checked: settings.school === v, onchange: () => { settings.school = v; S.school = v; save('학교급을 바꿨습니다.'); } }), l)))),

    h('section', { class: 'card stack', 'aria-labelledby': 'st-limit' },
      h('h3', { id: 'st-limit' }, `영역별 한도 (${school === 'high' ? '고등학교' : '중학교'}, 글자 수)`),
      h('p', { class: 'alert alert-warn' }, '기본값은 2026 기재요령(중 162쪽, 고 208쪽)입니다. 바꾸기 전에 학교 기준을 확인하세요. 1글자 = 3바이트로 계산합니다.'),
      h('div', { class: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, '항목'), h('th', { scope: 'col' }, '기본'), h('th', { scope: 'col' }, '바꾼 값 (비우면 기본)'))),
        h('tbody', null, areasFor(school).map((a) => h('tr', null,
          h('th', { scope: 'row' }, a.label),
          h('td', { class: 'num' }, `${a.chars[school]}자`),
          h('td', null, h('input', {
            type: 'number', min: 1, max: 5000, 'aria-label': `${a.label} 한도`, value: settings.limits[a.id] ? String(settings.limits[a.id]) : '',
            onchange: (e) => { const n = Number(e.target.value); if (Number.isInteger(n) && n > 0 && n <= 5000) settings.limits[a.id] = n; else delete settings.limits[a.id]; save('한도를 바꿨습니다.'); },
          })))))))),

    h('section', { class: 'card stack', 'aria-labelledby': 'st-words' },
      h('h3', { id: 'st-words' }, '우리 학교 이름·별칭·축제명 (고등학교 점검용)'),
      h('p', { class: 'muted' }, '한 줄에 하나씩. 고등학교는 학교를 알 수 있는 내용을 쓸 수 없어서(고 19쪽) 이 말이 글에 있으면 잡습니다.'),
      h('label', { for: 'school-words', class: 'sr-only' }, '학교 이름·별칭·축제명'),
      h('textarea', { id: 'school-words', value: settings.schoolWords.join('\n'), onchange: (e) => { settings.schoolWords = e.target.value.split('\n').map((s) => s.trim()).filter((s) => s.length >= 2).slice(0, 30); save('학교 이름 목록을 저장했습니다.'); } })),

    h('section', { class: 'card stack', 'aria-labelledby': 'st-events' },
      h('h3', { id: 'st-events' }, '우리 학교 행사 목록 (자율·진로 점검용)'),
      h('p', { class: 'muted' }, `행사 목록은 시작 화면에서 넣습니다. 지금 저장된 행사 ${settings.events.length}개.`)),

    h('section', { class: 'card stack', 'aria-labelledby': 'st-list' },
      h('h3', { id: 'st-list' }, '금지 목록 보기'),
      h('details', null, h('summary', `${school === 'high' ? '고등학교' : '중학교'} 금지 목록 (${FORBIDDEN.filter((e) => e.schools.includes(school)).length}개)`),
        h('div', { class: 'table-wrap' }, h('table', null,
          h('thead', null, h('tr', null, ['분류', '이름', '등급', '찾는 말', '근거', '설명'].map((t) => h('th', { scope: 'col' }, t)))),
          h('tbody', null, FORBIDDEN.filter((e) => e.schools.includes(school)).map((e) => h('tr', null,
            h('td', null, e.cat), h('th', { scope: 'row' }, e.label), h('td', null, e.level === 'error' ? '오류' : '확인 필요'),
            h('td', null, [...(e.terms || []), ...(e.patterns?.length ? ['(정해진 꼴)'] : [])].join(', ')),
            h('td', null, e.basis[school]), h('td', null, e.desc)))))))),

    aiSection(save, render),
    modelSection(save, render));
}

function keyStatus() {
  const k = keys.read();
  if (!k) return null;
  const who = k.source === 'session' ? '이번에만 사용하는 키' : k.savedBy === 'textgenerator-v2' ? '작성 도우미에서 저장한 키' : '점검기에서 저장한 키';
  return `${who}를 쓰는 중입니다 (${maskKey(k.key)})`;
}

function aiSection(save, render) {
  const status = keyStatus();
  let draft = '';
  const keyInput = h('input', { type: 'password', id: 'api-key', autocomplete: 'off', spellcheck: 'false', 'aria-describedby': 'key-help', oninput: (e) => { draft = e.target.value; } });
  const done = (msg) => { keyFormOpen = false; keyNote = msg; render(); announce(msg); const k = keys.read(); if (k && !modelCheck(k.key)) runModelCheck(render); };
  const bad = 'API 키 모양이 아닙니다. 공백 없이 30~100자로 된 키를 붙여넣으세요.';
  return h('section', { class: 'card stack', 'aria-labelledby': 'st-ai' },
    h('h3', { id: 'st-ai' }, 'AI 점검 키'),
    h('p', { class: 'muted' }, `AI 점검을 쓸지는 시작 화면에서 고릅니다 (지금 ${settings.aiOn ? '켜짐' : '꺼짐'}). 꺼져 있어도 규칙 점검은 모두 됩니다.`),
    h('div', { class: 'stack', role: 'group', 'aria-labelledby': 'key-h' },
      h('h4', { id: 'key-h' }, 'Gemini API 키 (작성 도우미와 함께 씀)'),
      keyNote ? h('p', { class: 'alert', role: 'status' }, keyNote) : null,
      status ? h('p', null, status) : h('p', null, '저장된 키가 없습니다.'),
      status && !keyFormOpen ? h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn', onclick: () => { keyFormOpen = true; keyNote = ''; render(); document.getElementById('api-key')?.focus(); } }, '다른 키 넣기'),
        h('button', { type: 'button', class: 'btn btn-danger', onclick: async () => {
          if (!(await confirmBox('키 지우기', '이 브라우저에서 키를 지웁니다. 작성 도우미에서도 지워집니다.', '지우기'))) return;
          const r = keys.clear();
          done(r.legacyRemains ? '키를 지웠습니다. 작성 도우미 설정에 키가 남아 있습니다. 작성 도우미 설정에서도 지워 주세요.' : '키를 지웠습니다.');
        } }, '이 브라우저에서 키 지우기')) : null,
      !status || keyFormOpen ? h('div', { class: 'stack' },
        h('div', { class: 'field' }, h('label', { for: 'api-key' }, 'API 키'), keyInput,
          h('span', { id: 'key-help', class: 'muted' }, '결제가 연결되지 않은 무료 키를 쓰고, Google AI Studio에서 키 제한(웹사이트 https://176-oss.github.io/*, API는 Generative Language API만)을 걸어 두세요. 키 전체는 화면에 다시 보이지 않습니다.')),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'btn btn-primary', onclick: () => (keys.save(draft) ? done('키를 이 브라우저에 저장했습니다. 작성 도우미가 공용 키 자리를 읽도록 바뀌면 작성 도우미에서도 이 키를 씁니다.') : done(bad)) }, '이 브라우저에 저장'),
          h('button', { type: 'button', class: 'btn', onclick: () => (keys.useForSession(draft) ? done('이번에만 쓰는 키를 넣었습니다. 페이지를 닫으면 사라지고 작성 도우미와 함께 쓰지 않습니다.') : done(bad)) }, '이번에만 사용'),
          keyFormOpen ? h('button', { type: 'button', class: 'btn', onclick: () => { keyFormOpen = false; render(); } }, '취소') : null)) : null),
    h('details', null, h('summary', '개발용'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: settings.fakeAi, onchange: (e) => { settings.fakeAi = e.target.checked; save(settings.fakeAi ? '가짜 AI를 켰습니다. 실제로 호출하지 않습니다.' : '가짜 AI를 껐습니다.'); } }), '가짜 AI (실제 호출 없이 시험)')));
}

function modelCheckBox(render) {
  const k = keys.read();
  const check = k ? modelCheck(k.key) : null;
  const n = (st) => (check?.results || []).filter((r) => r.status === st).length;
  async function run() {
    if (!k || checking) return;
    checking = true; checkError = ''; render();
    try {
      const r = await probeModels({ apiKey: k.key });
      if (!saveModelCheck(r, k.key)) checkError = '확인했지만 이 브라우저에 저장하지 못했습니다.';
      announce(`모델 확인: 쓸 수 있음 ${r.results.filter((x) => x.status !== 'paid' && x.status !== 'error').length}개, 결제 필요 ${r.results.filter((x) => x.status === 'paid').length}개`);
    } catch (e) {
      checkError = e?.kind === 'key' ? 'API 키가 맞지 않습니다. 키를 다시 확인해 주세요.' : (e?.message || '모델을 확인하지 못했습니다. 잠시 뒤 다시 눌러 주세요.');
    }
    checking = false; render();
  }
  const line = checking ? '내 키로 쓸 수 있는 모델을 확인하는 중입니다… (모델마다 아주 짧은 시험 요청 한 번, 학생 글은 보내지 않음)'
    : check ? `${new Date(check.at).toLocaleDateString('ko-KR')}에 확인: 쓸 수 있음 ${n('ok') + n('limited') + n('busy')}개${n('paid') ? `, 결제 필요 ${n('paid')}개(자동 고르기에서 뺌)` : ''}. 작성 도우미와 함께 씁니다.`
      : !k ? 'API 키를 넣으면 내 키로 쓸 수 있는 모델을 확인할 수 있습니다.'
        : '아직 확인하지 않았습니다. 작성 도우미에서 [모델 확인]을 했거나 여기서 누르면, 결제가 필요한 모델을 자동 고르기에서 뺍니다.';
  return h('div', { class: 'stack', id: 'model-check' },
    h('div', { class: 'row' },
      h('p', { class: checkError ? 'alert alert-danger' : 'muted', role: 'status' }, checkError || line),
      h('button', { type: 'button', class: 'btn btn-sm', disabled: !k || checking, onclick: run }, checking ? '확인 중' : check ? '다시 확인' : '모델 확인')),
    check?.results?.length ? h('details', null, h('summary', '확인한 모델 보기'),
      h('ul', null, check.results.map((r) => h('li', null, h('code', r.model), ` - ${MODEL_STATUS[r.status] || r.status}`)))) : null);
}

function modelSection(save, render) {
  const k = keys.read();
  const models = settings.models;
  const check = k ? modelCheck(k.key) : null;
  const auto = settings.modelsAuto !== false;
  const setModels = (list, focusId) => { settings.models = list; save(); if (focusId) document.getElementById(focusId)?.focus(); };
  setTimeout(() => lookForNewModels(render), 0);

  // 1. 확인 상태
  const results = check?.results || [];
  const count = (st) => results.filter((x) => x.status === st).length;
  const checkLine = modelChecking ? '내 키로 쓸 수 있는 모델을 확인하는 중입니다… (모델마다 아주 짧은 시험 요청 한 번, 몇 초 걸립니다)'
    : check ? `${new Date(check.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}에 확인: 쓸 수 있음 ${count('ok') + count('limited') + count('busy')}개${count('paid') ? `, 무료 키로는 못 씀 ${count('paid')}개` : ''}`
      : k ? '아직 확인하지 않았습니다. [모델 확인]을 누르면 내 키로 쓸 수 있는 모델을 보여 줍니다.' : 'API 키를 저장하면 내 키로 쓸 수 있는 모델을 저절로 확인합니다.';
  const days = check ? Math.floor((Date.now() - check.at) / 86400000) : 0;
  const notice = !modelChecking && check && newModels.length
    ? h('div', { class: 'alert alert-warn', role: 'status' }, h('b', '지난 확인 뒤에 새 모델이 나왔습니다'), h('p', `${newModels.slice(0, 4).join(', ')}${newModels.length > 4 ? ` 외 ${newModels.length - 4}개` : ''}. [다시 확인]을 눌러 내 키로 쓸 수 있는지 살펴보세요.`))
    : !modelChecking && check && days >= STALE_DAYS
      ? h('p', { class: 'muted', id: 'model-stale-notice' }, `마지막 확인이 ${days}일 전입니다. 구글이 모델이나 무료 한도를 바꿨을 수 있으니 [다시 확인]을 눌러 주세요.`)
      : null;
  const limitsLink = h('p', { class: 'muted' }, '모델마다 1분·하루에 쓸 수 있는 횟수는 ',
    'Google AI Studio의 비율 제한 화면(aistudio.google.com의 Rate limit)',
    '에서 볼 수 있습니다. 무료 키는 한도가 0인 모델을 쓸 수 없습니다.');
  const checkBtn = h('button', { type: 'button', class: 'btn btn-sm', id: 'model-check-btn', disabled: modelChecking || !k, onclick: () => runModelCheck(render) },
    modelChecking ? '확인 중' : (check ? '다시 확인' : '모델 확인'));

  // 2. 쓰는 방식
  const modeSeg = h('div', { class: 'chips', role: 'group', 'aria-labelledby': 'model-mode-label' },
    [['auto', '자동 (권장)'], ['pick', '내가 고른 모델만']].map(([v, l]) => h('button', {
      type: 'button', class: 'chip', id: `model-mode-${v}`, 'aria-pressed': String((v === 'auto') === auto),
      onclick: () => { settings.modelsAuto = v === 'auto'; save(v === 'auto' ? '무료 한도가 큰 모델부터 자동으로 씁니다.' : '아래에서 고른 모델만 위에서부터 씁니다.'); },
    }, l)));

  // 자동: 지금 쓰는 순서 보기 (결제 필요 모델은 건너뜀)
  const order = h('ol', { class: 'model-order', id: 'model-order', 'aria-live': 'polite' });
  const showOrder = h('button', {
    type: 'button', class: 'btn btn-sm', id: 'model-order-btn',
    onclick: async (e) => {
      const key = keys.read();
      if (!key) { announce('먼저 API 키를 넣어 주세요.'); return; }
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const list = await autoModels({ apiKey: key.key, skip: skipModels(key.key) });
        order.replaceChildren(...(list.length ? list.map((m) => h('li', { class: 'num' }, m)) : [h('li', '쓸 수 있는 글쓰기 모델을 찾지 못했습니다. 고른 모델 목록을 씁니다.')]));
      } catch (err) {
        order.replaceChildren(h('li', err?.message || '모델 목록을 받지 못했습니다.'));
      } finally {
        btn.disabled = false;
      }
    },
  }, '지금 쓰는 순서 보기');

  // 고르기: 체크한 모델을 위에서부터 차례로
  const rows = modelChoices(results, models);
  const toggle = (m, on) => {
    const next = on ? [...models, m] : models.filter((x) => x !== m);
    if (!next.length) { announce('모델을 하나 이상 골라 주세요.'); render(); return; }
    setModels(next.slice(0, 8), `model-pick-${m}`);
  };
  const move = (i, d) => { const l = [...models]; [l[i], l[i + d]] = [l[i + d], l[i]]; setModels(l, `model-${d < 0 ? 'up' : 'down'}-${i + d}`); };
  const pickList = h('ul', { class: 'model-pick', 'aria-label': '쓸 모델 고르기' }, rows.map((r) => {
    const i = models.indexOf(r.model);
    return h('li', { class: `row model-item${r.checked ? ' is-on' : ''}` },
      h('label', { class: 'check', for: `model-pick-${r.model}` },
        h('input', { type: 'checkbox', id: `model-pick-${r.model}`, checked: r.checked, onchange: (e) => toggle(r.model, e.target.checked) }),
        h('span', { class: 'num' }, r.checked ? `${i + 1}. ${r.model}` : r.model)),
      h('span', { class: 'row' }, statusBadge(r.status),
        r.checked ? h('button', { type: 'button', class: 'btn btn-sm', id: `model-up-${i}`, disabled: i === 0, 'aria-label': `${r.model} 위로`, onclick: () => move(i, -1) }, '위로') : null,
        r.checked ? h('button', { type: 'button', class: 'btn btn-sm', id: `model-down-${i}`, disabled: i === models.length - 1, 'aria-label': `${r.model} 아래로`, onclick: () => move(i, 1) }, '아래로') : null));
  }));

  // 직접 넣기 (고급)
  const input = h('input', { type: 'text', id: 'model-new', autocomplete: 'off', spellcheck: 'false', placeholder: '예: gemini-2.5-flash' });
  const manual = h('details', null, h('summary', '모델 이름 직접 넣기'),
    h('div', { class: 'row' },
      h('div', { class: 'field' }, h('label', { for: 'model-new' }, '모델 이름'), input),
      h('button', {
        type: 'button', class: 'btn btn-sm',
        onclick: () => {
          const v = input.value.trim();
          if (!/^[a-z0-9][a-z0-9.\-]{2,60}$/.test(v)) { announce('모델 이름을 확인해 주세요 (예: gemini-2.5-flash).'); input.focus(); return; }
          if (models.includes(v)) { announce('이미 있는 모델입니다.'); return; }
          if (models.length >= 8) { announce('모델은 8개까지 고를 수 있습니다.'); return; }
          setModels([...models, v], 'model-new');
        },
      }, '추가하기'),
      h('button', { type: 'button', class: 'btn btn-sm', onclick: () => { setModels([...DEFAULT_MODELS], 'model-new'); announce('모델 목록을 기본값으로 되돌렸습니다.'); } }, '기본값으로')));

  const conc = h('input', {
    type: 'number', id: 'set-concurrency', min: '1', max: '10', value: String(settings.aiConcurrency),
    onchange: (e) => {
      const v = parseInt(e.target.value, 10);
      if (!Number.isFinite(v) || v < 1 || v > 10) { e.target.setAttribute('aria-invalid', 'true'); announce('1에서 10 사이로 적어 주세요.'); return; }
      e.target.removeAttribute('aria-invalid');
      settings.aiConcurrency = v; saveSettings(); announce(`AI 점검을 ${v}명씩 보냅니다.`);
    },
  });

  return h('section', { class: 'card stack', 'aria-labelledby': 'set-model-title' },
    h('h3', { id: 'set-model-title' }, 'AI 모델과 일괄 간격'),
    h('div', { class: 'row' }, h('p', { class: modelCheckError ? 'alert alert-danger' : 'muted', role: 'status', id: 'model-check-line' }, modelCheckError || checkLine), checkBtn),
    notice, limitsLink,
    h('div', { class: 'field' }, h('span', { id: 'model-mode-label' }, '쓰는 방식'), modeSeg),
    auto
      ? h('div', { class: 'stack' },
        h('p', { class: 'muted' }, `내 키로 쓸 수 있는 Gemini 모델을 받아 무료 한도가 큰 모델부터 차례로 씁니다 (lite, flash, 새 이름, pro 순서, 같은 종류면 새 버전 먼저, 한 번에 6개까지). 새 모델이 나오면 저절로 따라가고, 한도 초과, 혼잡, 35초 안에 답이 없으면 다음 모델로 넘어갑니다.${count('paid') ? ' 확인에서 무료 키로는 못 쓴다고 나온 모델은 건너뜁니다.' : ''} 목록을 받지 못하면 아래 [내가 고른 모델만]의 목록을 씁니다.`),
        h('div', { class: 'row' }, showOrder), order,
        results.length ? h('ul', { class: 'model-pick' }, results.map((r) => h('li', { class: 'row model-item' }, h('span', { class: 'num' }, r.model), statusBadge(r.status)))) : null)
      : h('div', { class: 'stack' },
        h('p', { class: 'muted' }, '체크한 모델만 위에서부터 차례로 씁니다. 한도 초과, 혼잡, 시간초과면 다음 모델로 넘어갑니다. 결제한 키라면 프로(pro) 모델도 \'쓸 수 있음\'으로 나옵니다.'),
        rows.length ? pickList : h('p', { class: 'muted' }, '확인한 모델이 없습니다. 위의 [모델 확인]을 눌러 주세요.'),
        manual),
    h('div', { class: 'field' }, h('label', { for: 'set-concurrency' }, 'AI 점검 동시에 보낼 학생 수'), conc,
      h('span', { class: 'muted' }, '점검하기 뒤 AI 점검을 이만큼 한꺼번에 보냅니다 (기본 3). 한도 초과·혼잡·시간초과로 잠시 안 된 학생은 다음 모델로 넘기고, 그래도 안 되면 20초 뒤 두 번까지 다시 합니다.')));
}
