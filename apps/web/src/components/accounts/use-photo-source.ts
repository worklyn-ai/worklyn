import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { CropSource } from '@/components/accounts/avatar-cropper';

export const PHOTO_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';
const MAX_SOURCE_BYTES = 25 * 1024 * 1024;

/** A photo someone picked, ready to frame. It stays in memory only while it is needed. */
export function usePhotoSource(onReady: (source: CropSource) => void) {
  const [source, setSource] = useState<CropSource | null>(null);
  useEffect(() => {
    if (!source) return;
    return () => URL.revokeObjectURL(source.src);
  }, [source]);

  const pick = (file: File | undefined) => {
    if (!file) return;
    if (!PHOTO_ACCEPT.split(',').includes(file.type)) {
      toast.error('Choose a PNG, JPEG, WebP or GIF photo');
      return;
    }
    if (file.size > MAX_SOURCE_BYTES) {
      toast.error('That photo is over 25 MB');
      return;
    }
    const src = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const next = { src, width: img.naturalWidth, height: img.naturalHeight };
      setSource(next);
      onReady(next);
    };
    img.onerror = () => {
      URL.revokeObjectURL(src);
      toast.error("Couldn't read that photo");
    };
    img.src = src;
  };
  return { source, pick, clear: () => setSource(null) };
}
