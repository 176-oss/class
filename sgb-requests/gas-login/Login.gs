// 생기부 수정요청의 담당자 로그인 (Apps Script)
//
// 본 웹앱(gas/Code.gs)은 설치한 계정으로 돌아서, 구글이 다른 곳의 접속 계정을 알려 주지 않는다.
// 이 웹앱은 접속한 사람의 계정으로 돌아서 두 가지만 한다.
//  - 구글이 서명한 신원 확인증(ID 토큰)을 본 웹앱에 건넨다.
//  - 접속한 사람의 드라이브에 빈 저장용 시트를 만들고, 본 웹앱의 계정을 편집자로 넣는다.
// 학생 자료는 다루지 않는다. 권한도 이메일 확인과 이 앱이 만든 파일뿐이다.
// 이름이 _로 끝나지 않는 함수는 접속한 사람이 직접 부를 수 있다.

// 설치할 때 편집기에서 한 번 실행한다. 본 웹앱과 같은 계정으로, 배포하기 전에 한다.
// 이미 정해져 있으면 바꾸지 않으므로 접속한 사람이 불러도 달라지지 않는다.
function install() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('host')) props.setProperty('host', Session.getEffectiveUser().getEmail());
  const body = ScriptApp.getIdentityToken().split('.')[1];
  const claims = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(body)).getDataAsString());
  console.log('Code.gs의 LOGIN_CLIENT에 넣을 값: ' + claims.aud);
}

// ?r=방번호로 열면 새로 만들지 않고 그 방의 관리 화면으로 보낸다.
function doGet(e) {
  const page = HtmlService.createTemplateFromFile('Login');
  page.email = Session.getEffectiveUser().getEmail();
  const room = String((e && e.parameter && e.parameter.r) || '');
  page.room = /^[A-Z0-9]{12}$/.test(room) ? room : '';
  page.token = ScriptApp.getIdentityToken();
  return page.evaluate().setTitle('생기부 수정요청').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function createBook(name) {
  const title = String(name || '').trim();
  if (!title || title.length > 40) return { ok: false, message: '이름을 40자까지 적으세요.' };
  const host = PropertiesService.getScriptProperties().getProperty('host');
  if (!host) return { ok: false, message: '설치가 끝나지 않았습니다. 웹앱을 설치한 사람에게 알려 주세요.' };
  let id = '';
  try {
    id = Drive.Files.create({ name: '생기부 수정요청 - ' + title, mimeType: 'application/vnd.google-apps.spreadsheet' }, null, { fields: 'id' }).id;
    if (host !== Session.getEffectiveUser().getEmail()) {
      Drive.Permissions.create({ type: 'user', role: 'writer', emailAddress: host }, id, { sendNotificationEmail: false });
    }
  } catch (e) {
    console.error(e && e.stack ? e.stack : e);
    if (!id) return { ok: false, message: '내 드라이브에 시트를 만들지 못했습니다. 구글이 권한을 물을 때 드라이브 항목에 체크했는지 확인하고 다시 해 보세요.' };
    try { Drive.Files.update({ trashed: true }, id); } catch (e2) { console.error(e2); }
    return { ok: false, message: '시트를 웹앱과 공유하지 못했습니다. 이 계정의 학교나 회사가 바깥 공유를 막아 둔 것 같습니다. 개인 구글 계정으로 다시 해 보세요.' };
  }
  return { ok: true, book: id, name: title, token: ScriptApp.getIdentityToken() };
}
