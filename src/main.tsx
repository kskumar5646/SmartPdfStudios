import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { BASE_PATH, withBasePath } from './utilities/basePath';

// Remove legacy Workbox Service Workers/caches first, then register our zero-cache download streaming SW
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  (async () => {
    try {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        registrations.map((registration) => {
          const urls = [
            registration.active?.scriptURL || '',
            registration.installing?.scriptURL || '',
            registration.waiting?.scriptURL || '',
          ];
          const isDownloadSw = urls.some((u) => u.endsWith('/download-sw.js'));
          if (!isDownloadSw) {
            return registration.unregister().catch(() => false);
          }
          return Promise.resolve(false);
        })
      );

      // Register zero-cache native HTTP streaming download SW for reliable browser downloads on all devices
      if (window.isSecureContext) {
        const reg = await navigator.serviceWorker.register(withBasePath('/download-sw.js'), {
          scope: BASE_PATH,
          updateViaCache: 'none',
        });
        reg.update().catch(() => {});
      }
    } catch {
      // Service Worker unavailable (e.g. restricted private window)
    }
  })();

  if ('caches' in window) {
    caches
      .keys()
      .then((cacheNames) => {
        cacheNames
          .filter(
            (name) =>
              name.startsWith('workbox-') ||
              name.includes('fonts-cache') ||
              name.includes('precache')
          )
          .forEach((name) => {
            caches.delete(name).catch(() => {});
          });
      })
      .catch(() => {});
  }
}

createRoot(document.getElementById('root')!).render(<App />);
