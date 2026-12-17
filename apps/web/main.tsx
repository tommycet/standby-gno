import React from 'react';
import { createRoot } from 'react-dom/client';
import Site from './Site';
import './styles.css';
const root = createRoot(document.getElementById('root')!);
const path = window.location.pathname;
if (import.meta.env.DEV && (path === '/local' || path.startsWith('/local/'))) {
  void import('./App').then(({ default: App }) => {
    root.render(<React.StrictMode><App /></React.StrictMode>);
  });
} else {
  root.render(<React.StrictMode><Site /></React.StrictMode>);
}
