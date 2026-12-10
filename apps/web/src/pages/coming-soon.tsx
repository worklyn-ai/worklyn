import { Link, useLocation } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { EmptyMark } from '@/components/effects/empty-mark';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { findNavItem } from '@/lib/nav';

/** Placeholder for sections that arrive in later development steps. */
export function ComingSoonPage() {
  const { pathname } = useLocation();
  const nav = findNavItem(pathname);
  const Icon = nav?.icon;

  return (
    <div className="flex flex-col gap-8">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">{nav?.label ?? 'Not found'}</h1>
        <p className="mt-1 text-muted-foreground">
          {nav?.description ?? 'This page does not exist.'}
        </p>
      </header>

      <SpotlightCard className="flex flex-col items-center gap-5 px-6 py-20 text-center">
        <div className="relative">{Icon && <EmptyMark icon={Icon} />}</div>
        <div>
          <div className="text-lg font-semibold">{nav ? 'Coming soon' : 'Page not found'}</div>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
            {nav
              ? `${nav.label} is being built and will arrive in an upcoming update.`
              : 'Check the address, or head back to the dashboard.'}
          </p>
        </div>
        <Link
          to="/"
          className="glass inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition-colors hover:text-primary"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to dashboard
        </Link>
      </SpotlightCard>
    </div>
  );
}
