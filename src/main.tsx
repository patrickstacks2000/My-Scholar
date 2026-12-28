import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { reportClientError } from './utils/telemetry.ts';
import './index.css';

if (typeof window !== 'undefined') {
  window.addEventListener('error', (event) => {
    reportClientError(event.error ?? event.message, {
      eventType: 'crash',
      metadata: {
        filename: event.filename || undefined,
        lineno: event.lineno || undefined,
      },
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    reportClientError(event.reason ?? 'Unhandled promise rejection', {
      eventType: 'error',
      metadata: { kind: 'unhandledrejection' },
    });
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      const payload = event.data as { type?: string; section?: string; url?: string } | null;
      if (payload?.type === 'MYSCHOLAR_PUSH_NAVIGATE') {
        window.dispatchEvent(
          new CustomEvent('myscholar:push-navigate', {
            detail: { section: payload.section, url: payload.url },
          })
        );
      }
    });

    if (import.meta.env.PROD) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
      });
    } else {
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => undefined);
    }
  }
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
