import { useEffect, useRef, type ReactNode } from 'react';

/** Native dialog keeps focus and keyboard navigation inside the active form. */
export function FormDialog({ labelledBy, onClose, children }: { labelledBy: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} aria-labelledby={labelledBy} onCancel={event => { event.preventDefault(); onClose(); }}
    className={(labelledBy === 'routine-editor-title' ? 'routine-form-dialog ' : '') + 'fixed inset-x-0 bottom-0 top-auto m-0 mx-auto max-h-[96dvh] w-full max-w-lg border-0 bg-transparent p-0 text-slate-900 backdrop:bg-slate-300/55 backdrop:backdrop-blur-sm sm:inset-0 sm:m-auto sm:w-[calc(100%-2rem)]'}>
    {children}
  </dialog>;
}
