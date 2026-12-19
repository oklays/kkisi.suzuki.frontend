import { KosipaError } from '@koperasi/domain/kosipa';
import sharp from 'sharp';

const SOURCES = {
  signature: 'https://smartkkisi.kkisitb2.id/storage/app/public/ttd/',
  'mobile-ktp': 'https://smartkkisi.kkisitb2.id/storage/app/public/ktp/',
  manual: 'https://kosipa.kkisitb2.id/cdn/pinjaman/',
};

/** Only image files from the three storage paths used by the legacy print template. */
export async function readLoanPrintImage(source: keyof typeof SOURCES, filename: string, request: typeof fetch): Promise<Buffer> {
  const key = filename.trim();
  if (/[\\/\p{Cc}]/u.test(key) || !/\.(?:jpe?g|png|gif)$/i.test(key)) throw new KosipaError('EXPORT_SOURCE_UNAVAILABLE');
  const signature = source === 'signature';
  const limit = signature ? 2_000_000 : 8_000_000;

  try {
    const response = await request(new URL(encodeURIComponent(key), SOURCES[source]), {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
      await response.body?.cancel();
      throw new Error('Image unavailable');
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > limit) {
          await reader.cancel();
          throw new Error('Image exceeds size limit');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const image = sharp(Buffer.concat(chunks, length), { limitInputPixels: signature ? 4_000_000 : 30_000_000 });
    const { format } = await image.metadata();
    if (format !== 'png' && format !== 'jpeg' && format !== 'gif') throw new Error('Unsupported image');
    if (signature) return await image.resize({ width: 900, height: 450, fit: 'inside', withoutEnlargement: true }).png().toBuffer();
    return await image.resize({ width: 1800, height: 2400, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 85 }).toBuffer();
  } catch {
    throw new KosipaError('EXPORT_SOURCE_UNAVAILABLE');
  }
}
