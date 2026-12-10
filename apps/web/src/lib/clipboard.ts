/**
 * Copy text, from any address Worklyn is opened on. Browsers allow the clipboard API only on
 * secure pages (https, or localhost), so teammates who open Worklyn at http://<LAN address>
 * can't use it: then the text is copied the older way, through a hidden text box. Resolves
 * true when it was copied.
 */
export async function copyText(text: string): Promise<boolean> {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* denied or unavailable: try the older way */
    }
  }
  return copyWithTextArea(text);
}

function copyWithTextArea(text: string): boolean {
  const box = document.createElement('textarea');
  box.value = text;
  // Off screen, read-only (no keyboard on phones), and not scrolling the page.
  box.setAttribute('readonly', '');
  box.style.position = 'fixed';
  box.style.top = '0';
  box.style.left = '-9999px';
  box.style.opacity = '0';
  const active = document.activeElement as HTMLElement | null;
  // Inside an open dialog, focus can't leave it: put the box there so it can be selected.
  const host = active?.closest('[role="dialog"]') ?? document.body;
  host.appendChild(box);
  box.select();
  box.setSelectionRange(0, text.length);
  let ok: boolean;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  box.remove();
  active?.focus?.();
  return ok;
}
