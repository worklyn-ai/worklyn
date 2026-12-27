import { useRef, useState } from 'react';
import { ImagePlus, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import type { Project } from '@worklyn/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { errorMessage } from '@/lib/api';
import { foundLogoUrl, makeLogo } from '@/lib/logo';
import { useFoundLogos, useProjectLogos, useSetProjectLogo } from '@/lib/queries';
import { ProjectMark } from './project-mark';

const ACCEPT = 'image/png,image/jpeg,image/webp,image/svg+xml,image/x-icon,image/gif';
const MAX_FILE = 10 * 1024 * 1024;

/** Choose a project's logo (D249): one from its own files with a click, or any picture. */
export function ProjectLogoDialog({
  project,
  onClose,
}: {
  project: Project | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={!!project} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Project logo</DialogTitle>
          <DialogDescription>Shown everywhere {project?.name} is named.</DialogDescription>
        </DialogHeader>
        {project && <Chooser project={project} />}
      </DialogContent>
    </Dialog>
  );
}

function Chooser({ project }: { project: Project }) {
  const input = useRef<HTMLInputElement>(null);
  const [preparing, setPreparing] = useState(false);
  const has = !!useProjectLogos().data?.[project.id];
  const found = useFoundLogos(project.id);
  const save = useSetProjectLogo(project.id);
  const busy = preparing || save.isPending;

  const apply = async (src: string) => {
    setPreparing(true);
    try {
      const { image } = await makeLogo(src);
      save.mutate(image, {
        onSuccess: () => toast.success('Logo saved'),
        onError: (err) => toast.error(errorMessage(err)),
      });
    } catch {
      toast.error("Couldn't read that picture");
    } finally {
      setPreparing(false);
    }
  };
  const pick = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_FILE) return void toast.error('Use a picture under 10 MB');
    const src = URL.createObjectURL(file);
    await apply(src);
    URL.revokeObjectURL(src);
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-4">
        <ProjectMark id={project.id} name={project.name} className="size-16 text-xl" />
        <div className="flex flex-wrap gap-2">
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            hidden
            onChange={(e) => {
              void pick(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            {busy ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <ImagePlus className="size-3.5" />
            )}
            {has ? 'Change picture' : 'Upload picture'}
          </Button>
          {has && (
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() =>
                save.mutate(null, { onError: (err) => toast.error(errorMessage(err)) })
              }
            >
              <X className="size-3.5" />
              Remove
            </Button>
          )}
        </div>
      </div>
      {found.isPending ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          Looking for logos in the project…
        </p>
      ) : (
        !!found.data?.length && (
          <div>
            <p className="mb-2 text-xs text-muted-foreground">Found in the project</p>
            <div className="flex flex-wrap gap-2">
              {found.data.map((path) => (
                <button
                  key={path}
                  type="button"
                  disabled={busy}
                  title={path}
                  aria-label={`Use ${path}`}
                  onClick={() => void apply(foundLogoUrl(project.id, path))}
                  // Half light, half dark: a white logo and a black one both show.
                  className="grid size-14 place-items-center rounded-xl border bg-linear-135 from-white from-50% to-neutral-500 to-50% p-2 outline-none transition-colors hover:border-foreground/40 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <img
                    src={foundLogoUrl(project.id, path)}
                    alt=""
                    className="max-h-full max-w-full object-contain"
                  />
                </button>
              ))}
            </div>
          </div>
        )
      )}
    </div>
  );
}
