export async function clearCacheAndReloadApp(options?: {
  markUpdated?: boolean;
}): Promise<void> {
  try {
    if (options?.markUpdated && typeof localStorage !== 'undefined') {
      localStorage.setItem('moneyledger_pending_update_notice', '1');
    }

    if (typeof window !== 'undefined' && 'caches' in window) {
      const cacheNames = await caches.keys();
      await Promise.all(cacheNames.map((name) => caches.delete(name)));
    }

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((reg) => reg.unregister()));
    }

    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.clear();
    }

    if (typeof document !== 'undefined' && document.cookie) {
      const cookies = document.cookie.split(';');
      for (const cookie of cookies) {
        const eqPos = cookie.indexOf('=');
        const name = eqPos > -1 ? cookie.slice(0, eqPos).trim() : cookie.trim();
        if (name) {
          document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`;
        }
      }
    }
  } catch (err) {
    console.warn('Error clearing cache:', err);
  }

  setTimeout(() => {
    const cleanUrl = window.location.origin + window.location.pathname;
    window.location.replace(`${cleanUrl}?v=${Date.now()}`);
  }, 300);
}
