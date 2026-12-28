import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import '@fontsource-variable/outfit';
import './desktop.css';
import { ProblemGuard } from '@/components/problem-guard';
import { Toaster } from '@/components/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { setupToken } from '@/lib/setup-token';
import { ThemeProvider } from '@/lib/theme';
import { watchBelow } from './below';
import { Desktop } from './desktop';
import { QuickWindow } from './quick-window';

// Quick ask over other programs is a window of its own (D232).
const quick = new URLSearchParams(window.location.search).has('quick');
if (quick) document.documentElement.classList.add('dt-quick');

watchBelow();

// Take the one-time setup token out of the address before anything renders.
setupToken();

const client = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <QueryClientProvider client={client}>
        <ThemeProvider>
          <TooltipProvider delayDuration={400}>
            <ProblemGuard>{quick ? <QuickWindow /> : <Desktop />}</ProblemGuard>
            <Toaster />
          </TooltipProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </MotionConfig>
  </StrictMode>,
);
