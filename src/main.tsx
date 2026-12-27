import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import '@fontsource-variable/inter';
import '@fontsource-variable/newsreader/opsz.css';
import '@fontsource/doto/700.css';
import './styles.css';
import { startUpdateChecks } from './lib/updater';

startUpdateChecks();

// The in-app chat was removed: clear any Anthropic API key and chat history it left in this browser
try {
  for (const k of Object.keys(localStorage)) if (k === 'ta.anthropicKey' || k.startsWith('ta.chat.')) localStorage.removeItem(k);
} catch {
  // storage unavailable
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
