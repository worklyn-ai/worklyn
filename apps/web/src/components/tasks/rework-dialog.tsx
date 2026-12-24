import { useState, type FormEvent } from 'react';
import { Loader2, MessageSquareReply } from 'lucide-react';
import { toast } from 'sonner';
import { type AgentRole } from '@worklyn/shared';
import { AgentAvatar } from '@/components/agent-avatar';
import { useComposerFiles } from '@/components/chat/attachments';
import { FileTextarea } from '@/components/chat/file-textarea';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { errorMessage } from '@/lib/api';
import { useReworkTask } from '@/lib/queries';

interface ReworkTarget {
  id: string;
  title: string;
  role: AgentRole;
}

/** Send a result back to its agent with a comment. Opens when `task` is set. */
export function ReworkDialog({
  task,
  onClose,
}: {
  task: ReworkTarget | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={task !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        {task && <ReworkForm key={task.id} task={task} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function ReworkForm({ task, onClose }: { task: ReworkTarget; onClose: () => void }) {
  const [comment, setComment] = useState('');
  const [remember, setRemember] = useState(false);
  const rework = useReworkTask();
  const attach = useComposerFiles();

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!comment.trim() || attach.uploading) return;
    rework.mutate(
      { id: task.id, comment, remember, attachmentIds: attach.ready },
      {
        onSuccess: () => {
          toast.success('Sent back for rework', {
            description: 'The agent continues on the same branch.',
          });
          onClose();
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <DialogHeader className="flex-row items-center gap-3 text-left">
        <AgentAvatar role={task.role} size={40} state="thinking" />
        <div>
          <DialogTitle>Request changes</DialogTitle>
          <DialogDescription className="line-clamp-1">{task.title}</DialogDescription>
        </div>
      </DialogHeader>
      <FileTextarea
        attach={attach}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        rows={5}
        autoFocus
        placeholder="What should the agent change? Be specific: what's wrong and what you expect instead."
        aria-label="Feedback for the agent"
      />
      <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-muted-foreground">
        <Checkbox checked={remember} onCheckedChange={(checked) => setRemember(checked === true)} />
        Remember this for future tasks in this project
      </label>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!comment.trim() || attach.uploading || rework.isPending}>
          {rework.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <MessageSquareReply className="h-4 w-4" />
          )}
          Send to agent
        </Button>
      </DialogFooter>
    </form>
  );
}
