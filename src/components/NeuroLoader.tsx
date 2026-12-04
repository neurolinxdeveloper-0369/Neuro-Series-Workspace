import { useEffect,useState } from 'react';
interface NeuroLoaderProps {
  message?: string;
  onRetry?: () => void;
  onCancel?: () => void;
  timeoutMs?: number;
}

export const NeuroLoader = ({ message = 'Connecting to Neuro Touch…', onRetry,onCancel,timeoutMs = 15000 }: NeuroLoaderProps) => {
  const [prolonged,setProlonged]=useState(false);
  useEffect(()=>{const timer=setTimeout(()=>setProlonged(true),Number.isFinite(timeoutMs)&&timeoutMs>0?timeoutMs:15000);return()=>clearTimeout(timer);},[timeoutMs]);
  return (
    <div 
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center select-none pointer-events-auto font-sans animate-in fade-in duration-200"
      style={{
        backgroundColor: 'transparent',
      }}
    >
      {/* Center Transparent Loader without background colors or boxes */}
      <div role="status" aria-live="polite" className="relative flex max-w-sm flex-col items-center justify-center px-5 text-center">
        {/* Light Blue Glowing Rotating Ring Loader */}
        <div className="neuro-loader" aria-hidden="true" />

        {/* Message label below loader */}
        {message && (
          <p className="mt-6 text-sm sm:text-base font-semibold text-slate-800 tracking-wide text-center font-sans drop-shadow-sm">
            {message}
          </p>
        )}
        {prolonged && <div className="mt-4 rounded-2xl border border-sky-200 bg-white p-4 text-sm text-slate-800"><p>This is taking longer than expected. Check your internet connection.</p><p className="mt-2 text-xs">A delayed response does not confirm that a change failed. Check saved data before submitting it again.</p><div className="mt-3 flex flex-wrap justify-center gap-3">{onRetry&&<button type="button" onClick={onRetry} className="min-h-11 rounded-xl bg-sky-700 px-4 font-semibold text-white">Retry connection</button>}{onCancel&&<button type="button" onClick={onCancel} className="min-h-11 rounded-xl border border-sky-200 px-4 font-semibold text-sky-800">Go back</button>}</div></div>}
      </div>
    </div>
  );
};
