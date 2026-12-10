import { useState, type ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import {
  AUTO_AI,
  ENGINE_ORDER,
  ENGINES,
  MODEL_ID,
  modelLabel,
  type AiChoice,
  type AiOverview,
  type EngineId,
} from '@worklyn/shared';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAiOverview } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { AiLogo } from './ai-logo';

const same = (a: AiChoice, b: AiChoice) => a.engine === b.engine && a.model === b.model;

/** Short label for a choice: "Sonnet", "Gemini", "Auto". */
export function choiceShort(choice: AiChoice): string {
  if (!choice.engine) return 'Auto';
  return choice.model ? modelLabel(choice.engine, choice.model) : ENGINES[choice.engine].short;
}

/** "On 2 machines", "Paused (usage limit)", "Not installed". */
export function engineStatus(overview: AiOverview | undefined, id: EngineId): string {
  const e = overview?.engines.find((x) => x.id === id);
  if (!e) return '';
  if (e.paused) return 'Paused: usage limit';
  if (e.online) return e.online === 1 ? 'On 1 machine' : `On ${e.online} machines`;
  if (e.machines) return 'Machines offline';
  return 'Not installed';
}

/**
 * Pick a coding AI and model (D96): automatic, an AI with its own default model, or a model.
 * Shared by chats, tasks, agents and the workspace settings.
 */
export function AiPicker({
  value,
  onChange,
  title,
  automatic,
  variant = 'chip',
  allowCustom = false,
  disabled,
  align = 'start',
  className,
}: {
  value: AiChoice;
  onChange: (choice: AiChoice) => void;
  /** Heading in the menu, e.g. "AI for this chat". */
  title: string;
  /** What "Automatic" means here, e.g. "Use the workspace's AI". */
  automatic: ReactNode;
  variant?: 'chip' | 'field';
  /** Offer a field for any model id (agent and workspace settings). */
  allowCustom?: boolean;
  disabled?: boolean;
  align?: 'start' | 'end';
  className?: string;
}) {
  const overview = useAiOverview().data;
  const [custom, setCustom] = useState('');
  const customEngine: EngineId = value.engine ?? overview?.automatic ?? 'claude';
  const customOk = MODEL_ID.test(custom.trim());

  const item = (choice: AiChoice, label: ReactNode, hint?: ReactNode) => (
    <DropdownMenuItem
      key={`${choice.engine}:${choice.model}`}
      onSelect={() => onChange(choice)}
      className="gap-2 py-1.5 pl-8"
    >
      <span className="absolute left-2.5 flex size-4 items-center justify-center">
        {same(choice, value) && <Check className="size-3.5" />}
      </span>
      <span className="truncate">{label}</span>
      {hint && <span className="ml-auto pl-3 text-xs text-muted-foreground">{hint}</span>}
    </DropdownMenuItem>
  );

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={`${title}: ${choiceShort(value)}`}
        className={cn(
          'group inline-flex items-center gap-1.5 outline-none transition-colors disabled:opacity-50',
          'focus-visible:border-foreground/30',
          variant === 'chip'
            ? 'h-7 rounded-full border px-2.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground'
            : 'h-9 w-full rounded-md border bg-transparent px-3 text-sm hover:bg-accent/50',
          className,
        )}
      >
        <AiLogo engine={value.engine} className={variant === 'chip' ? 'size-3.5' : 'size-4'} />
        <span className="truncate">
          {variant === 'field' && value.engine
            ? `${ENGINES[value.engine].name}${value.model ? ` · ${modelLabel(value.engine, value.model)}` : ''}`
            : variant === 'field'
              ? 'Automatic'
              : choiceShort(value)}
        </span>
        <ChevronDown
          className={cn(
            'size-3 shrink-0 opacity-60 transition-transform group-data-[state=open]:rotate-180',
            variant === 'field' && 'ml-auto size-4',
          )}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        className="w-72 max-h-[min(32rem,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto"
      >
        <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
          {title}
        </DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => onChange(AUTO_AI)} className="gap-2 py-2 pl-8">
          <span className="absolute left-2.5 flex size-4 items-center justify-center">
            {!value.engine && <Check className="size-3.5" />}
          </span>
          <AiLogo engine={null} />
          <span className="min-w-0">
            <span className="block">Automatic</span>
            <span className="block truncate text-xs text-muted-foreground">{automatic}</span>
          </span>
        </DropdownMenuItem>
        {ENGINE_ORDER.map((id) => {
          const engine = ENGINES[id];
          const status = engineStatus(overview, id);
          const missing = status === 'Not installed';
          const extra =
            value.engine === id && value.model && !engine.models.some((m) => m.id === value.model)
              ? value.model
              : null;
          return (
            <div key={id} className={cn(missing && 'opacity-60')}>
              <DropdownMenuSeparator />
              <div className="flex items-center gap-2 px-2 pt-1.5 pb-1">
                <AiLogo engine={id} />
                <span className="text-sm font-medium">{engine.name}</span>
                <span className="ml-auto text-[11px] text-muted-foreground">{status}</span>
              </div>
              {item({ engine: id, model: null }, 'Default model', engine.vendor)}
              {engine.models.map((m) => item({ engine: id, model: m.id }, m.label, m.hint))}
              {extra && item({ engine: id, model: extra }, extra, 'Custom')}
            </div>
          );
        })}
        {allowCustom && (
          <>
            <DropdownMenuSeparator />
            <form
              className="flex items-center gap-1.5 p-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (!customOk) return;
                onChange({ engine: customEngine, model: custom.trim() });
                setCustom('');
              }}
            >
              <input
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                // Typing here must not jump around the menu.
                onKeyDown={(e) => e.stopPropagation()}
                placeholder={`Other ${ENGINES[customEngine].short} model…`}
                aria-label={`Other ${ENGINES[customEngine].name} model`}
                className="h-8 min-w-0 flex-1 rounded-md border bg-transparent px-2 text-sm outline-none focus:border-foreground/30"
              />
              <button
                type="submit"
                disabled={!customOk}
                className="h-8 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground disabled:opacity-40"
              >
                Use
              </button>
            </form>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
