import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/press-start-2p/index.css';
import './index.css';
import { app } from './app/app';
import { audio } from './audio/audio';
import { App } from './ui/App';
import { readLayout } from './input/keyboard';

if (import.meta.env.VITE_DEBUG) Object.assign(window, { app, audio });
app.start();
void readLayout();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
