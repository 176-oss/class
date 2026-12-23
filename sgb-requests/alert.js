// 알림 페이지: 웹앱(Apps Script)을 안에 띄우고, 웹앱이 알려 주는 건수로 윈도우 알림·탭 깜빡임·작은 창을 보여 준다.
// 이 페이지는 건수만 받는다. 학생 이름과 내용은 안쪽 웹앱에만 있고 여기서는 읽을 수 없다.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const KEY = 'sgb.requests.app';
  const TITLE = '생기부 수정요청';
  const LOCAL = location.hostname === 'localhost';
  // 학교용 웹앱의 배포 번호. 비어 있으면 [담당자로 시작하기]를 보이지 않는다.
  const CENTRAL = LOCAL ? 'local' : 'AKfycbzv_elf4Se-ht7_DHy8CaimGpEKzoPKIWos59C0iBzbUBrsMUpm9nHN0LTZdOQ3DfPHFw';
  const state = { app: '', open: null, fresh: 0, signedIn: false, heard: 0, frame: null, inner: null, pip: null, on: false, login: false, asked: false };

  // ---------- 웹앱 주소 ----------
  // 저장하는 것은 배포 번호(와 학교 도메인)뿐이고 주소는 여기서 만든다. 그래서 구글 Apps Script가 아닌 주소는 열리지 않는다.
  function parse(text) {
    const t = String(text || '').trim();
    if (LOCAL && /^#?local(\/[A-Z0-9]{12})?$/.test(t)) return t.replace('#', '');
    const url = /^https:\/\/script\.google\.com\/(?:a\/macros\/([\w.-]+)|a\/([\w.-]+)\/macros|macros)\/s\/([\w-]{20,})\/exec(?:\?r=([A-Z0-9]{12})$)?/.exec(t);
    if (url) return url[3] + (url[1] || url[2] ? '@' + (url[1] || url[2]) : '') + (url[4] ? '/' + url[4] : '');
    const hash = /^(?:https:\/\/176-oss\.github\.io\/class\/sgb-requests\/(?:index\.html)?)?#([\w-]{20,}(?:@[\w.-]+)?(?:\/[A-Z0-9]{12})?)$/.exec(t);
    return hash ? hash[1] : '';
  }
  function address(app) {
    const [place, room] = app.split('/');
    const query = room ? '?r=' + room : '';
    if (place === 'local') return 'http://localhost:8800/' + query;
    const [id, domain] = place.split('@');
    return 'https://script.google.com/' + (domain ? 'a/macros/' + domain : 'macros') + '/s/' + id + '/exec' + query;
  }
  // 휴대폰에서는 웹앱으로 바로 보낸다. 아이폰은 다른 페이지 안에 띄운 구글 화면의 로그인을 막고, 이 페이지의 윈도우 알림도 쓸 수 없다.
  const ua = navigator.userAgent;
  const PHONE = /Android|iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1); // 아이패드는 맥이라고 알린다
  const KAKAO = /KAKAOTALK/i.test(ua);
  function openOnPhone(app) {
    if (!KAKAO) { location.replace(address(app)); return; }
    // 카카오톡 안의 브라우저에서는 구글 로그인이 막혀서 휴대폰의 기본 브라우저로 연다.
    const outside = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(location.origin + location.pathname + '#' + app);
    $('setup').hidden = true;
    $('bar').hidden = false;
    $('status').textContent = '카카오톡 안에서는 구글 로그인이 되지 않습니다. 크롬이나 사파리에서 여세요.';
    $('direct').textContent = '다른 브라우저로 열기';
    $('direct').href = outside;
    $('direct').removeAttribute('target');
    $('direct').hidden = false;
    location.href = outside;
  }
  function saved() { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } }
  function save(app) { try { localStorage.setItem(KEY, app); } catch { /* 저장이 막힌 브라우저 */ } }

  function start() {
    $('begin').hidden = !CENTRAL;
    if (CENTRAL && location.hash === '#start') { open(CENTRAL); return; }
    const given = parse(location.hash);
    let app = saved();
    if (given && given !== app && (!app || confirm('지금까지 쓰던 것과 다른 수정요청 주소입니다. 새 주소로 바꿀까요?'))) { app = given; save(app); }
    if (!app) { $('setup').hidden = false; $('address').focus(); return; }
    open(app);
  }
  function open(app) {
    if (PHONE) { openOnPhone(app); return; }
    state.app = app;
    $('setup').hidden = true;
    $('bar').hidden = false;
    $('direct').href = address(app);
    state.frame = document.createElement('iframe');
    state.frame.title = TITLE;
    state.frame.src = address(app);
    document.body.append(state.frame);
    state.heard = Date.now();
    clock();
    render();
  }
  // 구글에 로그인하지 않은 브라우저에서는 안쪽 틀에 '오류 401'이 나온다. 구글이 틀 안에서는 로그인 화면을 보여 주지 않기 때문이다.
  // 새 탭에서 로그인하고 이 탭으로 돌아오면 안쪽 웹앱을 다시 연다. 웹앱 주소로 보내면 똑같이 생긴 화면이 새 탭에 열려서
  // 알림이 오지 않는 그 탭을 쓰게 되므로, 로그인한 뒤에는 구글 첫 화면이 나오게 한다.
  const LOGIN = 'https://accounts.google.com/ServiceLogin?continue=' + encodeURIComponent('https://www.google.com/');
  $('direct').addEventListener('click', () => { state.login = true; });
  function retry() {
    if (!state.login || state.inner || !state.frame || document.visibilityState !== 'visible') return;
    state.login = false;
    state.heard = Date.now();
    state.frame.src = address(state.app);
    render();
  }
  window.addEventListener('focus', retry);
  document.addEventListener('visibilitychange', retry);
  $('setup').addEventListener('submit', (e) => {
    e.preventDefault();
    const app = parse($('address').value);
    $('setupError').hidden = !!app;
    $('setupError').textContent = app ? '' : '수정요청 주소가 아닙니다. 안내받은 주소 전체를 붙여넣으세요.';
    if (app) { save(app); open(app); }
  });

  // ---------- 웹앱이 보내는 건수 ----------
  function fromFrame(e) {
    const okOrigin = /^https:\/\/[\w-]+\.googleusercontent\.com$/.test(e.origin) || (LOCAL && e.origin === 'http://localhost:8800');
    if (!okOrigin || !state.frame) return false;
    // Apps Script는 화면을 여러 겹의 틀 안에 넣는다. 위로 올라가며 우리가 띄운 틀에서 온 것인지 본다.
    for (let w = e.source, i = 0; w && i < 6; i++) {
      if (w === state.frame.contentWindow) return true;
      if (w === w.parent) return false;
      w = w.parent;
    }
    return false;
  }
  const whole = (n) => (Number.isInteger(n) && n >= 0 && n < 100000 ? n : 0);
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || d.source !== 'sgb-requests' || !fromFrame(e)) return;
    state.inner = { window: e.source, origin: e.origin };
    state.heard = Date.now();
    if (d.type === 'room') { // 담당자가 방을 만들거나 골랐다. 새로고침해도 그 방이 열리게 한다.
      if (!/^[A-Z0-9]{12}$/.test(d.room)) return;
      state.app = state.app.split('/')[0] + '/' + d.room;
      history.replaceState(null, '', '#' + state.app);
      if (!saved()) save(state.app);
      return;
    }
    state.signedIn = d.type === 'count';
    if (d.type === 'count') {
      state.open = whole(d.open);
      const fresh = whole(d.fresh);
      if (!state.open) state.fresh = 0;
      if (fresh) { state.fresh += fresh; if (!watching()) announce(); else state.fresh = 0; }
    } else {
      state.open = null;
      state.fresh = 0;
    }
    render();
  });

  // ---------- 알리기 ----------
  const watching = () => document.visibilityState === 'visible' && document.hasFocus();
  const permission = () => ('Notification' in window ? Notification.permission : 'unsupported');
  let shown = null;
  function announce() {
    if (permission() !== 'granted') return;
    try {
      shown = new Notification('새 생기부 수정 요청 ' + state.fresh + '건', {
        body: '고칠 요청은 모두 ' + state.open + '건입니다. 누르면 열립니다.',
        tag: 'sgb-requests', renotify: true, requireInteraction: true, icon: draw(state.open, true),
      });
      shown.onclick = () => { window.focus(); shown.close(); };
    } catch { /* 휴대폰 브라우저는 이 방식의 알림을 지원하지 않는다. 탭 제목으로만 알린다 */ }
  }
  function seen() {
    if (!state.fresh || !watching()) return;
    state.fresh = 0;
    if (shown) shown.close();
    render();
  }
  window.addEventListener('focus', seen);
  document.addEventListener('visibilitychange', seen);
  $('allow').addEventListener('click', async () => {
    state.asked = true;
    render();
    const answer = await Notification.requestPermission();
    render();
    if (answer === 'granted') new Notification('알림을 켰습니다', { body: '새 수정 요청이 오면 이렇게 알려 드립니다.', tag: 'sgb-requests', icon: draw(null, false) });
  });

  // 가려진 탭에서는 타이머가 1분에 한 번까지 느려진다. 워커의 타이머는 느려지지 않으므로 그것으로 깜빡이고 새로 확인한다.
  function clock() {
    let n = 0;
    const tick = () => {
      n += 1;
      if (state.fresh) { state.on = !state.on; paint(); } else if (state.on) { state.on = false; paint(); }
      if (n % 60 === 0 && state.inner && state.signedIn) state.inner.window.postMessage('sgb-requests:poll', state.inner.origin);
      if (n % 4 === 0) render();
    };
    try {
      const worker = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 1000)'], { type: 'text/javascript' })));
      worker.onmessage = tick;
    } catch { setInterval(tick, 1000); }
  }

  // ---------- 그리기 ----------
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  function draw(count, bright) {
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, 64, 64);
    c.fillStyle = bright ? '#B42318' : '#6B4410';
    c.beginPath(); c.roundRect(0, 0, 64, 64, 14); c.fill();
    c.fillStyle = '#fff';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    const text = count === null ? '생' : count > 99 ? '99' : String(count);
    c.font = '600 ' + (text.length > 1 ? 40 : 46) + 'px sans-serif';
    c.fillText(text, 32, 35);
    return canvas.toDataURL();
  }
  let painted = '';
  function paint() {
    const count = state.open ? '(' + state.open + ') ' : '';
    const title = state.on ? '● 새 요청 ' + state.fresh + '건' : count + TITLE;
    if (document.title !== title) document.title = title;
    const key = state.open + '/' + state.on;
    if (key !== painted) { painted = key; $('icon').href = draw(state.open, state.on); }
    if (state.pip) state.pip.document.body.classList.toggle('on', state.on);
  }
  function lost() { return Date.now() - state.heard > (state.inner ? 300000 : 8000); }
  function render() {
    if (!state.app) return;
    const p = permission();
    const bad = lost();
    const text = bad
      ? (state.inner ? '5분 넘게 새 요청을 확인하지 못했습니다. 이 탭을 새로고침하세요.' : '오류 401이 나오거나 열리지 않으면 구글에 로그인하세요. 로그인한 뒤 이 탭으로 돌아오면 다시 열립니다.')
      : state.app === CENTRAL ? '담당자가 처음 시작하는 화면입니다.' : !state.signedIn ? '이름과 입장 코드를 넣으면 새 요청을 알려 드립니다.'
        : p === 'granted' ? '알림이 켜져 있습니다. 이 탭을 닫으면 알림도 멈춥니다.'
          : p === 'denied' ? '알림이 차단되어 있습니다. 주소창 왼쪽 아이콘을 눌러 알림을 허용하세요.'
            : p === 'default' && state.asked ? '허용을 묻는 창이 안 보이면 주소창의 종 아이콘을 눌러 알림을 허용하세요.'
              : p === 'default' ? '알림을 켜면 다른 창을 보고 있어도 새 요청을 알 수 있습니다.' : '이 브라우저에서는 탭 제목으로만 알려 드립니다.';
    if ($('status').textContent !== text) $('status').textContent = text;
    $('status').classList.toggle('bad', bad || (state.signedIn && p === 'denied'));
    $('direct').hidden = !bad;
    $('direct').textContent = state.inner ? '새 탭에서 열기' : '구글 로그인';
    $('direct').href = state.inner ? address(state.app) : LOGIN;
    $('allow').hidden = p !== 'default' || (bad && !state.inner);
    $('mini').hidden = !('documentPictureInPicture' in window) || !state.signedIn || !!state.pip;
    paint();
    if (state.pip) {
      const d = state.pip.document;
      d.getElementById('n').textContent = bad ? '확인 안 됨' : state.open === null ? '로그인 필요' : state.open + '건';
      d.getElementById('f').textContent = state.fresh ? '새 요청 ' + state.fresh + '건' : '고칠 요청';
    }
  }

  // ---------- 항상 위에 있는 작은 창 ----------
  $('mini').addEventListener('click', async () => {
    let pip;
    try { pip = await documentPictureInPicture.requestWindow({ width: 240, height: 160 }); } catch { return; }
    const d = pip.document;
    d.documentElement.lang = 'ko';
    d.title = TITLE;
    const style = d.createElement('style');
    style.textContent = "body{margin:0;height:100vh;overflow:hidden;display:flex;font:14px/1.3 'IBM Plex Sans KR','Malgun Gothic',sans-serif}"
      + 'button{flex:1;border:0;background:#F7F5F1;color:#2E2418;font:inherit;cursor:pointer;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px}'
      + 'button:focus-visible{outline:3px solid #6B4410;outline-offset:-3px}#n{font-size:32px;font-weight:500}#f{color:#6E604E}small{color:#6E604E;font-size:12px}'
      + '.on button{background:#B42318;color:#fff}.on #f,.on small{color:#fff}';
    d.head.append(style);
    const button = d.createElement('button');
    [['span', 'f', ''], ['span', 'n', ''], ['small', '', '눌러서 열기']].forEach(([tag, id, text]) => {
      const node = d.createElement(tag);
      if (id) node.id = id;
      node.textContent = text;
      button.append(node);
    });
    button.addEventListener('click', () => window.focus());
    d.body.append(button);
    state.pip = pip;
    pip.addEventListener('pagehide', () => { state.pip = null; render(); });
    render();
  });

  window.addEventListener('hashchange', () => { if (location.hash === '#start' || (parse(location.hash) && parse(location.hash) !== state.app)) location.reload(); });
  start();
})();
