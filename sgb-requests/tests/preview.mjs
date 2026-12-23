// 미리보기: node sgb-requests/tests/preview.mjs
//   알림 페이지 http://localhost:8799/#local , 웹앱만 http://localhost:8800 (입장 코드 TESTCODE, 이름 가국어)
//   학교용(담당자 로그인): node sgb-requests/tests/preview.mjs central , http://localhost:8799/#start (로그인 화면은 http://localhost:8801 , 개인 계정으로 본다)
//   시트 주인으로 보기 http://localhost:8800/?owner  담당자 코드 ADMINTEST234
// 지어낸 자료로 진짜 Code.gs를 돌린다. 끄면 자료는 사라진다.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { makeApp, makeLogin, sampleBook, seed, OWNER, idToken } from './fake-gas.mjs';

const central = process.argv[2] === 'central';
const app = makeApp(sampleBook(), central);
if (!central) {
  app.props.code = 'TESTCODE';
  app.props.adminCode = 'ADMINTEST234';
  seed(app);
}
app.url = 'https://script.google.com/macros/s/preview-preview-preview/exec';
const PAGE = 'http://localhost:8799/#start';
const file = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const shim = `<meta name="viewport" content="width=device-width, initial-scale=1"><script>
window.google = { script: { url: { getLocation(f) { f({ hash: location.hash.slice(1), parameter: Object.fromEntries(new URLSearchParams(location.search)) }); } }, history: { replace(a, values) { const q = new URLSearchParams(values); history.replaceState(null, '', location.pathname + (q.size ? '?' + q : '')); } }, get run() {
  let ok, bad;
  const run = { withSuccessHandler(f) { ok = f; return run; }, withFailureHandler(f) { bad = f; return run; },
    api(...args) { fetch('/api' + location.search, { method: 'POST', body: JSON.stringify(args) }).then((r) => r.json()).then(ok, bad); } };
  return run;
} } };
</script>`;
createServer(async (req, res) => {
  if (req.method === 'POST') {
    let body = '';
    for await (const part of req) body += part;
    app.email = !central && req.url.includes('owner') ? OWNER : '';
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(app.fn.api(...JSON.parse(body))).replaceAll('https://176-oss.github.io/class/sgb-requests/#start', PAGE));
    return;
  }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(file('gas/Index.html').replace('https://176-oss.github.io/class/sgb-requests/#start', PAGE).replace('<head>', () => '<head>' + shim));
}).listen(8800, 'localhost');
createServer((req, res) => {
  const script = req.url === '/alert.js';
  res.setHeader('content-type', (script ? 'text/javascript' : 'text/html') + '; charset=utf-8');
  res.end(file(script ? 'alert.js' : 'index.html'));
}).listen(8799, 'localhost', () => console.log('http://localhost:8799/#local'));
if (central) {
  const login = makeLogin(app);
  const VISITOR = 'someone@gmail.test';
  createServer(async (req, res) => {
    if (req.method === 'POST') {
      let body = '';
      for await (const part of req) body += part;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(login.make(VISITOR, ...JSON.parse(body))));
      return;
    }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    const room = new URL(req.url, PAGE).searchParams.get('r') || '';
    res.end(file('gas-login/Login.html').replace('<head>', () => '<head>' + shim.replace('api(...args)', 'createBook(...args)'))
      .replace(/https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec/, 'http://localhost:8800/')
      .replace('https://176-oss.github.io/class/sgb-requests/', 'http://localhost:8799/')
      .replace('<?= room ?>', JSON.stringify(room)).replace('<?= email ?>', VISITOR).replace('<?= token ?>', JSON.stringify(idToken(VISITOR))));
  }).listen(8801, 'localhost');
}
