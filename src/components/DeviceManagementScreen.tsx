import { useEffect, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { DeviceManagement, type DeviceManagementProps } from './DeviceManagement';

export type DeviceManagementScreenProps = Omit<DeviceManagementProps, 'expanded' | 'standalone'> & {
  onClose: () => void;
};

export function DeviceManagementScreen({ onClose, onBusyChange, ...props }: DeviceManagementScreenProps) {
  const screen = useRef<HTMLDivElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    mounted.current = true;
    backButton.current?.focus({ preventScroll: true });
    return () => { mounted.current = false; };
  }, []);

  const close = () => {
    if (inFlight.current) return;
    const dialog = screen.current?.querySelector<HTMLDialogElement>('dialog[open]');
    if (dialog) {
      // The form owns deletion review; close that layer before the settings page.
      dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
      return;
    }
    onClose();
  };

  return <div ref={screen}
    className="app-screen device-management-screen fixed inset-0 z-[80] flex flex-col overflow-hidden">
    <header className="screen-top-header grid shrink-0 grid-cols-[44px_minmax(0,1fr)_44px] items-center gap-3 border-b border-sky-200/60 bg-[var(--app-background)] px-4 py-3 shadow-xs sm:px-6">
      <button ref={backButton} type="button" data-device-dismiss aria-label="Back to device controls"
        disabled={busy} onClick={close}
        className="grid size-11 place-items-center rounded-full border border-white bg-white text-slate-800 shadow-sm disabled:cursor-wait disabled:opacity-50">
        <ArrowLeft className="size-5" strokeWidth={2.4} />
      </button>
      <h1 className="min-w-0 break-words text-center text-lg font-extrabold text-slate-900">Manage device</h1>
      <span aria-hidden="true" />
    </header>
    <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 py-4 sm:px-6"
      style={{ paddingBottom: 'calc(1.25rem + var(--nav-inset-bottom))' }}>
      <div className="mx-auto w-full max-w-2xl min-w-0 space-y-4">
        <p className="break-words px-1 text-base font-bold text-slate-900 [overflow-wrap:anywhere]">{props.device.custom_name}</p>
        <DeviceManagement {...props} standalone onBusyChange={value => {
          inFlight.current = value;
          if (mounted.current) setBusy(value);
          onBusyChange?.(value);
        }} />
      </div>
    </main>
  </div>;
}
