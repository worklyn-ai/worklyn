import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Whether this browser runs on Windows, for commands to copy. */
export const isWindows = () =>
  typeof navigator !== 'undefined' && navigator.platform.startsWith('Win');

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
