// 설정: 학교급 기본값, 영역별 한도, 학교 이름·별칭·축제명, 금지 목록 보기, AI 사용·키·모델.
import { h } from './dom.js';
import { S, settings, saveSettings, keys, recheck, schoolYear, modelCheck, saveModelCheck } from './state.js';
import { areasFor } from '../rules/areas.js';
import { FORBIDDEN } from '../rules/check.js';
import { maskKey } from '../shared/key-store.js';
import { validModel, DEFAULT_MODELS, probeModels } from './ai.js';
import { announce, confirmBox } from './ui.js';

let keyFormOpen = false;
let keyNote = '';

// 모델 확인: 작성 도우미와 같은 방법, 결과는 함께 쓰는 자리에 (같은 키면 작성 도우미에서 확인한 결과도 보임)
let checking = false;
let checkError = '';
const MODEL_STATUS = { ok: '쓸 수 있음', paid: '결제 필요 (무료 키로는 못 씀, 자동 고르기에서 뺌)', limited: '오늘 한도를 다 씀', busy: '혼잡해서 확인 못 함', error: '확인 못 함' };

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

    aiSection(save, render));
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
  const done = (msg) => { keyFormOpen = false; keyNote = msg; render(); announce(msg); };
  const bad = 'API 키 모양이 아닙니다. 공백 없이 30~100자로 된 키를 붙여넣으세요.';
  return h('section', { class: 'card stack', 'aria-labelledby': 'st-ai' },
    h('h3', { id: 'st-ai' }, 'AI 점검 키와 모델'),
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
    h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'models-auto', checked: settings.modelsAuto, onchange: (e) => { settings.modelsAuto = e.target.checked; save(settings.modelsAuto ? '모델을 자동으로 고릅니다.' : '아래 모델 목록을 씁니다.'); } }),
      '모델 자동 고르기 (작성 도우미처럼 내 키로 쓸 수 있는 모델을 많이 쓸 수 있는 순서(lite 먼저)로 씀)'),
    modelCheckBox(render),
    h('div', { class: 'field' }, h('label', { for: 'models' }, settings.modelsAuto ? '모델 (자동 고르기가 켜져 있으면 모델 목록을 받지 못했을 때만 씀)' : '모델 (한 줄에 하나, 위에서부터 쓰고 한도 초과·혼잡이면 다음 모델)'),
      h('textarea', { id: 'models', value: settings.models.join('\n'), onchange: (e) => {
        const m = e.target.value.split('\n').map((s) => s.trim()).filter(validModel).slice(0, 8);
        settings.models = m.length ? m : [...DEFAULT_MODELS];
        save('모델 목록을 저장했습니다.');
      } })),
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
