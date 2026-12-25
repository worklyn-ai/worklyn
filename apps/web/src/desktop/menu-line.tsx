import { useEffect, useRef, useState } from 'react';
import { Menubar } from 'radix-ui';
import { appWindow, type AppMenu } from '@/lib/app-window';

/** File, Edit, View and Help in the window's top line, as in any Windows program (D232). */
export function MenuLine() {
  const [menus, setMenus] = useState<AppMenu[]>([]);
  const [open, setOpen] = useState('');
  /** Where the person was typing: Cut, Copy and Paste are for that place, not for the menu. */
  const was = useRef<HTMLElement | null>(null);
  const chosen = useRef<string | null>(null);

  const remember = () => {
    const at = document.activeElement;
    if (at instanceof HTMLElement && !at.closest('[role=menubar],[role=menu]')) was.current = at;
  };
  useEffect(() => {
    void appWindow?.menu().then(setMenus);
    return appWindow?.onMenu(() => {
      remember();
      setOpen((o) => (o ? '' : 'File'));
    });
  }, []);

  return (
    <Menubar.Root
      value={open}
      onValueChange={(value) => {
        if (value) void appWindow?.menu().then(setMenus);
        setOpen(value);
      }}
      onPointerDownCapture={remember}
      className="flex items-center"
    >
      {menus.map((menu) => (
        <Menubar.Menu key={menu.label} value={menu.label}>
          <Menubar.Trigger className="h-7 rounded-lg px-1.5 text-[13px] text-muted-foreground outline-none select-none hover:bg-foreground/8 hover:text-foreground focus-visible:bg-foreground/8 data-[state=open]:bg-foreground/10 data-[state=open]:text-foreground">
            {menu.label}
          </Menubar.Trigger>
          <Menubar.Portal>
            <Menubar.Content
              align="start"
              sideOffset={6}
              onCloseAutoFocus={(e) => {
                const id = chosen.current;
                if (!id && open) return;
                e.preventDefault();
                was.current?.focus({ preventScroll: true });
                chosen.current = null;
                if (id) appWindow?.choose(id);
              }}
              className="z-50 min-w-60 origin-top-left rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-lg shadow-black/8 data-[state=open]:animate-in data-[state=open]:duration-100 data-[state=open]:fade-in-0 dark:shadow-black/40"
            >
              {menu.items.map((item, i) =>
                item ? (
                  <Menubar.Item
                    key={item.id}
                    disabled={!item.enabled}
                    onSelect={() => (chosen.current = item.id)}
                    className="flex h-8 cursor-default items-center gap-8 rounded-lg px-2.5 text-[13px] outline-none select-none data-[disabled]:opacity-40 data-[highlighted]:bg-foreground/8"
                  >
                    <span className="flex-1">{item.label}</span>
                    {item.keys && (
                      <span className="text-xs text-muted-foreground">{item.keys}</span>
                    )}
                  </Menubar.Item>
                ) : (
                  <Menubar.Separator key={i} className="mx-2.5 my-1.5 h-px bg-border" />
                ),
              )}
            </Menubar.Content>
          </Menubar.Portal>
        </Menubar.Menu>
      ))}
    </Menubar.Root>
  );
}
