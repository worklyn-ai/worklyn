import {
  Fragment,
  lazy,
  memo,
  Suspense,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type PointerEvent as ReactPointerEvent,
  type SetStateAction,
} from 'react';
import { Route, Routes } from 'react-router';
import { ArrowLeft, ArrowRight, Columns2, Globe, X } from 'lucide-react';
import { LayoutGroup } from 'motion/react';
import { DetailLoading } from '@/components/ui/loading';
import { ProblemGuard } from '@/components/problem-guard';
import { useBusinessView } from '@/lib/business-view';
import { OnDesk } from '@/lib/on-desk';
import { cn } from '@/lib/utils';
import { ChatPage } from '@/pages/chat';
import { routes } from '@/routes';
import { close, go, placeOf, step, type Desk, type Place } from './desk';
import { IconButton } from './icon-button';
import { PlaceIcon, PlaceRouter, PlaceTitle } from './place';
import { StartHere } from './start-here';

/** The smallest a pane gets when the line beside it is dragged. */
const MIN_DRAG = 300;

/** Pages that fill their pane and scroll inside: a chat, and a task's work. */
const FULL = /^\/(chat([/?#]|$)|tasks\/)/;

const BusinessPages = lazy(async () => ({
  default: (await import('@/components/business/business-pages')).BusinessPages,
}));

const Page = memo(function Page({ full }: { full: boolean }) {
  const business = useBusinessView();
  return (
    <div className={cn('h-full', full ? 'overflow-hidden' : 'overflow-y-auto')}>
      <div className={full ? 'h-full' : 'mx-auto w-full max-w-6xl px-5 py-6'}>
        <Suspense fallback={<DetailLoading />}>
          {business ? (
            <BusinessPages />
          ) : (
            <Routes>
              <Route path="chat" element={<ChatPage welcome={<StartHere />} />} />
              {routes.map(([path, Screen]) => (
                <Route key={path} path={path} element={<Screen />} />
              ))}
            </Routes>
          )}
        </Suspense>
      </div>
    </div>
  );
});

/** Whatever is shown, side by side; the lines between can be moved. */
export function Panes({
  desk,
  onDesk,
  onRoom,
  onBeside,
}: {
  desk: Desk;
  onDesk: Dispatch<SetStateAction<Desk>>;
  onRoom: (width: number) => void;
  onBeside: (path: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Record<string, number>>({});

  useEffect(() => {
    const seen = new ResizeObserver(([e]) => e && onRoom(e.contentRect.width));
    seen.observe(box.current!);
    return () => seen.disconnect();
  }, [onRoom]);

  /** Only two widths change while the line moves; React hears about it when it is let go. */
  const drag = (e: ReactPointerEvent, left: string, right: string) => {
    e.preventDefault();
    const pane = (id: string) => box.current!.querySelector<HTMLElement>(`[data-pane="${id}"]`)!;
    const [a, b] = [pane(left), pane(right)];
    const startX = e.clientX;
    const before = a.offsetWidth;
    const both = before + b.offsetWidth;
    const grow = Number(a.style.flexGrow) + Number(b.style.flexGrow);
    const min = Math.min(MIN_DRAG, both / 2);
    let next = Number(a.style.flexGrow);
    const onMove = (ev: PointerEvent) => {
      const w = Math.min(both - min, Math.max(min, before + ev.clientX - startX));
      next = (grow * w) / both;
      a.style.flexGrow = String(next);
      b.style.flexGrow = String(grow - next);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.body.classList.remove('cursor-col-resize', 'select-none');
      setSize((old) => ({ ...old, [left]: next, [right]: grow - next }));
    };
    document.body.classList.add('cursor-col-resize', 'select-none');
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const many = desk.shown.length > 1;
  return (
    <main ref={box} className="flex min-h-0 min-w-0 flex-1 pr-2">
      {desk.shown.map((id, i) => {
        const tab = desk.tabs.find((t) => t.id === id)!;
        const place = placeOf(tab);
        return (
          <Fragment key={id}>
            {i > 0 && (
              <div
                role="separator"
                aria-orientation="vertical"
                onPointerDown={(e) => drag(e, desk.shown[i - 1]!, id)}
                onDoubleClick={() => setSize({})}
                className="group flex w-2 shrink-0 cursor-col-resize touch-none items-center justify-center"
              >
                <span className="h-10 w-0.5 rounded-full bg-foreground/25 opacity-0 transition-opacity group-hover:opacity-100" />
              </div>
            )}
            <section
              data-pane={id}
              data-front={many && desk.front === id}
              onPointerDownCapture={() =>
                desk.front !== id && onDesk((d) => (d.shown.includes(id) ? { ...d, front: id } : d))
              }
              style={{ flexGrow: size[id] ?? 1, flexBasis: 0 }}
              className="dt-pane flex min-w-0 animate-in flex-col duration-200 fade-in-0"
            >
              <div className="flex h-10 shrink-0 items-center gap-0.5 border-b px-1.5">
                <IconButton
                  icon={ArrowLeft}
                  label="Back"
                  keys="Alt ←"
                  disabled={tab.at === 0}
                  onClick={() => onDesk((d) => step(d, id, -1))}
                />
                <IconButton
                  icon={ArrowRight}
                  label="Forward"
                  keys="Alt →"
                  disabled={tab.at === tab.stack.length - 1}
                  onClick={() => onDesk((d) => step(d, id, 1))}
                />
                <PaneTitle place={place} />
                <IconButton
                  icon={Globe}
                  label="Open in the browser"
                  onClick={() => window.open(place.path, '_blank', 'noopener')}
                />
                {many ? (
                  <IconButton
                    icon={X}
                    label="Close"
                    keys="Ctrl W"
                    onClick={() => onDesk((d) => close(d, id))}
                  />
                ) : (
                  <IconButton
                    icon={Columns2}
                    label="Something beside it"
                    onClick={() => onBeside(place.path === '/chat' ? '/tasks' : '/chat')}
                  />
                )}
              </div>
              <div className="dt-page min-h-0 flex-1">
                <PlaceRouter
                  place={place}
                  onGo={(path, how) => onDesk((d) => go(d, id, path, how))}
                  onStep={(by) => onDesk((d) => step(d, id, by))}
                >
                  {/* The same page open twice: each moves its own marks. */}
                  <LayoutGroup id={id}>
                    <OnDesk value>
                      <ProblemGuard at={place.path}>
                        <Page full={FULL.test(place.path)} />
                      </ProblemGuard>
                    </OnDesk>
                  </LayoutGroup>
                </PlaceRouter>
              </div>
            </section>
          </Fragment>
        );
      })}
    </main>
  );
}

function PaneTitle({ place }: { place: Place }) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2 px-1.5 text-[13px] font-medium">
      <PlaceIcon path={place.path} className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate">
        <PlaceTitle path={place.path} />
      </span>
    </span>
  );
}
