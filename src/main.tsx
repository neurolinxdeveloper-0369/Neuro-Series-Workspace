import { StrictMode, Suspense, lazy } from 'react'
import { Capacitor } from '@capacitor/core'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import './kiosk.css'
import './scrollbars.css'
import { initializeKioskMode } from './utils/kiosk'
import { bootstrapGoogleSignIn, getGoogleNativeReturn } from './services/googleSignIn'
import { hasPendingGoogleNativeSignIn } from './utils/googleSignIn'

const OtaScreen = lazy(() => import('./components/OtaScreen.tsx'));
const isOtaPage = !Capacitor.isNativePlatform() && /\/OTA\/?$/.test(window.location.pathname);
const appRoot = createRoot(document.getElementById('root')!);
const kiosk = initializeKioskMode(window.location.search, Capacitor.isNativePlatform(), () => window.sessionStorage);
if (kiosk) document.documentElement.dataset.kiosk = 'true';
else delete document.documentElement.dataset.kiosk;

async function mount() {
  if (!isOtaPage && (/access_token=|id_token=|error=/.test(window.location.hash) || hasPendingGoogleNativeSignIn())) {
    appRoot.render(<main role="status" className="grid min-h-screen place-content-center bg-sky-50 p-6 text-center text-sky-800">Completing Google sign-in…</main>);
  }
  if (!isOtaPage) await bootstrapGoogleSignIn();
  const returning = getGoogleNativeReturn();
  appRoot.render(
    <StrictMode>
      {returning ? <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-5 p-6 text-center text-slate-800">
        <h1 className="text-2xl font-bold">{returning.failed ? 'Google sign-in was not completed' : 'Return to Neuro Touch'}</h1>
        <p>{returning.message || (returning.failed ? 'Return to the app and start sign-in again.' : 'Tap below to finish sign-in in the app. This link expires shortly.')}</p>
        <a className="rounded-2xl bg-sky-600 px-6 py-4 font-semibold text-white" href={returning.url}>Return to app</a>
      </main> : isOtaPage ? <Suspense fallback={<p>Loading firmware administration…</p>}><OtaScreen /></Suspense> : <App />}
    </StrictMode>,
  );
}
void mount();
