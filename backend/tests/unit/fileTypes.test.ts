import { describe, expect, it } from 'vitest';
import {
  contentDisposition,
  matchesSignature,
  resolveFileType,
  ruleForExtension,
  sanitizeFileName,
} from '../../src/validators/fileTypes.ts';

const pad = (b: Buffer) => Buffer.concat([b, Buffer.alloc(64)]);
const ftyp = (brand: string, compat: string[] = []) => {
  const body = Buffer.concat([
    Buffer.from(brand),
    Buffer.alloc(4),
    ...compat.map((c) => Buffer.from(c)),
  ]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(8 + body.length);
  return pad(Buffer.concat([size, Buffer.from('ftyp'), body]));
};

/** Synthetic file headers (no real media). */
export const SAMPLES = {
  jpg: pad(Buffer.from([0xff, 0xd8, 0xff, 0xe0])),
  png: pad(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  gif: pad(Buffer.from('GIF89a')),
  webp: pad(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')),
  heic: ftyp('heic', ['mif1']),
  heicCompat: ftyp('mif1', ['heic']),
  avif: ftyp('avif'),
  mp4: ftyp('isom', ['mp41']),
  mov: ftyp('qt  '),
  movLegacy: pad(Buffer.from('\0\0\0\x08wide\0\0\0\0mdat')),
  webm: pad(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])),
  pdf: pad(Buffer.from('%PDF-1.7\n')),
  docx: pad(Buffer.from('PK\x03\x04')),
  doc: pad(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])),
  txt: Buffer.from('plain synthetic text — with UTF-8 ✓\n'),
  exe: pad(Buffer.from('MZ\x90\0')),
  html: Buffer.from('<!doctype html><script>alert(1)</script>'),
};

describe('resolveFileType', () => {
  it.each([
    ['photo.jpg', 'image/jpeg', 'image/jpeg', 'photo'],
    ['photo.JPEG', '', 'image/jpeg', 'photo'],
    ['IMG_0001.HEIC', '', 'image/heic', 'photo'],
    ['clip.mov', 'video/quicktime', 'video/quicktime', 'video'],
    ['clip.mp4', 'application/octet-stream', 'video/mp4', 'video'],
    ['report.pdf', 'application/pdf', 'application/pdf', 'document'],
    ['song.mp3', 'audio/mpeg', 'audio/mpeg', 'other'],
  ])('%s (%s) → %s', (name, declared, mime, category) => {
    const r = resolveFileType(name, declared);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.mimeType).toBe(mime);
      expect(r.rule.category).toBe(category);
    }
  });

  it.each([
    ['setup.exe', ''],
    ['script.js', 'text/javascript'],
    ['page.html', 'text/html'],
    ['logo.svg', 'image/svg+xml'],
    ['run.sh', ''],
    ['app.apk', ''],
    ['noextension', 'image/jpeg'],
    ['.jpg', 'image/jpeg'],
    ['photo.jpg.exe', 'image/jpeg'],
  ])('rejects %s', (name, declared) => {
    expect(resolveFileType(name, declared).ok).toBe(false);
  });

  it('rejects a MIME type that contradicts the extension', () => {
    expect(resolveFileType('photo.jpg', 'text/html')).toEqual({
      ok: false,
      reason: 'MIME_MISMATCH',
    });
    expect(resolveFileType('doc.pdf', 'image/svg+xml')).toEqual({
      ok: false,
      reason: 'MIME_MISMATCH',
    });
  });
});

describe('signature verification', () => {
  it.each([
    ['jpg', SAMPLES.jpg],
    ['png', SAMPLES.png],
    ['gif', SAMPLES.gif],
    ['webp', SAMPLES.webp],
    ['heic', SAMPLES.heic],
    ['heic', SAMPLES.heicCompat],
    ['avif', SAMPLES.avif],
    ['mp4', SAMPLES.mp4],
    ['mov', SAMPLES.mov],
    ['mov', SAMPLES.movLegacy],
    ['webm', SAMPLES.webm],
    ['pdf', SAMPLES.pdf],
    ['docx', SAMPLES.docx],
    ['doc', SAMPLES.doc],
    ['txt', SAMPLES.txt],
  ])('accepts a genuine %s header', (ext, bytes) => {
    expect(matchesSignature(ruleForExtension(ext)!, bytes)).toBe(true);
  });

  it.each([
    ['jpg', SAMPLES.exe],
    ['jpg', SAMPLES.html],
    ['png', SAMPLES.jpg],
    ['pdf', SAMPLES.html],
    ['mp4', SAMPLES.exe],
    ['heic', SAMPLES.mp4],
    ['docx', SAMPLES.pdf],
    ['txt', Buffer.from([0x00, 0x01, 0x02])],
    ['txt', Buffer.from([0xc3, 0x28, 0x41, 0x41])],
    ['jpg', Buffer.alloc(0)],
  ])('rejects a mismatched %s payload', (ext, bytes) => {
    expect(matchesSignature(ruleForExtension(ext)!, bytes)).toBe(false);
  });

  it('only marks passive media and PDF as inline', () => {
    expect(ruleForExtension('jpg')!.inline).toBe(true);
    expect(ruleForExtension('pdf')!.inline).toBe(true);
    expect(ruleForExtension('txt')!.inline).toBe(false);
    expect(ruleForExtension('docx')!.inline).toBe(false);
    expect(ruleForExtension('zip')!.inline).toBe(false);
  });
});

describe('sanitizeFileName', () => {
  it.each([
    ['../../etc/passwd.jpg', '_.._etc_passwd.jpg'],
    ['a\\b.jpg', 'a_b.jpg'],
    ['  spaced   out  .jpg', 'spaced out .jpg'],
    ['invoice‮gpj.exe', 'invoicegpj.exe'],
    ['zero​width.png', 'zerowidth.png'],
    ['line\r\nbreak.jpg', 'linebreak.jpg'],
    ['Café.jpg', 'Café.jpg'],
    ['<img src=x onerror=alert(1)>.jpg', '<img src=x onerror=alert(1)>.jpg'],
  ])('%j → %j', (input, expected) => {
    expect(sanitizeFileName(input)).toBe(expected);
  });

  it('returns null for unusable names', () => {
    for (const n of ['', '   ', '...', '‮', '.']) expect(sanitizeFileName(n)).toBeNull();
  });

  it('truncates long names but keeps the extension', () => {
    const out = sanitizeFileName(`${'a'.repeat(400)}.jpg`)!;
    expect(Array.from(out)).toHaveLength(255);
    expect(out.endsWith('.jpg')).toBe(true);
  });
});

describe('contentDisposition', () => {
  it('encodes non-ASCII names and neutralizes header-breaking characters', () => {
    const v = contentDisposition('attachment', 'résumé "final"; x.pdf');
    expect(v).toBe(
      `attachment; filename="r_sum_ _final__ x.pdf"; filename*=UTF-8''r%C3%A9sum%C3%A9%20%22final%22%3B%20x.pdf`,
    );
    expect(v).not.toMatch(/[\r\n]/);
    expect(contentDisposition('inline')).toBe('inline');
  });
});
