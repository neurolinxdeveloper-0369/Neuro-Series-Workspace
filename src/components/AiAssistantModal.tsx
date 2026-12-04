import { useState, useEffect, useRef } from 'react';
import { 
  X, 
  Send, 
  Sparkles, 
  RotateCcw, 
  Mic, 
  MicOff, 
  CheckCircle2, 
  ArrowRight,
  Cpu,
  ExternalLink
} from 'lucide-react';
import { getAssetUrl } from '../utils/assets';
import { aiApi } from '../services/ai';
import { authStorage } from '../services/auth';
import type { SceneRunResult, SmartRoutine } from '../services/routine';
import type { CommandReceipt } from '../services/device';
import { getControllableRelayChannels } from '../../server/src/config/device-models';
import { isDeviceOnline } from '../utils/deviceFreshness';
import { deliverySummary } from '../utils/commandStatus';
import { deviceReportSummary } from '../utils/deviceReportSummary';
import { VoiceInputController, voiceStateMessage, type VoiceState, type VoiceRecognition } from '../utils/voiceInput';

// Brand-accurate WhatsApp SVG Icon
const WhatsAppIcon = ({ className = "w-4 h-4" }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
  </svg>
);

export interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: string;
  provider?: string;
  actionTaken?: {
    type: 'control' | 'scene' | 'nav' | 'whatsapp_support';
    label: string;
    phone?: string;
    prefillText?: string;
  };
}

interface AiAssistantModalProps {
  isOpen: boolean;
  homeId?: string;
  onClose: () => void;
  devices?: any[];
  rooms?: any[];
  routines?: SmartRoutine[];
  currentHomeName?: string;
  onToggleSwitch?: (deviceId: string, switchIndex: number, targetState: boolean) => Promise<CommandReceipt>;
  onRunRoutine?: (routine: SmartRoutine) => Promise<SceneRunResult | null>;
  onNavigateTab?: (tabId: 'devices' | 'explore' | 'home' | 'menu' | 'routines') => void;
}

const DEFAULT_GREETING = "Hello! I can help you review device reports, request switch or scene controls, and find support. A device report is needed to verify its state. What would you like to do?";

const QUICK_PROMPTS = [
  { label: 'Living Room Switches', query: 'How many switches are turned on in living room?' },
  { label: 'Wi-Fi RSSI', query: 'Show Wi-Fi signal strength and RSSI details' },
  { label: 'Location Profile', query: 'Show location profile and group control details' },
  { label: 'Device Not Working?', query: 'Why is my device not working or showing weak strength?' },
  { label: 'Raise Complaint', query: 'I want to raise a complaint with WhatsApp support' },
  { label: 'Turn off all', query: 'Turn off all switches' },
];

const SUPPORT_PHONE = '917995558994';
const isSceneRequest = (query: string) => /\bgood morning\b/i.test(query)
  || (/\bscene\b/i.test(query) && /\b(?:run|start|activate)\b/i.test(query));
const controlIntent = (query: string): 'on' | 'off' | undefined => {
  const text = query.toLowerCase().trim().replace(/[.!?]+$/, '');
  if (/^(?:turn on lights?|switch on lights?|lights on|turn on switch 1)$/.test(text)) return 'on';
  if (/^(?:turn off all(?: switches)?|all off|switch off all(?: switches)?|lights off)$/.test(text)) return 'off';
};

export const AiAssistantModal = ({
  isOpen,
  homeId,
  onClose,
  devices = [],
  rooms = [],
  routines = [],
  currentHomeName = 'Neurolinx',
  onToggleSwitch,
  onRunRoutine,
  onNavigateTab,
}: AiAssistantModalProps) => {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'msg_welcome',
      sender: 'assistant',
      text: DEFAULT_GREETING,
      timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }),
    },
  ]);
  const [inputText, setInputText] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [pendingRequestKind, setPendingRequestKind] = useState<'device' | 'scene' | 'reply'>('reply');
  const [voiceState, setVoiceState] = useState<VoiceState>('idle');
  const isListening = voiceState === 'starting' || voiceState === 'listening';
  const [ollamaStatus, setOllamaStatus] = useState<{ available: boolean; model: string }>({
    available: false,
    model: 'llama3.2',
  });
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const workGeneration = useRef(0);
  const scenePending = useRef(false);
  const voiceRef = useRef<VoiceInputController | null>(null);
  const voiceScopeRef = useRef({ isOpen, homeId, identity: authStorage.getSessionIdentity() });
  const voiceIdentity = authStorage.getSessionIdentity();
  if (voiceScopeRef.current.isOpen !== isOpen || voiceScopeRef.current.homeId !== homeId || voiceScopeRef.current.identity !== voiceIdentity) voiceScopeRef.current = { isOpen, homeId, identity: voiceIdentity };
  const voiceScope = voiceScopeRef.current;
  const liveControl = useRef({ devices, onToggleSwitch }); liveControl.current = { devices, onToggleSwitch };

  useEffect(() => {
    workGeneration.current++;
    scenePending.current = false;
    setIsTyping(false);
    setPendingRequestKind('reply');
    return () => {
      workGeneration.current++;
    };
  }, [voiceScope]);
  useEffect(() => {
    const controller = new VoiceInputController({ state: setVoiceState, transcript: setInputText });
    voiceRef.current = controller; setVoiceState('idle');
    const pageHide = () => controller.cancel();
    const background = () => { if (typeof document === 'undefined' || document.visibilityState === 'hidden') controller.cancel(); };
    window.addEventListener?.('pagehide', pageHide);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', background);
    return () => {
      controller.dispose(); if (voiceRef.current === controller) voiceRef.current = null;
      window.removeEventListener?.('pagehide', pageHide);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', background);
    };
  }, [voiceScope]);

  // Check Ollama status on open
  useEffect(() => {
    if (isOpen) {
      aiApi.getStatus().then((res) => {
        if (res?.ollama?.available) {
          setOllamaStatus({
            available: true,
            model: res.ollama.models[0] || 'llama3.2',
          });
        }
      }).catch(() => {});
    }
  }, [isOpen]);

  // Auto-scroll to bottom of messages
  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isTyping, isOpen]);

  // Focus input when modal opens
  useEffect(() => {
    if (isOpen) {
      const timer = setTimeout(() => inputRef.current?.focus(), 200);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;
    const previous = typeof document !== 'undefined' ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    return () => {
      dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  // Open WhatsApp Support Complaint Box directly
  const handleOpenWhatsAppSupport = (customPrefill?: string) => {
    const dev = devices[0];
    const devName = dev?.custom_name || dev?.name || 'Touch Switch Panel';
    const devId = dev?.device_id || dev?.id || 'DEV_UNKNOWN';
    const text = customPrefill || `Hello Neurolinx Support, I am raising a complaint for my device (${devName}, ID: ${devId}) in ${currentHomeName}. Issue: `;
    const encoded = encodeURIComponent(text);
    const url = `https://wa.me/${SUPPORT_PHONE}?text=${encoded}`;
    window.open(url, '_blank');
  };

  // Smart Home AI Grounded Response Generator (Real-time device & room telemetry fallback)
  const generateAiResponse = async (userInput: string): Promise<{ text: string; action?: ChatMessage['actionTaken'] }> => {
    const q = userInput.toLowerCase().trim();

    // Scene names can contain control words (for example, "All Off"). Resolve
    // their explicit intent before any generic telemetry or switch command.
    if (isSceneRequest(userInput)) {
      const normalize = (value: string) => value.normalize('NFKC').toLowerCase()
        .replace(/[“”"']/g, '').replace(/[.!?]+$/g, '').replace(/\s+/g, ' ').trim();
      const scenes = routines.filter(routine => routine.type === 'scene');
      const command = normalize(userInput);
      let candidates: SmartRoutine[] = [];
      if (command === 'good morning') {
        candidates = scenes.filter(scene => /\bmorning\b/.test(normalize(scene.name)));
      } else {
        const match = command.match(/^(?:please )?(?:(?:can|could) you )?(?:please )?(?:run|start|activate) (?:the )?(.+?)(?: please)?$/);
        const requested = match?.[1].replace(/^scene(?:\s+|$)/, '').replace(/\s+scene$/, '').trim();
        const names = [match?.[1], requested];
        candidates = requested === '' ? scenes : requested ? scenes.filter(scene => names.includes(normalize(scene.name))) : [];
      }
      const scene = candidates.length === 1 ? candidates[0] : undefined;
      if (scene && onRunRoutine) {
        let result: SceneRunResult | null;
        try { result = await onRunRoutine(scene); } catch { result = null; }
        if (!result) return {
          text: 'Scene execution could not be confirmed. Review scene results or routine history before running it again.',
        };
        const accepted = result.results.filter(action => action.delivery === 'broker_accepted').length;
        const notSent = result.results.filter(action => action.delivery === 'not_sent').length;
        const unconfirmed = result.results.filter(action => action.delivery === 'unconfirmed').length;
        return {
          text: `${scene.name}: ${deliverySummary({ sent: accepted, notSent, unconfirmed })} Review scene results for each switch. A device report is still needed.`,
          action: { type: 'scene', label: `Reviewed scene request: ${scene.name}` },
        };
      }
      return {
        text: !scenes.length ? 'No scene is available to run. Create a scene in Routines first.'
          : !onRunRoutine ? 'Scene controls are unavailable here. Open Routines to review your access.'
          : 'I could not identify one matching scene. Open Routines and choose the scene you want to run.',
      };
    }

    const intent = controlIntent(userInput);
    if (intent) {
      const generation = workGeneration.current;
      const identity = authStorage.getSessionIdentity();
      const scope = voiceScope;
      const current = () => voiceScopeRef.current === scope && scope.isOpen && generation === workGeneration.current && authStorage.isCurrentSession(identity);
      const targetsFor = () => liveControl.current.devices.filter(device => device.can_control !== false && isDeviceOnline(device))
        .flatMap(device => getControllableRelayChannels(device.model_code, device.endpoints).map(control => ({ deviceId: device.device_id || device.id, channel: control.channel })));
      const targets = targetsFor().filter(target => intent === 'off' || target.channel === 1);
      if (!liveControl.current.onToggleSwitch || !targets.length) return { text: 'No supported online switch is available to control. Open Devices to check its connection and your access.' };
      if (intent === 'on' && targets.length !== 1) return { text: 'Choose the exact device and switch in Devices before turning it on.' };
      let accepted = 0, unconfirmed = 0, skipped = 0, next = 0;
      await Promise.all(Array.from({ length: Math.min(4, targets.length) }, async () => {
        while (next < targets.length) {
          if (!current()) return;
          const target = targets[next++];
          const send = liveControl.current.onToggleSwitch;
          if (!send || !targetsFor().some(item => item.deviceId === target.deviceId && item.channel === target.channel)) { skipped++; continue; }
          try {
            const receipt = await send(target.deviceId, target.channel - 1, intent === 'on');
            if (receipt?.success === true && receipt.delivery === 'broker_accepted' && receipt.hardwareConfirmed === false) accepted++;
            else unconfirmed++;
          } catch { unconfirmed++; }
        }
      }));
      return { text: `${deliverySummary({ sent: accepted, notSent: skipped, unconfirmed })} A device report is still needed. Review device activity before retrying.`, action: { type: 'control', label: 'Reviewed device commands' } };
    }

    const report = deviceReportSummary(userInput, devices, rooms, currentHomeName, routines.length);
    if (report !== undefined) return { text: report };

    // 5. Problem Solving, Troubleshooting & WhatsApp Contact Support
    if (
      q.includes('not working') ||
      q.includes('not respond') ||
      q.includes('offline') ||
      q.includes('weak strength') ||
      q.includes('weak signal') ||
      q.includes('complaint') ||
      q.includes('support') ||
      q.includes('problem') ||
      q.includes('issue') ||
      q.includes('broken') ||
      q.includes('help')
    ) {
      const devName = devices[0]?.custom_name || devices[0]?.name || 'Touch Switch Panel';
      const devId = devices[0]?.device_id || devices[0]?.id || 'DEV_UNKNOWN';
      const prefilledComplaint = `Hello Neurolinx Support, I am raising a complaint for my device (${devName}, ID: ${devId}) in ${currentHomeName}. Issue: `;

      return {
        text: `🛠️ **Neurolinx Diagnostic & Troubleshooting Guide:**\n\n` +
          `If your touch switch panel is not working, showing weak strength, or unresponsive:\n\n` +
          `1. **Check AC Power:** Verify that the capacitive touch panel's LED icons are lit. If dark, check your home's circuit breaker (MCB).\n` +
          `2. **Check 2.4 GHz Wi-Fi:** Ensure your router provides a dedicated 2.4 GHz band. If Wi-Fi RSSI is below -75 dBm, move the router closer or eliminate metal obstructions.\n` +
          `3. **Re-sync Heartbeat:** Power cycle the physical switch panel for 5 seconds to initiate a fresh EMQX MQTT handshake.\n\n` +
          `📞 **Official WhatsApp Contact Support & Complaint Desk:**\n` +
          `Our technical support team is available on WhatsApp at **+91 79955 58994**. Tap the button below to open the WhatsApp chat box directly with your complaint pre-filled!`,
        action: {
          type: 'whatsapp_support',
          label: 'Open WhatsApp Support (Raise Complaint)',
          phone: SUPPORT_PHONE,
          prefillText: prefilledComplaint,
        },
      };
    }

    // 10. Navigation commands
    if (q.includes('routines') || q.includes('go to routines') || q.includes('open routines')) {
      if (onNavigateTab) onNavigateTab('routines');
      return {
        text: `🚀 Navigated you to the **Routines & Automations** tab!`,
        action: { type: 'nav', label: 'Opened Routines' },
      };
    }
    if (q.includes('devices') || q.includes('go to devices') || q.includes('open devices')) {
      if (onNavigateTab) onNavigateTab('devices');
      return {
        text: `🚀 Navigated you to the **Devices** tab!`,
        action: { type: 'nav', label: 'Opened Devices' },
      };
    }
    if (q.includes('home') || q.includes('go to home') || q.includes('open home')) {
      if (onNavigateTab) onNavigateTab('home');
      return {
        text: `🚀 Navigated you to the **Home** dashboard!`,
        action: { type: 'nav', label: 'Opened Home' },
      };
    }

    // 11. Default Fallback
    return {
      text: `I'm your **Neuro AI Assistant**, helping you review **${currentHomeName}**.\n\nYou can ask me:\n• *"How many switches are turned on in living room?"*\n• *"Wi-Fi signal strength and RSSI"*\n• *"Location profile & group control"*\n• *"Why is my device not working?"* (includes one-tap WhatsApp complaint button)\n• *"Turn on lights"* or *"Turn off all"*`,
    };
  };

  const handleSend = async (textToSend?: string) => {
    const sessionIdentity = authStorage.getSessionIdentity();
    const generation = workGeneration.current;
    const scope = voiceScope;
    const current = () => voiceScopeRef.current === scope && scope.isOpen && generation === workGeneration.current && authStorage.isCurrentSession(sessionIdentity);
    const query = (textToSend || inputText).trim();
    const sceneRequest = isSceneRequest(query);
    const deviceControlRequest = controlIntent(query) !== undefined;
    const commandRequest = sceneRequest || deviceControlRequest;
    const reportRequest = deviceReportSummary(query, devices, rooms, currentHomeName, routines.length) !== undefined;
    if (!query || isTyping || !current() || scenePending.current) return;
    voiceRef.current?.cancel();
    if (commandRequest) scenePending.current = true;

    const userMsg: ChatMessage = {
      id: `msg_user_${Date.now()}`,
      sender: 'user',
      text: query,
      timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInputText('');
    setPendingRequestKind(sceneRequest ? 'scene' : deviceControlRequest ? 'device' : 'reply');
    setIsTyping(true);

    try {
      let aiText = '';
      let actionObj: ChatMessage['actionTaken'] | undefined;
      let providerName = ollamaStatus.available ? `Ollama (${ollamaStatus.model})` : 'Device report assistant';

      // Scene controls always use the explicit, reviewed run API. A provider reply is not a run acknowledgement.
      if (commandRequest || reportRequest) {
        const localRes = await generateAiResponse(query);
        if (!current()) return;
        aiText = localRes.text;
        actionObj = localRes.action;
        providerName = sceneRequest ? 'Scene request' : deviceControlRequest ? 'Device request' : 'Device reports';
      } else try {
        const historyPayload = messages.slice(-5).map((m) => ({
          role: (m.sender === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
          content: m.text,
        }));

        const res = await aiApi.chat(query, historyPayload, homeId);
        if (!current()) return;
        if (res && res.reply) {
          aiText = res.reply;
          providerName = res.provider === 'ollama' ? `Ollama (${res.model || 'llama3.2'})` : 'Device report assistant';
          if (res.action) {
            actionObj = {
              type: res.action.type,
              label: res.action.label,
              phone: res.action.phone,
              prefillText: res.action.prefillText,
            };
          }
        }
      } catch (err) {
        if (!current()) return;
        // Fall back to client grounded generator
        console.warn('Backend AI chat fallback to local telemetry:', err);
      }

      // If backend didn't reply (e.g. offline or guest), use the client grounded engine
      if (!aiText) {
        if (!current()) return;
        const localRes = await generateAiResponse(query);
        if (!current()) return;
        aiText = localRes.text;
        actionObj = localRes.action;
        providerName = 'Neuro AI (Real-time Grounded)';
      }

      // If text mentions WhatsApp Support and no action attached, auto-attach support action
      if (!actionObj && (aiText.includes('79955 58994') || aiText.includes('WhatsApp support') || aiText.includes('raise a complaint'))) {
        actionObj = {
          type: 'whatsapp_support',
          label: 'Open WhatsApp Support (Raise Complaint)',
          phone: SUPPORT_PHONE,
          prefillText: `Hello Neurolinx Support, I am raising a complaint for my device in ${currentHomeName}.`,
        };
      }

      const aiMsg: ChatMessage = {
        id: `msg_ai_${Date.now()}`,
        sender: 'assistant',
        text: aiText,
        timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }),
        provider: providerName,
        actionTaken: actionObj,
      };

      setMessages((prev) => [...prev, aiMsg]);
    } catch {
      if (!current()) return;
      setMessages((prev) => [
        ...prev,
        {
          id: `msg_err_${Date.now()}`,
          sender: 'assistant',
          text: "I'm having a little trouble connecting right now, but your switches and routines are safe. Please try again in a moment or tap WhatsApp Support below.",
          timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }),
          actionTaken: {
            type: 'whatsapp_support',
            label: 'Open WhatsApp Support',
            phone: SUPPORT_PHONE,
            prefillText: `Hello Neurolinx Support, I need assistance in ${currentHomeName}.`,
          },
        },
      ]);
    } finally {
      if (current()) {
        if (commandRequest) scenePending.current = false;
        setIsTyping(false);
      }
    }
  };

  // Dictation remains a draft until the user reviews and sends it.
  const handleToggleMic = () => {
    const current = () => voiceScopeRef.current === voiceScope && voiceScope.isOpen && authStorage.isCurrentSession(voiceScope.identity);
    if (!current()) return;
    if (voiceRef.current?.isBusy()) { voiceRef.current.cancel(); return; }
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    voiceRef.current?.start(SpeechRecognition ? () => new SpeechRecognition() as VoiceRecognition : undefined, current);
  };

  const handleClearHistory = () => {
    voiceRef.current?.cancel();
    setMessages([
      {
        id: `msg_welcome_${Date.now()}`,
        sender: 'assistant',
        text: DEFAULT_GREETING,
        timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }),
      },
    ]);
  };

  return (
    <dialog ref={dialogRef} aria-labelledby="ai-assistant-title" onCancel={event => { event.preventDefault(); onClose(); }} className="fixed inset-0 z-[120] m-0 h-full max-h-none w-full max-w-none border-0 bg-transparent text-slate-900 flex items-end sm:items-center justify-center p-0 sm:p-4 select-none pointer-events-auto font-sans animate-in fade-in duration-200">
      {/* Blurred Backdrop */}
      <div 
        onClick={onClose}
        className="fixed inset-0 bg-slate-300/55 backdrop-blur-md transition-opacity"
        aria-hidden="true"
      />

      {/* Main Chat Drawer / Modal Container */}
      <div 
        className="relative w-full sm:max-w-xl bg-white/95 backdrop-blur-2xl rounded-t-[32px] sm:rounded-3xl shadow-2xl border border-white/80 flex flex-col h-[85vh] sm:h-[620px] max-h-[92vh] overflow-hidden z-10 animate-in slide-in-from-bottom-6 duration-200"
        style={{
          boxShadow: '0 25px 60px -15px rgba(2, 132, 199, 0.25), 0 10px 30px rgba(15, 23, 42, 0.15)',
          background: 'linear-gradient(180deg, rgba(255, 255, 255, 0.98) 0%, rgba(240, 249, 255, 0.94) 100%)',
        }}
      >
        {/* Top Header */}
        <header className="px-5 py-3.5 border-b border-sky-100/80 bg-white/70 backdrop-blur-xl flex items-center justify-between flex-shrink-0">
          <div className="flex items-center gap-3">
            {/* Logo in Circle with glowing ring */}
            <div className="relative w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-sky-50 border-2 border-white ring-2 ring-sky-400/80 shadow-[0_0_14px_rgba(56,189,248,0.5)] flex items-center justify-center flex-shrink-0">
              <img 
                src={getAssetUrl('logo.png')} 
                alt="Neuro AI" 
                className="w-6 h-6 sm:w-7 sm:h-7 object-contain"
              />
              <span className="absolute bottom-0 right-0 w-2.5 h-2.5 bg-emerald-500 rounded-full border-2 border-white ring-1 ring-emerald-300 animate-pulse" />
            </div>

            <div>
              <div className="flex items-center gap-1.5">
                <h2 id="ai-assistant-title" className="text-sm sm:text-base font-extrabold text-slate-900 tracking-tight">
                  Neuro AI Assistant
                </h2>
                <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                  ollamaStatus.available
                    ? 'bg-purple-100 text-purple-800 border border-purple-200'
                    : 'bg-sky-100 text-[#0284c7]'
                }`}>
                  {ollamaStatus.available ? <Cpu className="w-2.5 h-2.5" /> : <Sparkles className="w-2.5 h-2.5" />}
                  {ollamaStatus.available ? `Ollama ${ollamaStatus.model}` : 'Real-time Grounded'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 font-medium">
                {currentHomeName} &bull; Ready to help
              </p>
            </div>
          </div>

          {/* Action buttons */}
          <div className="flex items-center gap-1">
            <button
              onClick={() => handleOpenWhatsAppSupport()}
              title="Open WhatsApp Support"
              className="p-2 rounded-full text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 transition-colors cursor-pointer"
            >
              <WhatsAppIcon className="w-4 h-4 fill-current" />
            </button>
            <button
              onClick={handleClearHistory}
              title="Reset conversation"
              className="p-2 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              onClick={onClose}
              title="Close chat"
              className="p-2 rounded-full text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" strokeWidth={2.4} />
            </button>
          </div>
        </header>

        {/* Messages Body */}
        <div role="log" aria-label="Conversation" aria-relevant="additions" className="flex-1 overflow-y-auto px-4 py-4 space-y-3.5 scroll-smooth">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.sender === 'user' ? 'items-end' : 'items-start'} animate-in fade-in duration-150`}
            >
              <div className="flex items-end gap-2 max-w-[90%] sm:max-w-[85%]">
                {msg.sender === 'assistant' && (
                  <div className="w-7 h-7 rounded-full bg-sky-50 border border-sky-300 flex items-center justify-center flex-shrink-0 shadow-xs mb-1">
                    <img src={getAssetUrl('logo.png')} alt="" className="w-4 h-4 object-contain" />
                  </div>
                )}

                <div
                  className={`p-3.5 rounded-2xl text-xs sm:text-sm leading-relaxed ${
                    msg.sender === 'user'
                      ? 'bg-gradient-to-r from-[#0284c7] to-[#0369a1] text-white rounded-br-xs shadow-md shadow-sky-600/20'
                      : 'bg-white text-slate-800 rounded-bl-xs border border-slate-200/80 shadow-xs'
                  }`}
                >
                  <div className="whitespace-pre-wrap font-sans">
                    {msg.text.split('\n').map((line, i) => (
                      <p key={i} className={i > 0 ? 'mt-1.5' : ''}>
                        {line.split('**').map((part, pIdx) =>
                          pIdx % 2 === 1 ? <strong key={pIdx} className="font-extrabold">{part}</strong> : part
                        )}
                      </p>
                    ))}
                  </div>

                  {/* WhatsApp Support Action Card (Direct Complaint Desk Button) */}
                  {msg.actionTaken?.type === 'whatsapp_support' && (
                    <div className="mt-3 pt-3 border-t border-slate-100">
                      <div className="p-3 rounded-2xl bg-gradient-to-br from-emerald-50 to-teal-50/70 border border-emerald-200/80 shadow-xs">
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-1.5 text-emerald-800 font-extrabold text-xs">
                            <WhatsAppIcon className="w-4 h-4 fill-emerald-600 text-[#25D366]" />
                            <span>Neurolinx WhatsApp Complaint Desk</span>
                          </div>
                          <span className="text-[10px] text-emerald-700 bg-emerald-100/90 font-bold px-1.5 py-0.5 rounded-full">
                            Online Support
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 mb-2.5 leading-normal">
                          Need an engineer or instant resolution? Open WhatsApp chat box to register your complaint directly.
                        </p>
                        <button
                          type="button"
                          onClick={() => handleOpenWhatsAppSupport(msg.actionTaken?.prefillText)}
                          className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#25D366] hover:bg-[#20ba5a] active:scale-95 text-white font-bold text-xs shadow-sm shadow-emerald-600/30 transition-all cursor-pointer"
                        >
                          <WhatsAppIcon className="w-4 h-4 fill-current" />
                          <span>Open WhatsApp Chat to Raise Complaint</span>
                          <ExternalLink className="w-3.5 h-3.5 opacity-80" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Standard Control or Scene Action Badges */}
                  {msg.actionTaken && msg.actionTaken.type !== 'whatsapp_support' && (
                    <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center gap-1.5 text-[11px] font-bold text-emerald-600">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                      <span>{msg.actionTaken.label}</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 mt-1 px-1">
                <span className="text-[10px] text-slate-400 font-mono">
                  {msg.timestamp}
                </span>
                {msg.provider && (
                  <span className="text-[9px] px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-500 font-mono">
                    {msg.provider}
                  </span>
                )}
              </div>
            </div>
          ))}

          {/* Typing Indicator */}
          {isTyping && (
            <div role="status" aria-live="polite" className="flex items-center gap-2 animate-in fade-in duration-100">
              <div className="w-7 h-7 rounded-full bg-sky-50 border border-sky-300 flex items-center justify-center flex-shrink-0 shadow-xs">
                <img src={getAssetUrl('logo.png')} alt="" className="w-4 h-4 object-contain" />
              </div>
              <div className="bg-white rounded-2xl px-4 py-3 border border-slate-200/80 shadow-xs">
                <p className="text-sm text-slate-700">{pendingRequestKind === 'reply' ? 'Preparing a response…'
                  : `Waiting for ${pendingRequestKind === 'scene' ? 'scene' : 'device'} command delivery results. Physical device state still requires telemetry.`}</p>
                <div aria-hidden="true" className="mt-2 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-[#0284c7] animate-bounce" style={{ animationDelay: '0ms' }} />
                  <span className="w-2 h-2 rounded-full bg-[#0284c7] animate-bounce" style={{ animationDelay: '150ms' }} />
                  <span className="w-2 h-2 rounded-full bg-[#0284c7] animate-bounce" style={{ animationDelay: '300ms' }} />
                </div>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Quick Suggestion Chips */}
        <div className="px-4 py-2 bg-white/50 border-t border-sky-100/60 overflow-x-auto no-scrollbar flex items-center gap-2 flex-shrink-0">
          {QUICK_PROMPTS.map((prompt) => (
            <button
              key={prompt.label}
              type="button"
              onClick={() => handleSend(prompt.query)}
              className="px-3 py-1.5 rounded-full bg-white hover:bg-sky-50 text-slate-700 hover:text-[#0284c7] text-[11px] sm:text-xs font-semibold border border-slate-200/80 shadow-2xs transition-all whitespace-nowrap cursor-pointer active:scale-95 flex items-center gap-1"
            >
              <span>{prompt.label}</span>
              <ArrowRight className="w-3 h-3 opacity-60" />
            </button>
          ))}
        </div>

        {/* Chat Input Bar */}
        {voiceState !== 'idle' && <p role="status" className="px-4 py-2 text-sm text-slate-700">{voiceStateMessage(voiceState)}</p>}
        <footer className="p-3 sm:p-4 bg-white/90 border-t border-slate-200/80 flex items-center gap-2 flex-shrink-0 pb-[calc(0.75rem+max(var(--android-nav-bottom,0px),env(safe-area-inset-bottom,0px)))]">
          <button
            type="button"
            onClick={handleToggleMic}
            className={`p-2.5 rounded-full transition-all cursor-pointer ${
              isListening 
                ? 'bg-rose-500 text-white animate-pulse shadow-md shadow-rose-500/30' 
                : 'bg-slate-100 hover:bg-sky-50 text-slate-600 hover:text-[#0284c7]'
            }`}
            title={isListening ? 'Listening...' : 'Voice command'}
            aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
            aria-pressed={isListening}
            disabled={isTyping}
          >
            {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>

          <input
            ref={inputRef}
            type="text"
            aria-label="Message to Neuro AI"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder={isListening ? 'Listening to voice...' : 'Ask Neuro AI anything...'}
            disabled={isTyping}
            className="min-w-0 flex-1 px-4 py-2.5 rounded-full bg-slate-100/90 border border-slate-200 text-slate-900 placeholder:text-slate-400 text-xs sm:text-sm font-sans outline-none focus:border-[#0284c7] focus:bg-white focus:ring-2 focus:ring-sky-100 transition-all"
          />

          <button
            type="button"
            onClick={() => handleSend()}
            disabled={!inputText.trim() || isTyping}
            className="p-2.5 rounded-full bg-[#0284c7] hover:bg-[#0369a1] text-white shadow-md shadow-sky-600/25 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed active:scale-95"
            title="Send message"
          >
            <Send className="w-4 h-4" />
          </button>
        </footer>
      </div>
    </dialog>
  );
};
