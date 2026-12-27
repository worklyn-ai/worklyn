import { useState } from 'react';
import { Frame, MessageSquarePlus } from 'lucide-react';
import { Link } from 'react-router';
import { DraftViewer } from '@/components/requests/draft-frame';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { useWorkRequest } from '@/lib/queries';

/** On a goal or task (D249): the request it is for, and the draft that was agreed. */
export function WorkRequestLinks(work: { taskId?: string; goalId?: string }) {
  const request = useWorkRequest(work).data?.request;
  const [open, setOpen] = useState(false);
  if (!request) return null;
  return (
    <>
      <Link
        to={`/requests/${request.id}`}
        title={request.title}
        className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
      >
        <MessageSquarePlus className="h-3.5 w-3.5" />
        For request R-{request.number}
      </Link>
      {request.draft && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
        >
          <Frame className="h-3.5 w-3.5" />
          See the agreed draft
        </button>
      )}
      {request.draft && (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className="flex h-[calc(100dvh-4rem)] flex-col sm:max-w-[min(90rem,calc(100vw-4rem))]">
            <DialogTitle>The agreed draft of R-{request.number}</DialogTitle>
            <DraftViewer draft={request.draft} className="flex-1" />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
