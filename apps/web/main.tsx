import React from 'react';
import { createRoot } from 'react-dom/client';
import Judge from './Judge';
import './styles.css';
const root = createRoot(document.getElementById('root')!);
if (import.meta.env.DEV && !window.location.pathname.startsWith('/judge')) {
  void import('./App').then(({default: App}) => root.render(<React.StrictMode><App /></React.StrictMode>));
} else {
  root.render(<React.StrictMode><Judge /></React.StrictMode>);
}
