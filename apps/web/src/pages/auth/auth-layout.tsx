import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { Cpu, GitBranch, LockKeyhole, ShieldCheck, type LucideIcon } from 'lucide-react';
import { AGENT_ROLES } from '@worklyn/shared';
import { AgentAvatar } from '@/components/agent-avatar';
import { FlowLine } from '@/components/effects/flow-line';
import { LineDuet } from '@/components/effects/line-duet';
import { Logo } from '@/components/layout/logo';

const FEATURES: { icon: LucideIcon; text: string }[] = [
  { icon: ShieldCheck, text: 'You approve every plan, result and merge' },
  { icon: GitBranch, text: 'Each task works in its own git branch' },
  { icon: Cpu, text: 'Runs on your own machines' },
];

/**
 * Sign-in, first-run setup and invites: a split page with no card (D181). The brand panel sits
 * on the left on wide screens; the form stands on the page itself, with room around it.
 */
export function AuthLayout({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <div className="relative isolate grid min-h-screen overflow-hidden lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      {/* Backdrop: the brand panel's tone, then the flow line across the whole page (D184). */}
      <div
        aria-hidden
        className="absolute inset-0 -z-10 hidden lg:grid lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]"
      >
        <div className="border-r bg-card" />
      </div>
      <FlowLine className="pointer-events-none absolute inset-0 -z-10 hidden h-full w-full lg:block" />
      <motion.aside
        className="hidden px-12 py-10 lg:block xl:px-16"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.5 }}
      >
        <div className="mx-auto flex h-full w-full max-w-3xl flex-col justify-between gap-10">
          <Logo />
          <div className="flex flex-col items-center gap-10 xl:flex-row xl:justify-between">
            <div className="max-w-md">
              <h1 className="text-5xl font-semibold leading-[1.05] tracking-tight">
                Your AI software team, supervised.
              </h1>
              <p className="mt-4 text-lg text-muted-foreground">
                Give a goal. Agents plan, build and test it across your machines, and nothing ships
                without you.
              </p>
            </div>
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.8, delay: 0.2, ease: [0.22, 1, 0.36, 1] }}
            >
              <LineDuet className="h-auto w-[340px] max-w-full xl:w-[420px]" />
            </motion.div>
          </div>
          <ul className="grid gap-x-6 gap-y-3 border-t pt-6 xl:grid-cols-3">
            {FEATURES.map((f) => (
              <li key={f.text} className="flex items-start gap-2.5 text-sm text-muted-foreground">
                <f.icon className="mt-0.5 h-4 w-4 shrink-0 text-ember" strokeWidth={1.5} />
                {f.text}
              </li>
            ))}
          </ul>
        </div>
      </motion.aside>

      <main className="flex min-h-screen flex-col px-6 py-8 sm:px-12 lg:py-10">
        <div className="lg:hidden">
          <Logo />
        </div>
        <div className="flex flex-1 items-center justify-center py-12">
          <motion.div
            className="w-full max-w-sm"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1], delay: 0.1 }}
          >
            {/* The team is standing by */}
            <div className="flex items-center gap-3">
              <div className="flex -space-x-2">
                {AGENT_ROLES.map((role, i) => (
                  <motion.span
                    key={role}
                    className="rounded-full bg-background p-0.5 ring-1 ring-border"
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: 0.35 + i * 0.06 }}
                  >
                    <AgentAvatar role={role} size={28} badge={false} />
                  </motion.span>
                ))}
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="relative flex h-1.5 w-1.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-60" />
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-success" />
                </span>
                {AGENT_ROLES.length} agents standing by
              </span>
            </div>

            <h2 className="mt-8 text-3xl font-semibold leading-tight tracking-tight">{title}</h2>
            <p className="mt-2 text-sm text-muted-foreground">{subtitle}</p>
            <div className="mt-8">{children}</div>
          </motion.div>
        </div>
        <p className="mx-auto flex w-full max-w-sm items-center gap-2 text-xs text-muted-foreground">
          <LockKeyhole className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
          Self-hosted: your code and account stay on your own server.
        </p>
      </main>
    </div>
  );
}
