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

/** How many of a machine's models show at once; typing narrows the rest. */
const SHOWN_MODELS = 6;

/** The models that match every word typed, best first: those whose own name matches. */
export function matchModels(
  models: string[],
  query: string,
  names: Record<string, string> = {},
): string[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  const found = models.filter((m) => hit(`${m} ${names[m] ?? ''}`));
  const byName = (m: string) => hit(names[m] ?? m.slice(m.lastIndexOf('/') + 1));
  return [...found.filter(byName), ...found.filter((m) => !byName(m))];
}

/** The models the machines reported (D195), with a search once there are more than a few. */
export function ReportedModels({
  engine,
  models,
  names,
  value,
  onPick,
  render,
}: {
  engine: EngineId;
  models: string[];
  /** The AI's own names for them. */
  names?: Record<string, string>;
  value: string | null;
  onPick: (model: string) => void;
  /** One model's row, e.g. a menu item; a plain button when absent. */
  render?: (model: string, name: string, provider: string) => ReactNode;
}) {
  const [query, setQuery] = useState('');
  if (!models.length) return null;
  // The picked one is always in view.
  const found = matchModels(
    value && models.includes(value) ? [value, ...models.filter((m) => m !== value)] : models,
    query,
    names,
  );
  return (
    <div className="flex flex-col gap-0.5">
      {models.length > SHOWN_MODELS && (
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          // Typing here must not jump around the menu.
          onKeyDown={(e) => {
            if (e.key !== 'Escape') e.stopPropagation();
            if (e.key === 'Enter' && query.trim() && found[0]) onPick(found[0]);
          }}
          placeholder={`Search ${models.length} models…`}
          aria-label="Search models"
          className="mb-1 h-8 w-full rounded-md border bg-transparent px-2 text-sm outline-none focus:border-foreground/30"
        />
      )}
      {found.slice(0, SHOWN_MODELS).map((m) => {
        const name = names?.[m] ?? modelLabel(engine, m);
        const provider = m.slice(0, Math.max(0, m.indexOf('/')));
        if (render) return render(m, name, provider);
        return (
          <button
            key={m}
            type="button"
            title={m}
            aria-pressed={m === value}
            onClick={() => onPick(m)}
            className="relative flex w-full items-center rounded-sm py-1.5 pr-2 pl-8 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent"
          >
            <span className="absolute left-2.5 flex size-4 items-center justify-center">
              {m === value && <Check className="size-3.5" />}
            </span>
            <span className="truncate">{name}</span>
            <span className="ml-auto shrink-0 pl-3 text-xs text-muted-foreground">{provider}</span>
          </button>
        );
      })}
      {found.length > SHOWN_MODELS && (
        <p className="px-2 py-1 text-xs text-muted-foreground">
          {found.length - SHOWN_MODELS} more: type to narrow them down
        </p>
      )}
      {!found.length && <p className="px-2 py-1 text-xs text-muted-foreground">No model matches</p>}
    </div>
  );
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
  asking = false,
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
  /** For people who only ask (D243): the AIs that can answer, nothing about machines. */
  asking?: boolean;
  disabled?: boolean;
  align?: 'start' | 'end';
  className?: string;
}) {
  const overview = useAiOverview().data;
  const [custom, setCustom] = useState('');
  const [open, setOpen] = useState(false);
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
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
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
          const found = engineStatus(overview, id);
          const missing = found === 'Not installed';
          if (asking && missing && value.engine !== id) return null;
          const status = !asking
            ? found
            : found.startsWith('On ')
              ? 'Ready'
              : overview && !found.startsWith('Paused')
                ? 'Not available now'
                : found;
          const info = overview?.engines.find((e) => e.id === id);
          const reported = info?.models ?? [];
          // Worklyn's own short list only while no machine has said what it has (D197).
          const known = reported.length ? [] : engine.models;
          const extra =
            value.engine === id &&
            value.model &&
            !known.some((m) => m.id === value.model) &&
            !reported.includes(value.model)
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
              {known.map((m) => item({ engine: id, model: m.id }, m.label, m.hint))}
              <ReportedModels
                engine={id}
                models={reported}
                names={info?.modelNames}
                value={value.engine === id ? value.model : null}
                onPick={(model) => {
                  onChange({ engine: id, model });
                  setOpen(false);
                }}
                render={(model, name, provider) => item({ engine: id, model }, name, provider)}
              />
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
