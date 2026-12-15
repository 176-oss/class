// 참고 파일 읽기 (브라우저): 한글(hwp, hwpx), PDF, 엑셀·CSV, 워드(docx), 텍스트에서 글만 꺼낸다.
// 파일은 이 브라우저 안에서만 읽고, 꺼낸 글만 (이름을 가린 뒤) AI 요청에 들어간다.
import { hwpText, hwpxText, docxText, rowsToText, refKind, tidyRefText, RefFileError } from './core/ref-text.js';

export { RefFileError };
export const REF_ACCEPT = '.hwp,.hwpx,.pdf,.xlsx,.xls,.xlsm,.csv,.ods,.docx,.txt';
const MAX_BYTES = 20 * 1024 * 1024;

let pdfjsPromise = null;
async function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('../lib/pdfjs/pdf.min.mjs').then((m) => {
      m.GlobalWorkerOptions.workerSrc = new URL('../lib/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
      return m;
    }).catch((e) => { pdfjsPromise = null; throw e; });
  }
  return pdfjsPromise;
}

async function pdfText(u8) {
  let pdfjs;
  try { pdfjs = await loadPdfjs(); } catch { throw new RefFileError('PDF 읽기 기능을 불러오지 못했습니다. 새로고침해 주세요.'); }
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: u8, cMapUrl: new URL('../lib/pdfjs/cmaps/', import.meta.url).href, cMapPacked: true, isEvalSupported: false }).promise;
  } catch (e) {
    if (e?.name === 'PasswordException') throw new RefFileError('암호가 걸린 PDF는 읽을 수 없습니다.');
    throw new RefFileError('PDF 파일을 열지 못했습니다.');
  }
  const lines = [];
  try {
    for (let i = 1; i <= Math.min(doc.numPages, 60); i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      let line = '';
      for (const it of tc.items) {
        line += it.str || '';
        if (it.hasEOL) { lines.push(line); line = ''; }
      }
      if (line) lines.push(line);
    }
  } finally {
    doc.destroy?.();
  }
  return lines.join('\n');
}

function sheetText(u8, name) {
  const X = window.XLSX;
  if (!X?.read) throw new RefFileError('엑셀 기능을 불러오지 못했습니다. 새로고침해 주세요.');
  let wb;
  try { wb = X.read(u8, { type: 'array', codepage: 949 }); } catch { throw new RefFileError(`${name}을 읽지 못했습니다.`); }
  return wb.SheetNames.map((sn) => {
    const rows = X.utils.sheet_to_json(wb.Sheets[sn], { header: 1, raw: false, defval: '' });
    const t = rowsToText(rows);
    return t ? (wb.SheetNames.length > 1 ? `[${sn}]\n${t}` : t) : '';
  }).filter(Boolean).join('\n');
}

/**
 * 참고 파일 하나 읽기. 반환 { name, text, cut, chars } (text 는 정리하고 상한까지 자른 글)
 * 읽을 수 없으면 RefFileError (선생님께 보여 줄 말)
 */
export async function readRefFile(file) {
  const name = String(file?.name || '파일');
  const kind = refKind(name);
  if (kind === 'cell') throw new RefFileError('한셀(.cell) 파일은 읽을 수 없습니다. 한셀에서 [다른 이름으로 저장] → 엑셀(.xlsx)로 저장해 올려 주세요.');
  if (kind === 'office') throw new RefFileError('이 파일 종류는 읽을 수 없습니다. PDF로 저장해 올려 주세요.');
  if (kind === 'unknown') throw new RefFileError('한글(hwp, hwpx), PDF, 엑셀(xlsx, xls, csv), 워드(docx), 텍스트 파일만 올릴 수 있습니다.');
  if (file.size > MAX_BYTES) throw new RefFileError('20MB보다 큰 파일은 올릴 수 없습니다.');
  const u8 = new Uint8Array(await file.arrayBuffer());
  let raw = '';
  if (kind === 'hwpx') raw = await hwpxText(u8);
  else if (kind === 'hwp') {
    if (!window.XLSX?.CFB?.read) throw new RefFileError('한글 파일 읽기 기능을 불러오지 못했습니다. 새로고침해 주세요.');
    raw = await hwpText(u8, window.XLSX.CFB.read);
  } else if (kind === 'pdf') raw = await pdfText(u8);
  else if (kind === 'sheet') raw = sheetText(u8, name);
  else if (kind === 'docx') raw = await docxText(u8);
  else raw = new TextDecoder().decode(u8);
  const { text, cut } = tidyRefText(raw);
  if (!text.trim()) {
    throw new RefFileError(kind === 'pdf' ? '이 PDF에서 글자를 찾지 못했습니다. 스캔한 그림 PDF는 읽을 수 없습니다.' : '이 파일에서 글자를 찾지 못했습니다.');
  }
  return { name, text, cut, chars: text.length };
}
