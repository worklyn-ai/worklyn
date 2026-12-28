import { StrictMode } from 'react';
import { registerServiceWorker } from '@/lib/notify';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import '@fontsource-variable/outfit';
import { ProblemGuard } from '@/components/problem-guard';
import { App } from './App';
import './index.css';
import { setupToken } from './lib/setup-token';

// Take the one-time setup token out of the address bar before anything renders.
setupToken();

const root = document.getElementById('root');
if (!root) throw new Error('Root element #root not found');

// Installable as an app where the browser allows it (D153).
registerServiceWorker();

createRoot(root).render(
  <StrictMode>
    {/* Honors the OS "reduce motion" setting for every animation. */}
    <MotionConfig reducedMotion="user">
      <ProblemGuard>
        <App />
      </ProblemGuard>
    </MotionConfig>
  </StrictMode>,
);
