import type { FileCategory } from '../types/models.ts';

/**
 * Upload allowlist. Anything not listed (executables, scripts, HTML, SVG, XML, installers, …)
 * is rejected. Each type declares:
 *  - accepted MIME types (first = canonical, used when the browser sends none/unknown),
 *  - the category for quotas and views,
 *  - a signature check on the first bytes of the stored object (verified after upload),
 *  - whether it may be shown inline (only passive media/PDF; everything else is a download).
 */

type SignatureCheck = (head: Buffer) => boolean;

export interface FileTypeRule {
  extension: string;
  mimeTypes: readonly string[];
  category: FileCategory;
  inline: boolean;
  signature: SignatureCheck;
}

const startsWith =
  (...sigs: (number[] | string)[]): SignatureCheck =>
  (head) =>
    sigs.some((sig) => {
      const bytes = typeof sig === 'string' ? Buffer.from(sig, 'latin1') : Buffer.from(sig);
      return head.length >= bytes.length && head.subarray(0, bytes.length).equals(bytes);
    });

const at = (offset: number, ascii: string) => (head: Buffer) =>
  head.length >= offset + ascii.length &&
  head.subarray(offset, offset + ascii.length).toString('latin1') === ascii;

const riff =
  (form: string): SignatureCheck =>
  (head) =>
    at(0, 'RIFF')(head) && at(8, form)(head);

/** ISO-BMFF (MP4/MOV/HEIF/AVIF/M4A): "ftyp" box at offset 4, optionally restricted brands. */
const isoBmff =
  (brands?: readonly string[]): SignatureCheck =>
  (head) => {
    if (!at(4, 'ftyp')(head) || head.length < 12) return false;
    if (!brands) return true;
    const major = head.subarray(8, 12).toString('latin1');
    if (brands.includes(major)) return true;
    // Compatible brands follow the minor version (offset 16) up to the box size.
    const boxSize = Math.min(head.readUInt32BE(0), head.length);
    for (let i = 16; i + 4 <= boxSize; i += 4) {
      if (brands.includes(head.subarray(i, i + 4).toString('latin1'))) return true;
    }
    return false;
  };

/** QuickTime files may begin with other top-level atoms instead of ftyp. */
const quickTime: SignatureCheck = (head) =>
  isoBmff()(head) || ['moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].some((a) => at(4, a)(head));

const JPEG = startsWith([0xff, 0xd8, 0xff]);
const TIFF = startsWith('II*\0', 'MM\0*');
const EBML = startsWith([0x1a, 0x45, 0xdf, 0xa3]);
const ZIP = startsWith('PK\x03\x04', 'PK\x05\x06');
const OLE = startsWith([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const HEIF_BRANDS = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'mif2'];

/** Plain text: no NUL bytes and valid UTF-8 (a multi-byte char may be cut at the end). */
const text: SignatureCheck = (head) => {
  if (head.includes(0)) return false;
  for (let trim = 0; trim <= 3 && trim <= head.length; trim++) {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(head.subarray(0, head.length - trim));
      return true;
    } catch {
      // try again without a possibly truncated trailing character
    }
  }
  return false;
};

const mp3: SignatureCheck = (head) =>
  startsWith('ID3')(head) || (head.length >= 2 && head[0] === 0xff && (head[1]! & 0xe0) === 0xe0);
const aac: SignatureCheck = (head) =>
  head.length >= 2 && head[0] === 0xff && (head[1]! & 0xf6) === 0xf0;

const RULES: FileTypeRule[] = [
  // Photos
  { extension: 'jpg', mimeTypes: ['image/jpeg'], category: 'photo', inline: true, signature: JPEG },
  {
    extension: 'jpeg',
    mimeTypes: ['image/jpeg'],
    category: 'photo',
    inline: true,
    signature: JPEG,
  },
  {
    extension: 'png',
    mimeTypes: ['image/png'],
    category: 'photo',
    inline: true,
    signature: startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  {
    extension: 'gif',
    mimeTypes: ['image/gif'],
    category: 'photo',
    inline: true,
    signature: startsWith('GIF87a', 'GIF89a'),
  },
  {
    extension: 'webp',
    mimeTypes: ['image/webp'],
    category: 'photo',
    inline: true,
    signature: riff('WEBP'),
  },
  {
    extension: 'avif',
    mimeTypes: ['image/avif'],
    category: 'photo',
    inline: true,
    signature: isoBmff(['avif', 'avis']),
  },
  {
    extension: 'heic',
    mimeTypes: ['image/heic', 'image/heif'],
    category: 'photo',
    inline: true,
    signature: isoBmff(HEIF_BRANDS),
  },
  {
    extension: 'heif',
    mimeTypes: ['image/heif', 'image/heic'],
    category: 'photo',
    inline: true,
    signature: isoBmff(HEIF_BRANDS),
  },
  {
    extension: 'tif',
    mimeTypes: ['image/tiff'],
    category: 'photo',
    inline: false,
    signature: TIFF,
  },
  {
    extension: 'tiff',
    mimeTypes: ['image/tiff'],
    category: 'photo',
    inline: false,
    signature: TIFF,
  },
  {
    extension: 'dng',
    mimeTypes: ['image/x-adobe-dng', 'image/dng'],
    category: 'photo',
    inline: false,
    signature: TIFF,
  },
  // Videos
  {
    extension: 'mp4',
    mimeTypes: ['video/mp4'],
    category: 'video',
    inline: true,
    signature: isoBmff(),
  },
  {
    extension: 'm4v',
    mimeTypes: ['video/x-m4v', 'video/mp4'],
    category: 'video',
    inline: true,
    signature: isoBmff(),
  },
  {
    extension: 'mov',
    mimeTypes: ['video/quicktime'],
    category: 'video',
    inline: true,
    signature: quickTime,
  },
  {
    extension: '3gp',
    mimeTypes: ['video/3gpp'],
    category: 'video',
    inline: true,
    signature: isoBmff(),
  },
  {
    extension: 'webm',
    mimeTypes: ['video/webm'],
    category: 'video',
    inline: true,
    signature: EBML,
  },
  {
    extension: 'mkv',
    mimeTypes: ['video/x-matroska'],
    category: 'video',
    inline: true,
    signature: EBML,
  },
  {
    extension: 'avi',
    mimeTypes: ['video/x-msvideo', 'video/avi'],
    category: 'video',
    inline: false,
    signature: riff('AVI '),
  },
  // Documents
  {
    extension: 'pdf',
    mimeTypes: ['application/pdf'],
    category: 'document',
    inline: true,
    signature: startsWith('%PDF-'),
  },
  {
    extension: 'txt',
    mimeTypes: ['text/plain'],
    category: 'document',
    inline: false,
    signature: text,
  },
  {
    extension: 'md',
    mimeTypes: ['text/markdown', 'text/plain', 'text/x-markdown'],
    category: 'document',
    inline: false,
    signature: text,
  },
  {
    extension: 'csv',
    mimeTypes: ['text/csv', 'text/plain', 'application/vnd.ms-excel'],
    category: 'document',
    inline: false,
    signature: text,
  },
  {
    extension: 'rtf',
    mimeTypes: ['application/rtf', 'text/rtf'],
    category: 'document',
    inline: false,
    signature: startsWith('{\\rtf'),
  },
  {
    extension: 'docx',
    mimeTypes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    category: 'document',
    inline: false,
    signature: ZIP,
  },
  {
    extension: 'xlsx',
    mimeTypes: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    category: 'document',
    inline: false,
    signature: ZIP,
  },
  {
    extension: 'pptx',
    mimeTypes: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
    category: 'document',
    inline: false,
    signature: ZIP,
  },
  {
    extension: 'odt',
    mimeTypes: ['application/vnd.oasis.opendocument.text'],
    category: 'document',
    inline: false,
    signature: ZIP,
  },
  {
    extension: 'ods',
    mimeTypes: ['application/vnd.oasis.opendocument.spreadsheet'],
    category: 'document',
    inline: false,
    signature: ZIP,
  },
  {
    extension: 'odp',
    mimeTypes: ['application/vnd.oasis.opendocument.presentation'],
    category: 'document',
    inline: false,
    signature: ZIP,
  },
  {
    extension: 'doc',
    mimeTypes: ['application/msword'],
    category: 'document',
    inline: false,
    signature: OLE,
  },
  {
    extension: 'xls',
    mimeTypes: ['application/vnd.ms-excel'],
    category: 'document',
    inline: false,
    signature: OLE,
  },
  {
    extension: 'ppt',
    mimeTypes: ['application/vnd.ms-powerpoint'],
    category: 'document',
    inline: false,
    signature: OLE,
  },
  // Other (audio, archives)
  {
    extension: 'mp3',
    mimeTypes: ['audio/mpeg', 'audio/mp3'],
    category: 'other',
    inline: true,
    signature: mp3,
  },
  {
    extension: 'm4a',
    mimeTypes: ['audio/mp4', 'audio/x-m4a'],
    category: 'other',
    inline: true,
    signature: isoBmff(),
  },
  { extension: 'aac', mimeTypes: ['audio/aac'], category: 'other', inline: true, signature: aac },
  {
    extension: 'wav',
    mimeTypes: ['audio/wav', 'audio/x-wav', 'audio/wave'],
    category: 'other',
    inline: true,
    signature: riff('WAVE'),
  },
  {
    extension: 'flac',
    mimeTypes: ['audio/flac', 'audio/x-flac'],
    category: 'other',
    inline: true,
    signature: startsWith('fLaC'),
  },
  {
    extension: 'ogg',
    mimeTypes: ['audio/ogg', 'video/ogg', 'application/ogg'],
    category: 'other',
    inline: true,
    signature: startsWith('OggS'),
  },
  {
    extension: 'zip',
    mimeTypes: ['application/zip', 'application/x-zip-compressed'],
    category: 'other',
    inline: false,
    signature: ZIP,
  },
];

const BY_EXTENSION = new Map(RULES.map((r) => [r.extension, r]));

/** Browsers send these when they don't know the type; treat as "not declared". */
const UNKNOWN_MIME = new Set(['', 'application/octet-stream', 'binary/octet-stream']);

export function extensionOf(fileName: string): string | null {
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0 || dot === fileName.length - 1) return null;
  return fileName.slice(dot + 1).toLowerCase();
}

export type TypeResolution =
  | { ok: true; rule: FileTypeRule; mimeType: string }
  | { ok: false; reason: 'NO_EXTENSION' | 'EXTENSION_NOT_ALLOWED' | 'MIME_MISMATCH' };

/** Resolves the allowlist rule and the MIME type that will be stored and served. */
export function resolveFileType(fileName: string, declaredMime: string): TypeResolution {
  const ext = extensionOf(fileName);
  if (!ext) return { ok: false, reason: 'NO_EXTENSION' };
  const rule = BY_EXTENSION.get(ext);
  if (!rule) return { ok: false, reason: 'EXTENSION_NOT_ALLOWED' };
  const mime = declaredMime.trim().toLowerCase();
  if (UNKNOWN_MIME.has(mime)) return { ok: true, rule, mimeType: rule.mimeTypes[0]! };
  if (!rule.mimeTypes.includes(mime)) return { ok: false, reason: 'MIME_MISMATCH' };
  return { ok: true, rule, mimeType: mime };
}

export function ruleForExtension(ext: string): FileTypeRule | undefined {
  return BY_EXTENSION.get(ext);
}

/** Number of leading bytes read from S3 for the signature check. */
export const SIGNATURE_BYTES = 4096;

export function matchesSignature(rule: FileTypeRule, head: Buffer): boolean {
  return head.length > 0 && rule.signature(head);
}

/** Public, client-facing description of the allowlist. */
export function allowlistSummary() {
  return RULES.map((r) => ({
    extension: r.extension,
    mimeTypes: [...r.mimeTypes],
    category: r.category,
  }));
}

// ------------------------------------------------------------------ names

const MAX_NAME_LENGTH = 255;
// C0/C1 controls, bidi overrides/isolates (filename spoofing like "gpj.exe"), zero-width chars.
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

/**
 * Display-name sanitization. Names are only ever rendered as text (React escaping) and never
 * used in S3 keys or paths, but we still normalize them to stop spoofing and odd behaviour.
 * Returns null if nothing usable is left.
 */
export function sanitizeFileName(raw: string): string | null {
  // toWellFormed() replaces lone UTF-16 surrogates (which break encodeURIComponent and
  // Content-Disposition) with U+FFFD before anything else.
  let name = raw.toWellFormed().normalize('NFC').replace(UNSAFE_CHARS, '');
  name = name.replace(/[/\\]/g, '_').replace(/\s+/g, ' ').trim();
  name = name.replace(/^\.+/, '').trim(); // no hidden/dot-only names
  if (!name) return null;
  const chars = Array.from(name);
  if (chars.length > MAX_NAME_LENGTH) {
    const ext = extensionOf(name);
    const suffix = ext ? `.${ext}` : '';
    name =
      chars
        .slice(0, MAX_NAME_LENGTH - Array.from(suffix).length)
        .join('')
        .trimEnd() + suffix;
  }
  return name;
}

/** RFC 6266 / 5987 Content-Disposition value with an ASCII fallback. */
export function contentDisposition(type: 'inline' | 'attachment', fileName?: string): string {
  if (!fileName) return type;
  fileName = fileName.toWellFormed(); // defensive: names stored before sanitization existed
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\%;]/g, '_');
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
