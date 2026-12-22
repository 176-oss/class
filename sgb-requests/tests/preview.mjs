// 미리보기: node sgb-requests/tests/preview.mjs
//   알림 페이지 http://localhost:8799/#local , 웹앱만 http://localhost:8800 (입장 코드 TESTCODE, 이름 가국어)
// 지어낸 자료로 진짜 Code.gs를 돌린다. 끄면 자료는 사라진다.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { makeApp } from './fake-gas.mjs';

const app = makeApp();
app.props.code = 'TESTCODE';
app.fn.menuSetup();
const file = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const shim = `<meta name="viewport" content="width=device-width, initial-scale=1"><script>
window.google = { script: { get run() {
  let ok, bad;
  const run = { withSuccessHandler(f) { ok = f; return run; }, withFailureHandler(f) { bad = f; return run; },
    api(...args) { fetch('/api', { method: 'POST', body: JSON.stringify(args) }).then((r) => r.json()).then(ok, bad); } };
  return run;
} } };
</script>`;
createServer(async (req, res) => {
  if (req.method === 'POST') {
    let body = '';
    for await (const part of req) body += part;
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
