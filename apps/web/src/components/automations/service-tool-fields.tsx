import { Loader2, TriangleAlert } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Pick } from '@/components/ui/select';
import { errorMessage } from '@/lib/api';
import { useConnectors, useServiceTools } from '@/lib/queries';

export interface ServiceToolValue {
  serviceId: string;
  tool: string;
  args: Record<string, string>;
}

/**
 * Pick a connected service, one of its tools, and fill its arguments (D116). With `readOnly`,
 * only tools that read are offered (for "new item in a service").
 */
export function ServiceToolFields({
  value,
  onChange,
  readOnly = false,
  argHint,
}: {
  value: ServiceToolValue;
  onChange: (value: ServiceToolValue) => void;
  readOnly?: boolean;
  argHint?: string;
}) {
  const services = (useConnectors().data ?? []).filter((c) => c.enabled);
  const tools = useServiceTools(value.serviceId || null);
  const offered = (tools.data ?? []).filter((t) => !readOnly || t.readOnly);
  const chosen = offered.find((t) => t.name === value.tool);
  const argNames = [...new Set([...(chosen?.args ?? []), ...Object.keys(value.args)])];

  if (!services.length) {
    return (
      <p className="text-xs text-muted-foreground">
        Connect a service in Settings → Integrations first (Jira, Linear, Notion…).
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Pick
          aria-label="Service"
          value={value.serviceId}
          placeholder="Pick a service"
          onChange={(serviceId) => onChange({ serviceId, tool: '', args: {} })}
          options={services.map((c) => ({ value: c.id, label: c.name }))}
        />
        {tools.isFetching ? (
          <span className="flex h-9 items-center gap-2 px-3 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
            Loading its tools…
          </span>
        ) : (
          <Pick
            aria-label="Tool"
            value={value.tool}
            placeholder={value.serviceId ? 'Pick a tool' : 'Pick a service first'}
            disabled={!value.serviceId || !offered.length}
            onChange={(tool) => onChange({ ...value, tool, args: {} })}
            options={offered.map((t) => ({
              value: t.name,
              label: (
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate font-mono text-xs">{t.name}</span>
                  {!t.readOnly && <span className="text-[11px] text-amber-600">changes</span>}
                </span>
              ),
            }))}
          />
        )}
      </div>
      {tools.isError && (
        <p className="flex gap-1.5 text-xs text-destructive">
          <TriangleAlert className="mt-px size-3.5 shrink-0" />
          {errorMessage(tools.error)}
        </p>
      )}
      {chosen?.description && <p className="text-xs text-muted-foreground">{chosen.description}</p>}
      {argNames.length > 0 && (
        <div className="flex flex-col gap-2">
          {argNames.map((name) => (
            <label
              key={name}
              className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[9rem_1fr]"
            >
              <span className="truncate font-mono text-xs text-muted-foreground">{name}</span>
              <Input
                value={value.args[name] ?? ''}
                spellCheck={false}
                className="font-mono text-[13px]"
                placeholder="Leave empty to skip"
                onChange={(e) => {
                  const args = { ...value.args, [name]: e.target.value };
                  if (!e.target.value) delete args[name];
                  onChange({ ...value, args });
                }}
              />
            </label>
          ))}
          {argHint && <p className="text-xs text-muted-foreground">{argHint}</p>}
        </div>
      )}
    </div>
  );
}
