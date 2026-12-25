import { appWindow } from '@/lib/app-window';

/**
 * The app's terminal lies over the window's lower edge (D233). The page ends above it, but the
 * browser still counts the whole window as room for menus: tell it what is really left, so a
 * menu near the edge opens upwards instead of behind the terminal.
 */
export function watchBelow() {
  const view = window.visualViewport;
  if (!appWindow?.onBelow || !view) return;
  const whole = Object.getOwnPropertyDescriptor(VisualViewport.prototype, 'height')?.get;
  if (!whole) return;
  let below = 0;
  Object.defineProperty(view, 'height', { get: () => (whole.call(view) as number) - below });
  appWindow.onBelow((px) => {
    below = px;
    window.dispatchEvent(new Event('resize'));
  });
}
