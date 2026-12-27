import { useEffect, useState } from 'react';
import { ArrowLeft, KeyRound, Loader2, Monitor, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { appWindow } from '@/lib/app-window';
import { AuthLayout } from './auth-layout';

const Command = ({ children }: { children: string }) => (
  <code className="mt-1.5 block w-fit max-w-full overflow-x-auto rounded-md border bg-muted/40 px-2 py-1 font-mono text-xs text-foreground">
    {children}
  </code>
);

/**
 * What to do about a forgotten password (D250). It says the same to everyone: a page anyone can
 * open must not tell who has an account here.
 */
export function ForgotPage({ email, onBack }: { email: string; onBack: () => void }) {
  // Only the app knows whether the Worklyn on screen is the one on this computer.
  const [here, setHere] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    void appWindow?.canReset?.().then(setHere, () => undefined);
  }, []);
  const reset = async () => {
    setBusy(true);
    setProblem(null);
    // When it works, the app opens the page to choose the new one.
    const said = await appWindow?.reset?.(email).catch(() => 'That did not work. Try again.');
    setBusy(false);
    setProblem(said ?? null);
  };

  return (
    <AuthLayout title="Forgot your password?" subtitle="Your projects and data are safe.">
      <ul className="flex flex-col gap-5 text-sm">
        <li className="flex gap-3">
          <Users className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <p className="font-medium">Someone else runs this Worklyn</p>
            <p className="mt-1 text-muted-foreground">
              Ask an owner for a link: Settings, Team, then the key next to your name.
            </p>
          </div>
        </li>
        <li className="flex gap-3">
          <Monitor className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <p className="font-medium">It runs on your computer</p>
            {here ? (
              <>
                <p className="mt-1 text-muted-foreground">
                  You can choose a new password now{email.trim() && ` for ${email.trim()}`}. This
                  computer asks for its own password or PIN first.
                </p>
                <Button size="sm" className="mt-3" disabled={busy} onClick={() => void reset()}>
                  {busy ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <KeyRound className="size-3.5" />
                  )}
                  Reset password
                </Button>
                {problem && (
                  <p role="alert" className="mt-2 text-sm text-destructive">
                    {problem}
                  </p>
                )}
              </>
            ) : (
              <div className="mt-1 text-muted-foreground">
                On that computer, use “Forgot password?” in the Worklyn app, or a terminal:
                <Command>npx worklyn@latest reset-password</Command>
                <p className="mt-2.5">With Docker:</p>
                <Command>docker exec -it worklyn worklyn reset-password</Command>
              </div>
            )}
          </div>
        </li>
      </ul>
      <Button variant="ghost" className="mt-7 -ml-3 w-fit" onClick={onBack}>
        <ArrowLeft className="h-4 w-4" />
        Back to sign in
      </Button>
    </AuthLayout>
  );
}
