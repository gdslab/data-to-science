import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { loadExternalScripts } from './lib/externalScripts';
import { loadRuntimeConfig } from './lib/runtimeConfig';

import './index.css';

loadExternalScripts();

// config.json decides which pages and menu items exist, so the app is drawn
// once it has been read.
loadRuntimeConfig().then(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
});
