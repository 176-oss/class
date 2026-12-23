// 미리보기: node sgb-requests/tests/preview.mjs
//   알림 페이지 http://localhost:8799/#local , 웹앱만 http://localhost:8800 (입장 코드 TESTCODE, 이름 가국어)
//   학교용(담당자로 시작하기): node sgb-requests/tests/preview.mjs central , http://localhost:8799/#start (?owner 없이도 담당자 계정으로 본다)
//   시트 주인으로 보기 http://localhost:8800/?owner  담당자 코드 ADMINTEST234
// 지어낸 자료로 진짜 Code.gs를 돌린다. 끄면 자료는 사라진다.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { makeApp, sampleBook, seed, OWNER } from './fake-gas.mjs';

const central = process.argv[2] === 'central';
const app = makeApp(sampleBook(), central);
if (!central) {
  app.props.code = 'TESTCODE';
  app.props.adminCode = 'ADMINTEST234';
  seed(app);
}
app.url = 'https://script.google.com/macros/s/preview-preview-preview/exec';
const file = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const shim = `<meta name="viewport" content="width=device-width, initial-scale=1"><script>
window.google = { script: { url: { getLocation(f) { f({ parameter: Object.fromEntries(new URLSearchParams(location.search)) }); } }, get run() {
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
    app.email = req.url.includes('nobody') ? '' : central || req.url.includes('owner') ? OWNER : '';
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(app.fn.api(...JSON.parse(body))));
    return;
  }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(file('gas/Index.html').replace('<head>', () => '<head>' + shim));
}).listen(8800, 'localhost');
createServer((req, res) => {
  const script = req.url === '/alert.js';
  res.setHeader('content-type', (script ? 'text/javascript' : 'text/html') + '; charset=utf-8');
  res.end(file(script ? 'alert.js' : 'index.html'));
}).listen(8799, 'localhost', () => console.log('http://localhost:8799/#local'));
