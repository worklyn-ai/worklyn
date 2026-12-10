import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { Cpu, GitBranch, LockKeyhole, ShieldCheck, type LucideIcon } from 'lucide-react';
import { AGENT_ROLES } from '@worklyn/shared';
import { AgentAvatar } from '@/components/agent-avatar';
import { Backdrop } from '@/components/effects/backdrop';
import { AgentOrbit } from '@/components/effects/agent-orbit';
import { RobotField } from '@/components/effects/robot-field';
import { Logo } from '@/components/layout/logo';

const FEATURES: { icon: LucideIcon; text: string }[] = [
  { icon: ShieldCheck, text: 'You approve every plan, result and merge' },
  { icon: GitBranch, text: 'Each task works in its own git branch' },
  { icon: Cpu, text: 'Runs on your own machines' },
];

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
    <div className="relative flex min-h-screen items-start justify-center px-4 pb-10 pt-[8vh] lg:pt-[14vh]">
      <Backdrop />
      <RobotField />
      <div className="grid w-full max-w-5xl items-start gap-12 lg:grid-cols-2">
        <motion.section
          className="hidden flex-col gap-8 lg:flex"
          initial={{ opacity: 0, x: -16 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        >
          <Logo />
          <div>
            <h1 className="text-gradient text-5xl font-semibold leading-[1.05] tracking-tight">
              Your AI software team, supervised.
            </h1>
            <p className="mt-4 max-w-md text-lg text-muted-foreground">
              Give a goal. Agents plan, build and test it across your machines, and nothing ships
              without you.
            </p>
          </div>
          <motion.div
            className="-my-2"
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.8, delay: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            <AgentOrbit />
          </motion.div>
          <ul className="flex flex-col gap-3">
            {FEATURES.map((f) => (
              <li key={f.text} className="flex items-center gap-3 text-sm text-muted-foreground">
                <f.icon className="h-4 w-4 text-primary" strokeWidth={1.5} />
                {f.text}
              </li>
            ))}
          </ul>
        </motion.section>

        <motion.section
          className="glass border-beam mx-auto w-full max-w-md rounded-3xl p-8 sm:p-10"
          initial={{ opacity: 0, y: 16, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1], delay: 0.1 }}
        >
          <div className="mb-8 lg:hidden">
            <Logo />
          </div>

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
                  <AgentAvatar role={role} size={30} badge={false} />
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

          <h2 className="mt-7 text-[28px] font-semibold leading-tight tracking-tight">{title}</h2>
          <p className="mt-1.5 text-sm text-muted-foreground">{subtitle}</p>
          <div className="mt-8">{children}</div>

          <p className="mt-8 flex items-center gap-2 border-t pt-5 text-xs text-muted-foreground">
            <LockKeyhole className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            Self-hosted: your code and account stay on your own server.
          </p>
        </motion.section>
      </div>
    </div>
  );
}
