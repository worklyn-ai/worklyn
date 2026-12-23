import { useState } from 'react';
import { List, Workflow } from 'lucide-react';
import type { AutomationRun, FlowStep } from '@worklyn/shared';
import { cn } from '@/lib/utils';
import { FlowBuilder } from './flow-builder';
import { FlowCanvasEditor } from './flow-canvas-editor';

type View = 'canvas' | 'list';
const VIEW_KEY = 'worklyn:flow-view';

/** The flow as a canvas or as a list (D117): the same steps, whichever reads better. */
export function FlowView({
  flow,
  onChange,
  canCommand,
  error,
  trigger,
  storageKey,
  lastRun,
  tall = null,
}: {
  flow: FlowStep[];
  onChange: (flow: FlowStep[]) => void;
  canCommand: boolean;
  error?: string | undefined;
  trigger: string;
  storageKey: string;
  lastRun: AutomationRun | null;
  /** The canvas's height when it has the room (D207); null = its normal one. */
  tall?: number | null;
}) {
  const [view, setView] = useState<View>(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'canvas';
    } catch {
      return 'canvas';
    }
  });
  const choose = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* not remembered */
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        {error ? <p className="text-xs text-destructive">{error}</p> : <span />}
        <div
          className="inline-flex items-center rounded-lg border p-0.5"
          role="group"
          aria-label="Show the flow as"
        >
          {(
            [
              ['canvas', 'Canvas', Workflow],
              ['list', 'List', List],
            ] as const
          ).map(([v, label, Icon]) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => choose(v)}
              className={cn(
                'inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors',
                view === v
                  ? 'bg-accent text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Icon className="size-3.5" aria-hidden />
              {label}
            </button>
          ))}
        </div>
      </div>
      {view === 'canvas' ? (
        <FlowCanvasEditor
          flow={flow}
          onChange={onChange}
          canCommand={canCommand}
          trigger={trigger}
          storageKey={storageKey}
          lastRun={lastRun}
          tall={tall}
        />
      ) : (
        <FlowBuilder flow={flow} onChange={onChange} canCommand={canCommand} />
      )}
    </div>
  );
}
