import { createRoot } from 'react-dom/client';
import './style.css';

function OptionsApp() {
  return (
    <main className="page">
      <h1>ReadIt Settings</h1>
      <p>
        Provider, model, API key, and article settings will be configured here in a later milestone.
      </p>
      <p className="muted">M0 scaffold — the extension shell is working.</p>
    </main>
  );
}

const container = document.getElementById('root');

if (!container) {
  throw new Error('Options root element not found');
}

createRoot(container).render(<OptionsApp />);
