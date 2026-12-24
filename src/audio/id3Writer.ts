export interface Id3Metadata {
  enabled: boolean;
  title: string;
  artist: string;
  album: string;
  year: string;
  genre: string;
  trackNumber: string;
  bpm: string;
  publisher: string;
  comment: string;
  coverArtDataUrl: string | null;
  coverArtMime: string | null;
  coverArtName: string | null;
  coverArtSizeBytes: number;
  autoFillFromTrack: boolean;
  autoSyncBpm: boolean;
  defaultCoverVersion?: string;
}

export interface Id3BuildFallbacks {
  title?: string;
  artist?: string;
  bpm?: number;
}

export interface Id3BuildResult {
  bytes: Uint8Array;
  buffer: ArrayBuffer;
  frameCount: number;
  hasCoverArt: boolean;
  resolvedTitle: string;
  resolvedArtist: string;
  resolvedAlbum: string;
  resolvedGenre: string;
  resolvedYear: string;
}

export const ID3_STORAGE_KEY = 'b1_dj_pro_studio_id3_v1';

export const DEFAULT_COVER_ART_URL = '/assets/aistudio/1786088117425_d6df0d2e.png';
export const DEFAULT_COVER_ART_NAME = 'B1_Bhabani_Remix_Cover.png';
export const DEFAULT_COVER_ART_MIME = 'image/png';
export const DEFAULT_COVER_ART_SIZE_BYTES = 2178514;
export const DEFAULT_COVER_VERSION = 'b1_cover_v1';

export const ID3_GENRE_PRESETS: string[] = [
  'DJ Remix',
  'Bollywood Remix',
  'Club',
  'EDM',
  'Bhojpuri DJ',
  'Punjabi DJ',
  'Hip-Hop',
  'Bass Boosted',
  'Mashup',
  'Electronic',
];

export const DEFAULT_ID3_METADATA: Id3Metadata = {
  enabled: true,
  title: '',
  artist: 'DJ Bhabani Remix',
  album: 'B1 DJ Pro Studio Mix',
  year: String(new Date().getFullYear()),
  genre: 'DJ Remix',
  trackNumber: '1',
  bpm: '',
  publisher: 'B1 DJ Pro Studio',
  comment: 'Mastered with B1 DJ Pro Studio (320kbps)',
  coverArtDataUrl: DEFAULT_COVER_ART_URL,
  coverArtMime: DEFAULT_COVER_ART_MIME,
  coverArtName: DEFAULT_COVER_ART_NAME,
  coverArtSizeBytes: DEFAULT_COVER_ART_SIZE_BYTES,
  autoFillFromTrack: true,
  autoSyncBpm: true,
  defaultCoverVersion: DEFAULT_COVER_VERSION,
};

export function stripFileExtension(name: string): string {
  return name.replace(/\.[^/.]+$/, '').trim();
}

export function loadId3Metadata(): Id3Metadata {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_ID3_METADATA };
  }
  try {
    const raw = window.localStorage.getItem(ID3_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ID3_METADATA };
    const parsed = JSON.parse(raw) as Partial<Id3Metadata>;
    const isValidCover =
      typeof parsed.coverArtDataUrl === 'string' &&
      (parsed.coverArtDataUrl.startsWith('data:image/') ||
        parsed.coverArtDataUrl.startsWith('/'));

    const shouldApplyNewDefaultCover =
      parsed.defaultCoverVersion !== DEFAULT_COVER_VERSION && !isValidCover;

    return {
      ...DEFAULT_ID3_METADATA,
      ...parsed,
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_ID3_METADATA.enabled,
      autoFillFromTrack:
        typeof parsed.autoFillFromTrack === 'boolean'
          ? parsed.autoFillFromTrack
          : DEFAULT_ID3_METADATA.autoFillFromTrack,
      autoSyncBpm:
        typeof parsed.autoSyncBpm === 'boolean'
          ? parsed.autoSyncBpm
          : DEFAULT_ID3_METADATA.autoSyncBpm,
      coverArtDataUrl: shouldApplyNewDefaultCover
        ? DEFAULT_COVER_ART_URL
        : isValidCover
        ? (parsed.coverArtDataUrl as string)
        : null,
      coverArtMime: shouldApplyNewDefaultCover
        ? DEFAULT_COVER_ART_MIME
        : typeof parsed.coverArtMime === 'string'
        ? parsed.coverArtMime
        : null,
      coverArtName: shouldApplyNewDefaultCover
        ? DEFAULT_COVER_ART_NAME
        : typeof parsed.coverArtName === 'string'
        ? parsed.coverArtName
        : null,
      coverArtSizeBytes: shouldApplyNewDefaultCover
        ? DEFAULT_COVER_ART_SIZE_BYTES
        : typeof parsed.coverArtSizeBytes === 'number' && Number.isFinite(parsed.coverArtSizeBytes)
        ? parsed.coverArtSizeBytes
        : 0,
      defaultCoverVersion: DEFAULT_COVER_VERSION,
    };
  } catch {
    return { ...DEFAULT_ID3_METADATA };
  }
}

export function saveId3Metadata(metadata: Id3Metadata): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    window.localStorage.setItem(ID3_STORAGE_KEY, JSON.stringify(metadata));
    return true;
  } catch {
    // If cover art caused quota overflow, persist text fields without losing metadata
    try {
      const textOnly: Id3Metadata = {
        ...metadata,
        coverArtDataUrl: null,
        coverArtMime: null,
        coverArtName: null,
        coverArtSizeBytes: 0,
      };
      window.localStorage.setItem(ID3_STORAGE_KEY, JSON.stringify(textOnly));
    } catch {
      // Ignore secondary storage errors
    }
    return false;
  }
}

export async function processCoverArtFile(
  file: File
): Promise<{ dataUrl: string; mime: string; name: string; sizeBytes: number }> {
  if (!file.type.startsWith('image/')) {
    throw new Error('कृपया केवल JPG, PNG या WebP इमेज फ़ाइल चुनें।');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('कवर आर्ट फ़ाइल 15 MB से छोटी होनी चाहिए।');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('इमेज पढ़ने में त्रुटि हुई।'));
      }
    };
    reader.onerror = () => reject(new Error('इमेज पढ़ने में त्रुटि हुई।'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('इमेज लोड नहीं हो सकी। कृपया दूसरी फ़ाइल चुनें।'));
    el.src = rawDataUrl;
  });

  // Resize proportionally to max 600x600 JPEG for universal player compatibility & localStorage safety
  const maxDim = 600;
  let targetW = img.naturalWidth || img.width;
  let targetH = img.naturalHeight || img.height;
  if (targetW > maxDim || targetH > maxDim) {
    const scale = Math.min(maxDim / targetW, maxDim / targetH);
    targetW = Math.max(1, Math.round(targetW * scale));
    targetH = Math.max(1, Math.round(targetH * scale));
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('ब्राउज़र कैनवास उपलब्ध नहीं है।');
  }

  // Paint solid dark backdrop so transparent PNG/WebP artwork renders cleanly as JPEG
  ctx.fillStyle = '#0B0D10';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);

  let quality = 0.86;
  let outDataUrl = canvas.toDataURL('image/jpeg', quality);
  let byteLen = estimateDataUrlBytes(outDataUrl);

  // Ensure artwork comfortably stays compact for localStorage persistence (~600KB cap)
  while (byteLen > 600 * 1024 && quality > 0.55) {
    quality -= 0.1;
    outDataUrl = canvas.toDataURL('image/jpeg', quality);
    byteLen = estimateDataUrlBytes(outDataUrl);
  }

  return {
    dataUrl: outDataUrl,
    mime: 'image/jpeg',
    name: file.name,
    sizeBytes: byteLen,
  };
}

/**
 * Resolves a local asset URL (such as the bundled B1 default cover art) or
 * existing data URL into a compact base64 data URL ready for ID3v2.3 APIC embedding.
 */
export async function resolveCoverArtForExport(
  coverArtUrl: string | null,
  mimeHint?: string | null
): Promise<{ dataUrl: string; mime: string } | null> {
  if (!coverArtUrl) return null;
  if (coverArtUrl.startsWith('data:image/')) {
    return { dataUrl: coverArtUrl, mime: mimeHint || 'image/jpeg' };
  }

  try {
    const response = await fetch(coverArtUrl);
    if (!response.ok) return null;
    const blob = await response.blob();
    const rawDataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          resolve(reader.result);
        } else {
          reject(new Error('Failed to read cover art blob'));
        }
      };
      reader.onerror = () => reject(new Error('Failed to read cover art blob'));
      reader.readAsDataURL(blob);
    });

    // Optimize to compact high-quality JPEG (preserving full aspect ratio, max 1000px)
    // for universal car-stereo / phone ID3v2.3 compatibility and smaller MP3 files.
    if (typeof document !== 'undefined' && typeof Image !== 'undefined') {
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Image decode failed'));
          el.src = rawDataUrl;
        });

        const maxDim = 1000;
        let targetW = img.naturalWidth || img.width;
        let targetH = img.naturalHeight || img.height;
        if (targetW > maxDim || targetH > maxDim) {
          const scale = Math.min(maxDim / targetW, maxDim / targetH);
          targetW = Math.max(1, Math.round(targetW * scale));
          targetH = Math.max(1, Math.round(targetH * scale));
        }

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#0B0D10';
          ctx.fillRect(0, 0, targetW, targetH);
          ctx.drawImage(img, 0, 0, targetW, targetH);
          return {
            dataUrl: canvas.toDataURL('image/jpeg', 0.88),
            mime: 'image/jpeg',
          };
        }
      } catch {
        // Fallback to original fetched PNG/image bytes
      }
    }

    return {
      dataUrl: rawDataUrl,
      mime: blob.type || mimeHint || 'image/png',
    };
  } catch {
    return null;
  }
}

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return 0;
  const base64Len = dataUrl.length - commaIdx - 1;
  const padding = dataUrl.endsWith('==') ? 2 : dataUrl.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64Len * 3) / 4) - padding);
}

function decodeDataUrl(dataUrl: string): { mime: string; bytes: Uint8Array } | null {
  const match = dataUrl.match(/^data:([^;,]+);base64,(.+)$/s);
  if (!match) return null;
  const mime = match[1].trim().toLowerCase();
  const base64 = match[2].replace(/\s+/g, '');

  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { mime, bytes };
}

function encodeLatin1(value: string): Uint8Array {
  const out = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i++) {
    out[i] = value.charCodeAt(i) & 0x7f;
  }
  return out;
}

/**
 * Encodes a string as UTF-16LE with BOM (0xFF 0xFE) for full Hindi/Devanagari
 * and international Unicode support in ID3v2.3 frames.
 */
function encodeUtf16LeWithBom(value: string): Uint8Array {
  const out = new Uint8Array(2 + value.length * 2);
  out[0] = 0xff;
  out[1] = 0xfe;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    out[2 + i * 2] = code & 0xff;
    out[2 + i * 2 + 1] = (code >>> 8) & 0xff;
  }
  return out;
}

function writeUint32BigEndian(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

function writeSynchsafeInt(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 21) & 0x7f;
  target[offset + 1] = (value >>> 14) & 0x7f;
  target[offset + 2] = (value >>> 7) & 0x7f;
  target[offset + 3] = value & 0x7f;
}

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function buildFrame(frameId: string, payload: Uint8Array): Uint8Array {
  const frame = new Uint8Array(10 + payload.length);
  const idBytes = encodeLatin1(frameId.slice(0, 4).padEnd(4, ' '));
  frame.set(idBytes, 0);
  // ID3v2.3 frame sizes are regular 32-bit big-endian unsigned integers
  writeUint32BigEndian(frame, 4, payload.length);
  // Flags: 0x00, 0x00
  frame[8] = 0x00;
  frame[9] = 0x00;
  frame.set(payload, 10);
  return frame;
}

function buildTextFrame(frameId: string, value: string): Uint8Array | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const textBytes = encodeUtf16LeWithBom(trimmed);
  const payload = new Uint8Array(1 + textBytes.length);
  payload[0] = 0x01; // UTF-16 with BOM
  payload.set(textBytes, 1);
  return buildFrame(frameId, payload);
}

function buildCommentFrame(comment: string): Uint8Array | null {
  const trimmed = comment.trim();
  if (!trimmed) return null;
  // Encoding (1) + lang 'eng' (3) + empty UTF-16 description with BOM & terminator (4) + UTF-16 text
  const langBytes = encodeLatin1('eng');
  const emptyDesc = new Uint8Array([0xff, 0xfe, 0x00, 0x00]);
  const textBytes = encodeUtf16LeWithBom(trimmed);
  const payload = concatUint8Arrays([new Uint8Array([0x01]), langBytes, emptyDesc, textBytes]);
  return buildFrame('COMM', payload);
}

function buildApicFrame(dataUrl: string, mimeOverride?: string | null): Uint8Array | null {
  const decoded = decodeDataUrl(dataUrl);
  if (!decoded || decoded.bytes.length === 0) return null;

  const mime = (mimeOverride || decoded.mime || 'image/jpeg').toLowerCase();
  const mimeBytes = encodeLatin1(mime);
  // Encoding 0x00 (ISO-8859-1) + MIME + 0x00 + picture type 0x03 (Cover Front) + empty description 0x00 + image data
  const payload = concatUint8Arrays([
    new Uint8Array([0x00]),
    mimeBytes,
    new Uint8Array([0x00, 0x03, 0x00]),
    decoded.bytes,
  ]);
  return buildFrame('APIC', payload);
}

/**
 * Builds a complete, standards-compliant ID3v2.3 binary header + frames block
 * ready to prepend directly before raw MP3 frames.
 */
export function buildId3v23Tag(
  metadata: Id3Metadata,
  fallbacks?: Id3BuildFallbacks
): Id3BuildResult | null {
  if (!metadata.enabled) return null;

  const fallbackTitle = fallbacks?.title ? stripFileExtension(fallbacks.title) : '';
  const resolvedTitle = metadata.title.trim() || fallbackTitle;
  const resolvedArtist = metadata.artist.trim() || (fallbacks?.artist?.trim() ?? '');
  const resolvedAlbum = metadata.album.trim();
  const resolvedYear = metadata.year.trim().replace(/[^\d]/g, '').slice(0, 4);
  const resolvedGenre = metadata.genre.trim();
  const resolvedTrack = metadata.trackNumber.trim();
  const resolvedBpm =
    metadata.bpm.trim() ||
    (metadata.autoSyncBpm && fallbacks?.bpm ? String(Math.round(fallbacks.bpm)) : '');
  const resolvedPublisher = metadata.publisher.trim();
  const resolvedComment = metadata.comment.trim();

  const frames: Uint8Array[] = [];
  const pushFrame = (frame: Uint8Array | null) => {
    if (frame) frames.push(frame);
  };

  pushFrame(buildTextFrame('TIT2', resolvedTitle));
  pushFrame(buildTextFrame('TPE1', resolvedArtist));
  pushFrame(buildTextFrame('TALB', resolvedAlbum));
  pushFrame(buildTextFrame('TYER', resolvedYear));
  pushFrame(buildTextFrame('TCON', resolvedGenre));
  pushFrame(buildTextFrame('TRCK', resolvedTrack));
  pushFrame(buildTextFrame('TBPM', resolvedBpm));
  pushFrame(buildTextFrame('TPUB', resolvedPublisher));
  pushFrame(buildCommentFrame(resolvedComment));

  let hasCoverArt = false;
  if (metadata.coverArtDataUrl) {
    const apic = buildApicFrame(metadata.coverArtDataUrl, metadata.coverArtMime);
    if (apic) {
      frames.push(apic);
      hasCoverArt = true;
    }
  }

  if (frames.length === 0) return null;

  const framesBytes = concatUint8Arrays(frames);
  const header = new Uint8Array(10);
  header[0] = 0x49; // 'I'
  header[1] = 0x44; // 'D'
  header[2] = 0x33; // '3'
  header[3] = 0x03; // Version 2.3
  header[4] = 0x00; // Revision 0
  header[5] = 0x00; // Flags
  writeSynchsafeInt(header, 6, framesBytes.length);

  const combined = new Uint8Array(10 + framesBytes.length);
  combined.set(header, 0);
  combined.set(framesBytes, 10);

  // Copy into standalone ArrayBuffer for strict BlobPart compatibility
  const standaloneBuffer = new ArrayBuffer(combined.byteLength);
  new Uint8Array(standaloneBuffer).set(combined);

  return {
    bytes: combined,
    buffer: standaloneBuffer,
    frameCount: frames.length,
    hasCoverArt,
    resolvedTitle,
    resolvedArtist,
    resolvedAlbum,
    resolvedGenre,
    resolvedYear,
  };
}
