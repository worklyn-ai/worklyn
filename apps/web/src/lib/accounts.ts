import { toast } from 'sonner';
import { ApiRequestError, errorMessage } from '@/lib/api';
import { useEffect, useState } from 'react';

/**
 * "Your accounts" (D113) opens from anywhere: the profile menu, a "connect your account"
 * prompt at the moment one is needed, or the return from a sign-in page.
 */
const EVENT = 'worklyn:open-accounts';

export function openMyAccounts() {
  window.dispatchEvent(new Event(EVENT));
}

export function useMyAccountsOpen(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(EVENT, show);
    return () => window.removeEventListener(EVENT, show);
  }, []);
  return [open, setOpen];
}

/** Errors that mean "connect your account to do this as you". */
export const NEEDS_ACCOUNT = new Set(['git_not_connected', 'worker_offline']);

/**
 * Show an error; when it is about a missing account, offer to connect one right there (D113)
 * instead of sending people to look for it.
 */
export function toastAccountError(err: unknown) {
  const message = errorMessage(err);
  if (err instanceof ApiRequestError && NEEDS_ACCOUNT.has(err.code)) {
    toast.error(message, {
      duration: 10_000,
      action: { label: 'Your accounts', onClick: openMyAccounts },
    });
    return;
  }
  toast.error(message);
}
