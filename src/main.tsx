import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { ErrorBoundary } from './components/ErrorBoundary';
import App from './App.tsx';
import './index.css';

if ('serviceWorker' in navigator) {
  if (import.meta.env.DEV) {
    navigator.serviceWorker.register('/sw-push.js').catch((error) => {
      console.warn('Service worker registration failed:', error);
    });
  } else {
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) {
        try {
          localStorage.setItem('moneyledger_pending_update_notice', '1');
        } catch {
          // ignore storage errors
        }
      }
    });

    registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        if (!registration) return;
        let lastUpdateCheck = Date.now();
        const checkForSwUpdate = () => {
          const now = Date.now();
          if (now - lastUpdateCheck < 60 * 1000) return;
          lastUpdateCheck = now;
          registration.update().catch(() => {});
        };
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            checkForSwUpdate();
          }
        });
        window.setInterval(() => {
          registration.update().catch(() => {});
        }, 5 * 60 * 1000);
      },
      onRegisterError(error) {
        console.warn('Service worker registration failed:', error);
      },
    });
  }
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
