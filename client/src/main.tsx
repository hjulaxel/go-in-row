import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles/global.css';

// After a deploy, a tab opened before it asks for hashed chunks that no longer
// exist. Reload once to get the new index.html; the guard prevents a loop.
window.addEventListener('vite:preloadError', (e) => {
  const key = 'gir:preload-reload';
  let last = 0;
  try {
    last = Number(sessionStorage.getItem(key) ?? 0);
  } catch {
    /* storage unavailable */
  }
  if (Date.now() - last < 10_000) return;
  try {
    sessionStorage.setItem(key, String(Date.now()));
  } catch {
    return; // without the guard a reload could loop
  }
  e.preventDefault();
  location.reload();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
