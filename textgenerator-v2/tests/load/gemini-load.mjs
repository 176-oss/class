// Gemini 부하 시험: 교과세특 초안 요청 N개(기본 30)를 보내고 걸린 시간을 잰다.
// 이름·학번 없는 지어낸 메모만 보낸다. 키는 환경 변수 GEMINI_API_KEY 에서만 읽고 화면에 찍지 않는다.
//
// 쓰는 법 (PowerShell, textgenerator-v2 폴더에서):
//   $env:GEMINI_API_KEY = "내 키"
//   node tests/load/gemini-load.mjs                 # 30명 동시에
//   node tests/load/gemini-load.mjs --mode=batch    # 앱의 일괄 초안처럼 한 명씩, 5초 간격
//   node tests/load/gemini-load.mjs --list          # 내 키로 쓸 수 있는 모델과 앱이 쓰는 최신순 보기 (요청 1번)
//   node tests/load/gemini-load.mjs --fake          # 키 없이 가짜 응답으로 스크립트만 시험
// 선택: --n=30  --interval=5 (batch 간격 초)  --timeout=180 (한 번 기다리는 최대 초)
//       --models=a,b,c (최신순 자동 대신 이 목록)

import { callGemini, listModels, rankTextModels, AUTO_TRY } from '../../js/core/gemini.js';
import { buildPrompt, parseResponse } from '../../js/core/prompt.js';
import { DEFAULT_MODELS } from '../../js/core/model.js';
import { byteLength } from '../../js/core/bytes.js';

const arg = (name, def) => {
  const hit = process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!hit) return def;
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : true;
};
const N = Number(arg('n', 30));
const MODE = arg('mode', 'concurrent');
const INTERVAL = Number(arg('interval', 5));
const TIMEOUT_S = Number(arg('timeout', 180));
const FAKE = !!arg('fake', false);
const MANUAL = arg('models', '') ? String(arg('models')).split(',').map((s) => s.trim()).filter(Boolean) : null;
const MODELS = MANUAL || DEFAULT_MODELS; // 앱처럼 최신순 자동, 목록을 못 받을 때만 이것
const LIST = !!arg('list', false);
const APP_TIMEOUT_S = 60; // 지금 앱이 한 모델을 기다리는 시간

const apiKey = FAKE ? 'FAKE' : (process.env.GEMINI_API_KEY || '').trim();
if (!apiKey) {
  console.error('GEMINI_API_KEY 가 없습니다. PowerShell 에서 $env:GEMINI_API_KEY = "키" 를 먼저 실행하세요. (키 없이 시험: --fake)');
  process.exit(1);
}

// 지어낸 메모 (실제 학생 아님)
const ACTS = [
  '산화 환원 실험에서 모둠장을 맡아 실험 순서를 정리하고 역할을 나눔',
  '자유 낙하 실험 영상을 프레임 단위로 분석해 가속도를 구하고 오차 원인을 찾음',
  '생태계 먹이 그물 모형을 만들고 한 종이 사라질 때의 변화를 발표함',
  '지구 온난화 자료를 그래프로 그리고 해수면 변화와 연결해 설명함',
  '전기 회로 실험에서 저항 연결 방식에 따른 전류 변화를 표로 정리함',
  '세포 관찰 실험에서 현미경 배율을 바꿔 가며 그린 관찰 기록이 꼼꼼함',
];
const ATTS = [
  '처음에는 발표를 어려워했으나 2학기에는 스스로 손을 들어 질문함',
  '모르는 내용을 친구에게 설명하며 함께 해결하려 함',
  '실험 결과가 예상과 다를 때 다시 측정해 원인을 확인함',
  '보고서 마감을 지키고 피드백을 반영해 고쳐 냄',
  '수업 시간에 산만할 때가 있었으나 실험 활동에는 적극적으로 참여함',
];
const memoOf = (i) => `${ACTS[i % ACTS.length]}. ${ATTS[(i * 7) % ATTS.length]}. ${i % 3 === 0 ? '탐구 질문을 스스로 만들어 추가 자료를 찾아봄.' : ''}`.trim();

const promptOf = (i) => buildPrompt({
  area: 'subject', subject: '통합과학', achievement: '[10통과05-01] 물질의 산화와 환원을 설명할 수 있다.',
  memo: memoOf(i), traits: ['탐구력', '협업'], length: 'standard', limit: 1500, count: 3,
});

// --fake: 1~40초(시간을 1/20로 줄여 0.05~2초) 걸리고 가끔 429 를 내는 가짜 서버
function fakeFetch() {
  let n = 0;
  return async (url, init) => {
    n += 1;
    if (init?.method === 'GET') return new Response(JSON.stringify({ models: MODELS.map((m) => ({ name: `models/${m}`, supportedGenerationMethods: ['generateContent'] })) }), { status: 200 });
    const ms = (1000 + Math.random() * 39000) / 20;
    await new Promise((r, j) => { const t = setTimeout(r, ms); init?.signal?.addEventListener('abort', () => { clearTimeout(t); j(new Error('aborted')); }); });
    if (n % 7 === 0) return new Response('{"error":{"status":"RESOURCE_EXHAUSTED","message":"GenerateRequestsPerMinute"}}', { status: 429 });
    const drafts = ['산화 환원 실험에서 모둠의 역할을 나누고 실험 순서를 정리함.', '자료를 그래프로 정리해 설명함.', '탐구 질문을 스스로 만듦.'];
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ drafts }) }] }, finishReason: 'STOP' }] }), { status: 200 });
  };
}
const fetchImpl = FAKE ? fakeFetch() : globalThis.fetch;

if (LIST) {
  const names = await listModels({ apiKey, fetchImpl });
  const ranked = rankTextModels(names);
  console.log(`내 키로 generateContent 를 쓸 수 있는 모델 ${names.length}개:`);
  console.log('  ' + [...names].sort().join('\n  '));
  console.log(`\n앱이 쓰는 최신순 (앞의 ${AUTO_TRY}개를 차례로 시도):`);
  ranked.forEach((m, i) => console.log(`  ${String(i + 1).padStart(2)}. ${m}${i < AUTO_TRY ? '' : '  (시도 안 함)'}`));
  process.exit(0);
}

async function one(i, t0) {
  const start = Date.now();
  try {
    const out = await callGemini({ models: MODELS, latest: !MANUAL, apiKey, prompt: promptOf(i), fetchImpl, timeoutMs: TIMEOUT_S * 1000 });
    const parsed = parseResponse(out.text);
    const bytes = parsed.drafts.map((d) => byteLength(d));
    return { i, ok: true, model: out.model, ms: Date.now() - start, at: start - t0, drafts: parsed.drafts.length, bytes };
  } catch (e) {
    return { i, ok: false, kind: e?.kind || 'unknown', model: e?.model, ms: Date.now() - start, at: start - t0, detail: String(e?.message || e).slice(0, 160) };
  }
}

const sec = (ms) => (ms / 1000).toFixed(1);
const pct = (arr, p) => arr.length ? arr[Math.min(arr.length - 1, Math.floor(arr.length * p))] : 0;

console.log(`모드 ${MODE === 'batch' ? `한 명씩 (간격 ${INTERVAL}초)` : '동시에'} · ${N}명 · 모델 ${MANUAL ? MANUAL.join(' > ') : '최신순 자동 (앱과 같음)'} · 최대 대기 ${TIMEOUT_S}초${FAKE ? ' · 가짜 응답' : ''}`);
const t0 = Date.now();
let results = [];
if (MODE === 'batch') {
  for (let i = 0; i < N; i++) {
    const r = await one(i, t0);
    results.push(r);
    console.log(`${String(i + 1).padStart(2)}번 ${r.ok ? `성공 ${sec(r.ms)}초 ${r.model}` : `실패(${r.kind}) ${sec(r.ms)}초 ${r.model || ''}`}`);
    if (i < N - 1) await new Promise((res) => setTimeout(res, INTERVAL * 1000));
  }
} else {
  results = await Promise.all(Array.from({ length: N }, (_, i) => one(i, t0).then((r) => {
    console.log(`${String(i + 1).padStart(2)}번 ${r.ok ? `성공 ${sec(r.ms)}초 ${r.model}` : `실패(${r.kind}) ${sec(r.ms)}초 ${r.model || ''}`}`);
    return r;
  })));
}
const wall = Date.now() - t0;

const ok = results.filter((r) => r.ok);
const times = ok.map((r) => r.ms).sort((a, b) => a - b);
const over = ok.filter((r) => r.ms > APP_TIMEOUT_S * 1000).length;
const byKind = {};
for (const r of results.filter((x) => !x.ok)) byKind[r.kind] = (byKind[r.kind] || 0) + 1;
const byModel = {};
for (const r of ok) byModel[r.model] = (byModel[r.model] || 0) + 1;

console.log('\n===== 결과 =====');
console.log(`전체 걸린 시간: ${sec(wall)}초`);
console.log(`성공 ${ok.length}/${N}명, 실패 ${N - ok.length}명 ${Object.keys(byKind).length ? JSON.stringify(byKind) : ''}`);
if (times.length) {
  console.log(`한 명 응답 시간: 가장 빠름 ${sec(times[0])}초 · 가운데 ${sec(pct(times, 0.5))}초 · 90% ${sec(pct(times, 0.9))}초 · 가장 느림 ${sec(times[times.length - 1])}초`);
  console.log(`앱의 60초 제한을 넘은 성공: ${over}명 (앱에서는 이 학생들이 다음 모델로 넘어감)`);
}
console.log(`성공한 모델: ${JSON.stringify(byModel)}`);
const fails = results.filter((r) => !r.ok).slice(0, 5);
if (fails.length) console.log('실패 예시:\n' + fails.map((r) => `  ${r.i + 1}번 ${r.kind} ${r.model || ''}: ${r.detail}`).join('\n'));
