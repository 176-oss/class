// 설정: 학교급 기본값, 영역별 한도, 학교 이름·별칭·축제명, 금지 목록 보기.
import { h } from './dom.js';
import { S, settings, saveSettings, recheck } from './state.js';
import { areasFor } from '../rules/areas.js';
import { FORBIDDEN } from '../rules/check.js';
import { announce } from './ui.js';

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
            h('td', null, e.basis[school]), h('td', null, e.desc)))))))));
}
