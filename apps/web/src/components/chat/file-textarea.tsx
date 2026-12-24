import { useRef, useState, type ComponentProps } from 'react';
import { Paperclip } from 'lucide-react';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { ComposerFiles, type useComposerFiles } from './attachments';

/**
 * A text box that also takes files and pictures (D213): pick, paste or drop them. For telling
 * an agent what to change, where a screenshot says more than words.
 */
export function FileTextarea({
  attach,
  className,
  ...props
}: ComponentProps<typeof Textarea> & { attach: ReturnType<typeof useComposerFiles> }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        setOver(false);
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        attach.add(e.dataTransfer.files);
      }}
      className={cn('rounded-md', over && 'ring-2 ring-primary/50')}
    >
      <Textarea
        {...props}
        className={className}
        onPaste={(e) => {
          if (!e.clipboardData.files.length) return;
          e.preventDefault();
          attach.add(e.clipboardData.files);
        }}
      />
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files?.length) attach.add(e.target.files);
          e.target.value = '';
        }}
      />
      <div className="mt-2">
        <ComposerFiles files={attach.files} onRemove={attach.remove} />
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 text-xs text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Paperclip className="h-3.5 w-3.5" />
          Attach files or paste a screenshot
        </button>
      </div>
    </div>
  );
}
