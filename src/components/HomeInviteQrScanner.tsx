import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Capacitor } from '@capacitor/core';
import { Camera } from '@capacitor/camera';
import { Camera as CameraIcon, ImageUp, LoaderCircle, QrCode, Square } from 'lucide-react';
import jsQR from 'jsqr';
import { parseHomeInvitationCode } from '../utils/homeInvitation';

type Phase = 'idle' | 'starting' | 'scanning' | 'reading';

export function HomeInviteQrScanner({ onDetected, onPaste }: { onDetected: (code: string) => void; onPaste?: () => void }) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const operationRef = useRef(0);
  const mountedRef = useRef(false);
  const abortImageRef = useRef<(() => void) | null>(null);
  const detectedRef = useRef(onDetected);
  detectedRef.current = onDetected;
  const native = Capacitor.isNativePlatform();

  const stopCamera = useCallback(() => {
    operationRef.current++;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    abortImageRef.current?.();
    abortImageRef.current = null;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
    }
    if (mountedRef.current) setPhase('idle');
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const pause = () => stopCamera();
    const visibility = () => { if (document.visibilityState === 'hidden') pause(); };
    window.addEventListener('pagehide', pause);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('pagehide', pause);
      document.removeEventListener('visibilitychange', visibility);
      stopCamera();
    };
  }, [stopCamera]);

  async function startCamera() {
    stopCamera();
    const operation = ++operationRef.current;
    const current = () => mountedRef.current && operationRef.current === operation;
    setError('');
    setPhase('starting');
    try {
      if (native) {
        let permission = await Camera.checkPermissions();
        if (!current()) return;
        if (permission.camera !== 'granted') permission = await Camera.requestPermissions({ permissions: ['camera'] });
        if (!current()) return;
        if (permission.camera !== 'granted') {
          stopCamera();
          setError('Camera permission was denied. Allow camera access in device settings or paste your invitation link.');
          return;
        }
      }
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera unavailable');
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      // A permission request can resolve after the dialog closed or the mode changed.
      if (!current()) { stream.getTracks().forEach(track => track.stop()); return; }
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) { stopCamera(); return; }
      video.srcObject = stream;
      await video.play();
      if (!current()) return;
      setPhase('scanning');
      for (const track of stream.getVideoTracks()) track.addEventListener('ended', () => {
        if (!current()) return;
        stopCamera();
        setError('The camera stopped. Start it again or paste your invitation link.');
      }, { once: true });
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Camera unavailable');
      const scan = () => {
        if (!current()) return;
        if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
          const scale = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
          canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
          canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
          try {
            context.drawImage(video, 0, 0, canvas.width, canvas.height);
            const frame = context.getImageData(0, 0, canvas.width, canvas.height);
            const qr = jsQR(frame.data, frame.width, frame.height, { inversionAttempts: 'attemptBoth' });
            if (qr) {
              const code = parseHomeInvitationCode(qr.data);
              if (code) { stopCamera(); detectedRef.current(code); return; }
              setError('This QR code is not a Neurolinx home invitation. Scan another code or paste an invitation link.');
            }
          } catch {
            // A not-yet-ready video frame can be retried without exposing its content.
          }
        }
        if (current()) timerRef.current = window.setTimeout(scan, 200);
      };
      scan();
    } catch (failure) {
      if (!current()) return;
      stopCamera();
      const denied = failure instanceof DOMException && ['NotAllowedError', 'PermissionDeniedError'].includes(failure.name);
      setError(denied
        ? 'Camera permission was denied. Allow camera access in settings or paste your invitation link.'
        : 'The camera is unavailable or busy. Try again or paste your invitation link.');
    }
  }

  async function readImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    stopCamera();
    setError('');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
      setError('Choose a PNG, JPEG or WebP image up to 10 MB.'); return;
    }
    const operation = ++operationRef.current;
    const current = () => mountedRef.current && operationRef.current === operation;
    setPhase('reading');
    const image = new Image();
    const url = URL.createObjectURL(file);
    try {
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('Image unavailable'));
        abortImageRef.current = () => { image.src = ''; reject(new Error('Cancelled')); };
        image.src = url;
      });
      if (!current()) return;
      if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 40000000) throw new Error('Image too large');
      const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Image unavailable');
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const frame = context.getImageData(0, 0, canvas.width, canvas.height);
      const qr = jsQR(frame.data, frame.width, frame.height, { inversionAttempts: 'attemptBoth' });
      const code = qr && parseHomeInvitationCode(qr.data);
      if (!code) { setError('No valid Neurolinx home invitation was found in this image. Try another image or paste the link.'); return; }
      stopCamera();
      detectedRef.current(code);
    } catch {
      if (current()) setError('Could not read this image. Choose another QR image or paste the invitation link.');
    } finally {
      URL.revokeObjectURL(url);
      if (current()) { abortImageRef.current = null; setPhase('idle'); }
    }
  }

  const active = phase === 'scanning' || phase === 'starting';
  return (
    <div className="space-y-4">
      <div className="relative aspect-[4/3] overflow-hidden rounded-3xl border border-sky-100 bg-sky-50">
        <video ref={videoRef} muted playsInline aria-label="Invitation QR camera preview" className={`h-full w-full object-cover ${phase === 'scanning' ? '' : 'invisible'}`} />
        {phase === 'scanning' ? <div aria-hidden="true" className="pointer-events-none absolute inset-9 rounded-2xl border-2 border-white/90 shadow-[0_0_0_80px_#0f172a55]" /> : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
            <span className="grid size-16 place-items-center rounded-2xl bg-white text-sky-600 shadow-sm"><QrCode size={34} /></span>
            <p className="text-sm font-semibold text-slate-800">{phase === 'starting' ? 'Opening camera…' : phase === 'reading' ? 'Reading QR image…' : 'Scan a home invitation'}</p>
            <p className="max-w-60 text-xs leading-relaxed text-slate-500">{phase === 'idle' ? 'Tap Start camera, then hold the invitation QR code inside the frame.' : 'Your invitation will appear for review before joining.'}</p>
          </div>
        )}
      </div>
      <p className="text-center text-xs leading-relaxed text-slate-500" aria-live="polite">{phase === 'scanning' ? 'Point the camera at an invitation QR code.' : 'Camera stays off until you start scanning.'}</p>
      {error && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm leading-relaxed text-rose-800">{error}</p>}
      {error && onPaste && <button type="button" className="min-h-11 rounded-xl bg-sky-50 px-4 font-semibold text-sky-800" onClick={() => { stopCamera(); onPaste(); }}>Paste invitation link instead</button>}
      <div className="flex flex-wrap gap-3">
        {active ? <button type="button" onClick={stopCamera} className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-sky-200 bg-white px-4 text-sm font-semibold text-sky-800"><Square size={16} /> Stop camera</button> :
          <button type="button" data-scan-start onClick={() => { void startCamera(); }} disabled={phase === 'reading'} className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 text-sm font-semibold text-white disabled:opacity-50"><CameraIcon size={18} /> Start camera</button>}
        {!native && <>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" onChange={event => { void readImage(event); }} className="hidden" aria-label="Choose an invitation QR image" />
          <button type="button" onClick={() => { stopCamera(); fileRef.current?.click(); }} disabled={phase === 'reading' || phase === 'starting'} className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-sky-200 bg-white px-4 text-sm font-semibold text-sky-800 disabled:opacity-50">{phase === 'reading' ? <LoaderCircle size={18} className="animate-spin" /> : <ImageUp size={18} />} QR image</button>
        </>}
      </div>
    </div>
  );
}
