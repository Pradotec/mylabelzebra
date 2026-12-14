import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import { getLang } from './i18n';
import { useStore } from './store';
import { initDesktop, isDesktop } from './platform';

document.documentElement.lang = getLang();
initDesktop();
// accès au store pour les tests automatisés (développement uniquement)
if (import.meta.env.DEV) (window as unknown as { __mlz: typeof useStore }).__mlz = useStore;
createRoot(document.getElementById('root')!).render(<App />);

// pas de service worker dans l'application de bureau : les fichiers sont déjà locaux
if ('serviceWorker' in navigator && import.meta.env.PROD && !isDesktop()) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}
