import {createRoot} from 'react-dom/client';
import {initializeSupabase} from './lib/supabase';
import './index.css';

const root = createRoot(document.getElementById('root')!);

initializeSupabase()
  .then(() => import('./App.tsx'))
  .then(({default: App}) => root.render(<App />))
  .catch(() => root.render(
    <main className="mx-auto max-w-lg p-8" role="alert">
      <h1 className="text-xl font-semibold">MyScholar couldn’t start</h1>
      <p className="mt-2">Try reloading the page. If the problem continues, contact support.</p>
    </main>,
  ));
