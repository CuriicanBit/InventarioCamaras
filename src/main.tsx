import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Suppress benign browser ResizeObserver loop notification messages
const resizeRegex = /ResizeObserver loop completed with undelivered notifications|ResizeObserver loop limit exceeded/i;

window.addEventListener(
  'error',
  (e: ErrorEvent) => {
    if (
      (typeof e?.message === 'string' && resizeRegex.test(e.message)) ||
      (e?.error && typeof e.error.message === 'string' && resizeRegex.test(e.error.message))
    ) {
      e.stopImmediatePropagation();
      e.preventDefault();
    }
  },
  true
);

const originalOnError = window.onerror;
window.onerror = (message, source, lineno, colno, error) => {
  if (typeof message === 'string' && resizeRegex.test(message)) {
    return true;
  }
  if (error && typeof error.message === 'string' && resizeRegex.test(error.message)) {
    return true;
  }
  if (originalOnError) {
    return (originalOnError as any)(message, source, lineno, colno, error);
  }
  return false;
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
