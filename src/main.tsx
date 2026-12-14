import { render } from 'preact';
import { App } from './ui/App';
import './ui/styles/tokens.css';
import './ui/styles/app.css';

const root = document.getElementById('app');
if (root) {
  render(<App />, root);
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  // Register static-only offline Service Worker immediately in production builds
  void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
}
