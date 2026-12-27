import { api } from '@/lib/api';

/** A logo is kept at this size: sharp at the largest place it is shown, and a few KB. */
const OUT = 128;

/** What to put behind a logo with see-through parts, so it is readable on light and dark. */
export function backdropFor(pixels: Uint8ClampedArray): string | null {
  let clear = 0;
  let solid = 0;
  let light = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3]! < 128) {
      clear += 1;
      continue;
    }
    solid += 1;
    light += (0.299 * pixels[i]! + 0.587 * pixels[i + 1]! + 0.114 * pixels[i + 2]!) / 255;
  }
  // A picture that fills its square needs nothing; round corners don't count.
  if (!solid || clear / (clear + solid) < 0.2) return null;
  return light / solid > 0.75 ? '#18181b' : '#ffffff';
}

export interface MadeLogo {
  image: string;
  /** 1 is square; a long name next to a sign is far from it. */
  aspect: number;
}

/** Any picture the browser can show, made into a small square PNG or WebP. */
export async function makeLogo(src: string): Promise<MadeLogo> {
  const img = new Image();
  img.src = src;
  await img.decode();
  // An SVG may not say how big it is.
  const w = img.naturalWidth || OUT;
  const h = img.naturalHeight || OUT;
  const canvas = document.createElement('canvas');
  canvas.width = OUT;
  canvas.height = OUT;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  const draw = (part: number) => {
    const scale = (OUT * part) / Math.max(w, h);
    const [dw, dh] = [w * scale, h * scale];
    ctx.drawImage(img, (OUT - dw) / 2, (OUT - dh) / 2, dw, dh);
  };
  draw(1);
  const backdrop = backdropFor(ctx.getImageData(0, 0, OUT, OUT).data);
  if (backdrop) {
    ctx.fillStyle = backdrop;
    ctx.fillRect(0, 0, OUT, OUT);
    draw(0.8);
  }
  const webp = canvas.toDataURL('image/webp', 0.92);
  return {
    image: webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png'),
    aspect: Math.max(w, h) / Math.max(1, Math.min(w, h)),
  };
}

export const foundLogoUrl = (projectId: string, path: string) =>
  `/api/projects/${projectId}/found-logo?path=${encodeURIComponent(path)}`;

/** A project that just came in shows its own logo at once, when it has one. */
export async function adoptOwnLogo(projectId: string): Promise<void> {
  const paths = await api<string[]>('GET', `/api/projects/${projectId}/found-logos`);
  const image = await ownLogo(projectId, paths);
  if (image) await api('PUT', `/api/projects/${projectId}/logo`, { image });
}

/** The most square logo in a project's own files, or null. */
async function ownLogo(projectId: string, paths: string[]): Promise<string | null> {
  const made = await Promise.all(
    paths.slice(0, 5).map((p) => makeLogo(foundLogoUrl(projectId, p)).catch(() => null)),
  );
  const best = made.filter((m) => m !== null).sort((a, b) => a.aspect - b.aspect)[0];
  return best && best.aspect < 1.6 ? best.image : null;
}
