// 참고 파일에서 글만 꺼내기 (순수 로직): 한글 hwpx(압축 파일 안의 XML), 한글 hwp(문단 기록), 글 정리.
// 압축 풀기는 브라우저와 Node 모두 있는 DecompressionStream('deflate-raw')를 쓴다.

/** 한 파일에서 꺼내 쓰는 글자 수 상한 (AI에 보내는 양을 줄인다) */
export const REF_MAX_CHARS = 6000;
/** 한 번에 보내는 참고 자료 전체 상한 */
export const REF_TOTAL_MAX = 12000;

export class RefFileError extends Error {
  constructor(message) { super(message); this.name = 'RefFileError'; }
}

/**
 * raw deflate 풀기. 한글(hwp) 본문처럼 압축 끝 뒤에 남는 바이트가 있어도,
 * 그때까지 풀린 내용을 돌려준다 (브라우저는 이런 경우 오류를 낸다)
 */
export async function inflateRaw(u8) {
  const reader = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
    }
  } catch (err) {
    if (!total) throw err;
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

const u16 = (b, i) => b[i] | (b[i + 1] << 8);
const u32 = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

/**
 * zip 안의 파일 목록과 꺼내기. 반환 { names, read(name) -> Promise<Uint8Array> }
 * (hwpx, xlsx 같은 zip 파일. 암호 걸린 zip 은 지원하지 않음)
 */
export function openZip(u8) {
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (u32(u8, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new RefFileError('압축 파일 구조를 읽지 못했습니다.');
  const count = u16(u8, eocd + 10);
  let p = u32(u8, eocd + 16);
  const entries = new Map();
  const dec = new TextDecoder();
  for (let k = 0; k < count && p + 46 <= u8.length; k++) {
    if (u32(u8, p) !== 0x02014b50) break;
    const method = u16(u8, p + 10);
    const csize = u32(u8, p + 20);
    const nlen = u16(u8, p + 28);
    const xlen = u16(u8, p + 30);
    const clen = u16(u8, p + 32);
    const local = u32(u8, p + 42);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
    entries.set(name, { method, csize, local });
    p += 46 + nlen + xlen + clen;
  }
  return {
    names: [...entries.keys()],
    async read(name) {
      const e = entries.get(name);
      if (!e) return null;
      const start = e.local + 30 + u16(u8, e.local + 26) + u16(u8, e.local + 28);
      const data = u8.subarray(start, start + e.csize);
      if (e.method === 0) return data;
      if (e.method === 8) return inflateRaw(data);
      throw new RefFileError('지원하지 않는 압축 방식입니다.');
    },
  };
}

const decodeXml = (s) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&amp;/g, '&');

/** hwpx 본문 XML(section*.xml) 에서 문단 글자만 (문단마다 한 줄) */
export function hwpxSectionText(xml) {
  const out = [];
  for (const para of String(xml).split(/<\/hp:p>/)) {
    const parts = [];
    const re = /<hp:t(?:\s[^>]*)?>([\s\S]*?)<\/hp:t>/g;
    let m;
    while ((m = re.exec(para))) parts.push(decodeXml(m[1].replace(/<[^>]+>/g, '')));
    const line = parts.join('');
    if (line.trim()) out.push(line);
  }
  return out.join('\n');
}

/** hwpx 파일(zip) 전체 글 */
export async function hwpxText(u8) {
  const zip = openZip(u8);
  const sections = zip.names.filter((n) => /^Contents\/section\d+\.xml$/i.test(n))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/i)[1]) - Number(b.match(/(\d+)\.xml$/i)[1]));
  if (!sections.length) throw new RefFileError('한글(hwpx) 본문을 찾지 못했습니다.');
  const dec = new TextDecoder();
  const texts = [];
  for (const s of sections) texts.push(hwpxSectionText(dec.decode(await zip.read(s))));
  return texts.join('\n');
}

// hwp 문단 글자 안의 조절 문자: 0, 10, 13, 24~31 은 1글자, 나머지 32 미만은 8글자(16바이트)를 차지한다
const SINGLE_CTRL = new Set([0, 10, 13, 24, 25, 26, 27, 28, 29, 30, 31]);
const HWPTAG_PARA_TEXT = 67;

/** docx(워드) 파일 전체 글 */
export async function docxText(u8) {
  const zip = openZip(u8);
  const doc = await zip.read('word/document.xml');
  if (!doc) throw new RefFileError('워드(docx) 본문을 찾지 못했습니다.');
  const xml = new TextDecoder().decode(doc);
  return xml.split(/<\/w:p>/).map((p) => {
    const parts = [];
    const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g;
    let m;
    while ((m = re.exec(p))) parts.push(decodeXml(m[1]));
    return parts.join('');
  }).filter((l) => l.trim()).join('\n');
}

/** hwp 본문 구역(압축을 푼 BodyText/SectionN) 기록에서 문단 글자만 */
export function hwpSectionText(u8) {
  const out = [];
  let p = 0;
  while (p + 4 <= u8.length) {
    const head = u32(u8, p);
    const tag = head & 0x3ff;
    let size = (head >>> 20) & 0xfff;
    p += 4;
    if (size === 0xfff) { size = u32(u8, p); p += 4; }
    if (tag === HWPTAG_PARA_TEXT) {
      let s = '';
      const end = Math.min(p + size, u8.length);
      for (let i = p; i + 1 < end;) {
        const c = u16(u8, i);
        if (c < 32) {
          if (c === 10 || c === 13) s += '\n';
          else if (c === 9) s += ' ';
          i += SINGLE_CTRL.has(c) ? 2 : 16;
          continue;
        }
        s += String.fromCharCode(c);
        i += 2;
      }
      if (s.trim()) out.push(s.replace(/\n+$/, ''));
    }
    p += size;
  }
  return out.join('\n');
}

/**
 * hwp(옛 한글) 파일 전체 글. cfbRead 는 OLE 복합 파일을 읽는 함수(SheetJS 의 XLSX.CFB.read)
 * 반환 텍스트. 암호·배포용 문서는 RefFileError
 */
export async function hwpText(u8, cfbRead) {
  let cfb;
  try { cfb = cfbRead(u8, { type: 'array' }); } catch { throw new RefFileError('한글(hwp) 파일을 열지 못했습니다.'); }
  const files = cfb.FileIndex || [];
  const paths = cfb.FullPaths || [];
  const find = (re) => files.map((f, i) => ({ f, path: paths[i] || f.name })).filter((x) => re.test(x.path));
  const header = find(/FileHeader$/)[0]?.f?.content;
  if (!header) throw new RefFileError('한글(hwp) 파일이 아닙니다.');
  const hb = Uint8Array.from(header);
  const flags = u32(hb, 36);
  if (flags & 0x2) throw new RefFileError('암호가 걸린 한글 문서는 읽을 수 없습니다. 암호를 풀고 저장해 올려 주세요.');
  if (flags & 0x4) throw new RefFileError('배포용 한글 문서는 읽을 수 없습니다. 일반 문서나 PDF로 저장해 올려 주세요.');
  const compressed = !!(flags & 0x1);
  const sections = find(/BodyText\/Section\d+$/)
    .sort((a, b) => Number(a.path.match(/(\d+)$/)[1]) - Number(b.path.match(/(\d+)$/)[1]));
  if (!sections.length) throw new RefFileError('한글(hwp) 본문을 찾지 못했습니다.');
  const texts = [];
  for (const s of sections) {
    const raw = Uint8Array.from(s.f.content || []);
    texts.push(hwpSectionText(compressed ? await inflateRaw(raw) : raw));
  }
  return texts.join('\n');
}

/** 꺼낸 글 정리: 빈 줄·공백 줄이기, 같은 줄 되풀이 빼기, 상한까지 자르기 */
export function tidyRefText(text, max = REF_MAX_CHARS) {
  const lines = [];
  let last = '';
  for (const raw of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/[\u0000-\u0008\u000b-\u001f\u007f﻿]/g, '').replace(/[ \t 　]+/g, ' ').trim();
    if (!line || line === last) continue;
    lines.push(line);
    last = line;
  }
  const all = lines.join('\n');
  if (all.length <= max) return { text: all, cut: false };
  return { text: `${all.slice(0, max).replace(/\s+\S*$/, '')}`, cut: true };
}

/** 표(시트 행 배열)를 글로: 칸은 ' | ' 로, 빈 행은 뺀다 */
export function rowsToText(rows) {
  return (Array.isArray(rows) ? rows : [])
    .map((r) => (Array.isArray(r) ? r : []).map((c) => String(c ?? '').trim()).filter(Boolean).join(' | '))
    .filter(Boolean).join('\n');
}

/** 파일 이름의 확장자로 종류 */
export function refKind(name) {
  const ext = String(name ?? '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '';
  if (ext === 'hwpx') return 'hwpx';
  if (ext === 'hwp') return 'hwp';
  if (ext === 'pdf') return 'pdf';
  if (['xlsx', 'xls', 'xlsm', 'csv', 'ods'].includes(ext)) return 'sheet';
  if (['txt', 'md'].includes(ext)) return 'text';
  if (['cell', 'nxl'].includes(ext)) return 'cell';
  if (ext === 'docx') return 'docx';
  if (['show', 'ppt', 'pptx', 'doc'].includes(ext)) return 'office';
  return 'unknown';
}
