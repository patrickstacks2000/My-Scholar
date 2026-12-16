import {createRoot} from 'react-dom/client';
import {initializeSupabase} from './lib/supabase';
import './index.css';

const root = createRoot(document.getElementById('root')!);

async function startApp() {
  await initializeSupabase();
  const { default: App } = await import('./App.tsx');
  root.render(<App />);
}

void startApp().catch(() => {
  root.render(<main role="alert" className="p-6">MyScholar couldn’t start. Please reload the page to try again.</main>);
});
