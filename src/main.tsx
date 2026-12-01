import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './hooks/usePWAInstall';
import App from './App.tsx';
import './index.css';

try {
  registerSW({ immediate: true });
} catch {
  // Ignore service worker registration errors in restricted iframes
}

createRoot(document.getElementById('root')!).render(<App />);
