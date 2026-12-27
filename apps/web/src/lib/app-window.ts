/** File, Edit, View or Help; null is a line between entries. */
export interface AppMenu {
  label: string;
  items: ({ id: string; label: string; keys: string | null; enabled: boolean } | null)[];
}

/** What the desktop app's window can do for a page (D232); null in a browser. */
interface AppWindow {
  /** The colours of the window's own buttons and menus; system: the person follows Windows. */
  look: (dark: boolean, system: boolean) => void;
  /** Show a place in the main window. */
  open: (path: string) => void;
  hideQuick: () => void;
  /** Whether someone is signed in: they have a terminal (D247). An older app has none of these. */
  builds?: (yes: boolean) => void;
  /** Open a terminal; for a project, in its folder on this computer. */
  terminal?: (project?: { id: string; name: string; folder: string | null }) => void;
  /** How much of the window's lower edge the terminal covers, in pixels. */
  onBelow?: (tell: (px: number) => void) => () => void;
  /**
   * Open the list of workspaces at this place in the window (D236). The app draws it: a server's
   * page never learns which others someone has.
   */
  workspaces?: (x: number, y: number) => void;
  /** Let this Worklyn's work run on this computer. The app asks the person; true when they agree. */
  lend?: (token: string) => Promise<boolean>;
  /** Whether the Worklyn on screen is the one on this computer, so its passwords can be reset (D250). */
  canReset?: () => Promise<boolean>;
  /** Asks the person, then opens the page to choose a new password; else says what went wrong. */
  reset?: (email: string) => Promise<string | null>;
  /** File, Edit, View and Help, as they are now. */
  menu: () => Promise<AppMenu[]>;
  choose: (id: string) => void;
  /** Alt was pressed: open the menu. */
  onMenu: (show: () => void) => () => void;
  /** A menu entry was chosen: act as if its key was pressed. */
  onPress: (press: (key: KeyboardEventInit) => void) => () => void;
  /** A place asked for from outside, e.g. Quick ask. Returns how to stop listening. */
  onOpen: (go: (path: string) => void) => () => void;
}

export const appWindow = (globalThis as { worklynWindow?: AppWindow }).worklynWindow ?? null;

/** Hands a link to the desktop app (D236), which asks the person before it does anything. */
export const inAppLink = (link: string) => `worklyn://open?link=${encodeURIComponent(link)}`;
/** Whether "Open in the Worklyn app" makes sense here: a browser on Windows or Linux. */
export const mayHaveApp =
  !appWindow && /Windows|X11;.*Linux/.test(globalThis.navigator?.userAgent ?? '');

/** The desktop's screens, opened at this place. */
export const deskAt = (path: string) =>
  path === '/' ? '/desktop' : `/desktop?open=${encodeURIComponent(path)}`;
