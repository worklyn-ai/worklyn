import { useEffect, useRef, useState } from 'react';
import { Crop, ImagePlus, X } from 'lucide-react';
import { toast } from 'sonner';
import { AGENT_PHOTO_MAX_CHARS } from '@worklyn/shared';
import {
  AvatarCropper,
  renderCrop,
  type CropFrame,
  type CropSource,
} from '@/components/accounts/avatar-cropper';
import { PHOTO_ACCEPT, usePhotoSource } from '@/components/accounts/use-photo-source';
import { Button } from '@/components/ui/button';

const START: CropFrame = { zoom: 1, x: 0, y: 0 };

/**
 * An agent's own photo (D212): move and zoom it in a circle, like a profile photo anywhere.
 * The agent at the top of the form shows the result while you drag.
 */
export function AgentPhoto({
  photo,
  onChange,
}: {
  photo: string | null;
  onChange: (photo: string | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [frame, setFrame] = useState(START);
  const [framing, setFraming] = useState(false);
  // What Cancel goes back to.
  const before = useRef({ photo, frame: START, newFile: false });
  const latest = useRef(0);

  const show = async (source: CropSource, f: CropFrame) => {
    const turn = ++latest.current;
    try {
      const url = await renderCrop(source, f);
      // A newer position is on its way, or framing was cancelled.
      if (turn !== latest.current) return;
      if (url.length > AGENT_PHOTO_MAX_CHARS) toast.error('That photo is too detailed');
      else onChange(url);
    } catch {
      toast.error("Couldn't prepare that photo");
    }
  };
  useEffect(
    () => () => {
      latest.current++;
    },
    [],
  );

  const { source, pick, clear } = usePhotoSource((next) => {
    before.current = { photo, frame: START, newFile: true };
    setFrame(START);
    setFraming(true);
    void show(next, START);
  });

  const cancel = () => {
    latest.current++;
    setFraming(false);
    setFrame(before.current.frame);
    onChange(before.current.photo);
    // The photo they had before is not from this file.
    if (before.current.newFile) clear();
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3">
      <input
        ref={input}
        type="file"
        accept={PHOTO_ACCEPT}
        hidden
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {framing && source ? (
        <div className="flex flex-col items-center gap-4 py-3">
          <AvatarCropper
            source={source}
            frame={frame}
            onFrame={(f) => {
              setFrame(f);
              void show(source, f);
            }}
          />
          <p className="text-xs text-muted-foreground">Drag to move · scroll to zoom</p>
          <div className="flex w-full justify-end gap-2 border-t pt-4">
            <Button type="button" variant="ghost" size="sm" onClick={cancel}>
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={() => setFraming(false)}>
              Use photo
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>
            <ImagePlus className="size-3.5" />
            {photo ? 'Change photo' : 'Upload photo'}
          </Button>
          {photo && source && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                before.current = { photo, frame, newFile: false };
                setFraming(true);
              }}
            >
              <Crop className="size-3.5" />
              Crop
            </Button>
          )}
          {photo && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                clear();
                onChange(null);
              }}
            >
              <X className="size-3.5" />
              Remove photo
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
