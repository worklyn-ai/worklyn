import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Pipette } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { hexToHsv, hsvToHex, parseHex, type Hsv } from '@/lib/color';
import { cn } from '@/lib/utils';

const unit = (n: number) => Math.min(1, Math.max(0, n));

/** Any colour (D212): a round button like the ready-made colours, opening a picker. */
export function ColorPicker({
  value,
  active,
  onChange,
}: {
  value: string;
  /** The colour in use was picked here, not from the ready-made ones. */
  active: boolean;
  onChange: (hex: string) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={active ? `Your own colour, ${value}` : 'Pick your own colour'}
          title="Your own colour"
          className={cn(
            'relative flex size-6 items-center justify-center rounded-full outline-none transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring',
            active && 'ring-2 ring-foreground/40 ring-offset-2 ring-offset-background',
          )}
          style={{
            background:
              'conic-gradient(#f87171, #facc15, #34d399, #38bdf8, #a78bfa, #f472b6, #f87171)',
          }}
        >
          <span
            className="flex size-4.5 items-center justify-center rounded-full bg-background"
            style={active ? { background: value } : undefined}
          >
            {!active && <Pipette className="size-3" strokeWidth={1.75} aria-hidden />}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-60 p-3">
        <Picker value={value} onChange={onChange} />
      </PopoverContent>
    </Popover>
  );
}

function Picker({ value, onChange }: { value: string; onChange: (hex: string) => void }) {
  // Kept here, not read back from the hex: a grey or black has no hue to come back to.
  const [hsv, setHsv] = useState(() => hexToHsv(value));
  const [text, setText] = useState(value);
  const set = (next: Hsv) => {
    setHsv(next);
    const hex = hsvToHex(next);
    setText(hex);
    onChange(hex);
  };

  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    set({
      ...hsv,
      s: unit((e.clientX - box.left) / box.width),
      v: 1 - unit((e.clientY - box.top) / box.height),
    });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    const move = {
      ArrowLeft: { s: hsv.s - step },
      ArrowRight: { s: hsv.s + step },
      ArrowUp: { v: hsv.v + step },
      ArrowDown: { v: hsv.v - step },
    }[e.key];
    if (!move) return;
    e.preventDefault();
    const next = { ...hsv, ...move };
    set({ ...next, s: unit(next.s), v: unit(next.v) });
  };

  return (
    <div className="flex flex-col gap-3">
      <div
        role="slider"
        aria-label="Strength and brightness"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(hsv.s * 100)}
        aria-valuetext={`Strength ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
        tabIndex={0}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          pick(e);
        }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && pick(e)}
        onKeyDown={onKeyDown}
        className="relative h-36 cursor-crosshair touch-none rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{
          background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hsv.h} 100% 50%))`,
        }}
      >
        <span
          className="pointer-events-none absolute size-4 -translate-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.35)]"
          style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: text }}
        />
      </div>
      <input
        type="range"
        aria-label="Colour"
        min={0}
        max={360}
        value={hsv.h}
        onChange={(e) => set({ ...hsv, h: Number(e.target.value) })}
        className="range-input hue-input w-full"
      />
      <Input
        aria-label="Colour code"
        value={text}
        spellCheck={false}
        maxLength={7}
        aria-invalid={parseHex(text) === null}
        onChange={(e) => {
          setText(e.target.value);
          const hex = parseHex(e.target.value);
          if (!hex) return;
          setHsv(hexToHsv(hex));
          onChange(hex);
        }}
        className="h-8 font-mono text-xs"
      />
    </div>
  );
}
