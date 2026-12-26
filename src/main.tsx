import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/press-start-2p/index.css';
import './index.css';
import { app } from './app/app';
import { prepareForOffline } from './app/webapp';
import { audio, voice } from './audio/audio';
import { App } from './ui/App';
import { readLayout } from './input/keyboard';

if (import.meta.env.VITE_DEBUG) Object.assign(window, { app, audio, voice });
app.start();
void readLayout();
if (import.meta.env.PROD) addEventListener('load', () => void prepareForOffline());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
