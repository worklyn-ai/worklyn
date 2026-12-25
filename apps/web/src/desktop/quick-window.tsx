import { useEffect, useState } from 'react';
import { isBuilder } from '@worklyn/shared';
import { appWindow } from '@/lib/app-window';
import { useMe } from '@/lib/queries';
import { Line } from './quick-ask';

/** Quick ask over whatever program you are in: one line, then the answer in Worklyn (D232). */
export function QuickWindow() {
  const me = useMe();
  // A fresh line each time it opens, with the projects of now; what was typed is kept.
  const [turn, setTurn] = useState(0);
  // Not signed in, or someone who doesn't build: show Worklyn itself.
  const noAsk = me.isSuccess && (me.data === null || !isBuilder(me.data.user.role));
  useEffect(() => {
    if (noAsk) appWindow?.open('/');
  }, [noAsk]);
  useEffect(() => {
    const onFocus = () => setTurn((t) => t + 1);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) appWindow?.hideQuick();
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('keydown', onKey);
    };
  }, []);
  if (!me.data || noAsk) return null;
  return (
    <div
      className="h-full p-3"
      // Beside the line is only empty glass.
      onPointerDown={(e) => e.target === e.currentTarget && appWindow?.hideQuick()}
    >
      <div className="flex flex-col gap-2 rounded-2xl border bg-popover p-2.5 text-popover-foreground">
        <Line key={turn} onSent={(path) => appWindow?.open(path)} />
      </div>
    </div>
  );
}
