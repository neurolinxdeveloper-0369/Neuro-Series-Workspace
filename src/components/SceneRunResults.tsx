import { useRef, useState } from 'react';
import { CheckCircle2, CircleHelp, XCircle } from 'lucide-react';
import type { SceneActionResult, SceneRunResult } from '../services/routine';
import { Modal } from './Modal';
import { commandStatusLabel, deliveryStatus } from '../utils/commandStatus';
import './SceneRunResults.css';

const reasons: Record<string, string> = {
  DEVICE_OFFLINE: 'Device is offline.',
  DEVICE_UNAVAILABLE: 'Device or switch is unavailable in this home.',
  INVALID_ACTION: 'The saved switch action is invalid.',
  ROUTINE_CHANGED: 'The scene changed or was removed before this command.',
  GATE_BUSY: 'A gate pulse must finish before another command.',
  COMMAND_UNCONFIRMED: 'The broker did not confirm this command. It may still reach the device.',
  DATABASE_UNAVAILABLE: 'The command could not be prepared. Try again later.',
  BROKER_UNAVAILABLE: 'The broker is unavailable. No command was sent.',
  HISTORY_UNAVAILABLE: 'The broker accepted the command, but its history could not be saved.',
};

function deliveryOf(action: SceneActionResult): SceneActionResult['delivery'] {
  if (action.hardwareConfirmed !== false) return 'unconfirmed';
  if (action.delivery === 'broker_accepted' && action.sent === true && action.hardwareConfirmed === false) return 'broker_accepted';
  return action.delivery === 'not_sent' && action.sent === false ? 'not_sent' : 'unconfirmed';
}

export function SceneRunResults({ sceneName, result, onClose, onHistory }: {
  sceneName: string; result: SceneRunResult; onClose: () => void; onHistory?: () => void;
}) {
  const counts = { accepted: 0, notSent: 0, unconfirmed: 0 };
  for (const action of result.results) {
    const delivery = deliveryOf(action);
    counts[delivery === 'broker_accepted' ? 'accepted' : delivery === 'not_sent' ? 'notSent' : 'unconfirmed']++;
  }
  const heading = counts.accepted && counts.accepted === result.results.length
    ? result.results.length === 1 ? 'Request sent' : 'Requests sent'
    : counts.accepted ? 'Some requests sent'
      : counts.unconfirmed ? 'Unconfirmed' : 'No requests sent';

  return <Modal title="Scene results" onClose={onClose}>
    <div className="scene-run-results">
      <header className="scene-results-heading"><p>{sceneName}</p><h3>{heading}</h3></header>
      <div className="scene-result-counts" role="status" aria-live="polite">
        <div className="scene-count-accepted"><strong>{counts.accepted}</strong><span>{commandStatusLabel('sent')}</span></div>
        <div className="scene-count-failed"><strong>{counts.notSent}</strong><span>{commandStatusLabel('not_sent')}</span></div>
        <div className="scene-count-unconfirmed"><strong>{counts.unconfirmed}</strong><span>{commandStatusLabel('unconfirmed')}</span></div>
      </div>
      <p className="scene-delivery-note">Broker acceptance confirms delivery to the broker. It does not confirm a physical switch change. Check device activity for reported state.</p>
      {result.replayed && <p className="scene-delivery-note" role="status">These are saved results from the earlier request. No new scene commands were sent.</p>}
      {result.historySaved === false && <p className="scene-uncertain-note" role="status">This run’s history could not be saved completely. The command results below still apply; running the scene again could repeat commands.</p>}
      {counts.unconfirmed > 0 && <p className="scene-uncertain-note">An unconfirmed command may still reach the device. Check its activity before deciding whether to run the scene again.</p>}
      {result.results.length ? <ol className="scene-action-results" aria-label="Results for every scene action">
        {result.results.map(action => {
          const delivery = deliveryOf(action);
          const accepted = delivery === 'broker_accepted';
          const unknown = delivery === 'unconfirmed';
          const Icon = accepted ? CheckCircle2 : unknown ? CircleHelp : XCircle;
          const reason = action.code && Object.hasOwn(reasons,action.code) ? reasons[action.code] : (accepted ? '' : unknown ? reasons.COMMAND_UNCONFIRMED : 'This command was not sent. Check the device and its connection.');
          return <li className={`scene-action-result ${accepted ? 'is-accepted' : unknown ? 'is-unconfirmed' : 'is-not-sent'}`} key={`${action.index}:${action.deviceId}:${action.channel}`}>
            <div className="scene-action-topline"><h4>{action.device || 'Device'}</h4><span className={`scene-action-target ${action.target === 'on' ? 'is-on' : ''}`}>{action.target === 'on' ? 'ON' : 'OFF'}</span></div>
            <p className="scene-action-switch">{action.switchName || `Switch ${action.channel}`}<span> · Channel {action.channel}</span></p>
            <p className="scene-action-identity">{action.deviceId}</p>
            <p className="scene-action-status"><Icon aria-hidden="true" />{commandStatusLabel(deliveryStatus(delivery))}</p>
            {reason && <p className="scene-action-reason">{reason}</p>}
          </li>;
        })}
      </ol> : <p className="scene-delivery-note">No action results were returned. Check device activity before trying again.</p>}
      <footer className="scene-results-footer">
        {onHistory && <button type="button" className="scene-results-history" onClick={onHistory}>View routine history</button>}
        <button type="button" className="scene-results-close" onClick={onClose}>Done</button>
      </footer>
    </div>
  </Modal>;
}

export function SceneRetryReview({ sceneName, onClose, onConfirm, onHistory }: {
  sceneName: string; onClose: () => void; onConfirm: () => void; onHistory?: () => void;
}) {
  const [checked, setChecked] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const confirming = useRef(false);

  function confirmNewRun() {
    if (!checked || confirming.current) return;
    confirming.current = true; setConfirmed(true); onConfirm();
  }

  return <Modal title="Start a new scene request?" onClose={onClose}>
    <div className="scene-run-results">
      <header className="scene-results-heading"><p>{sceneName}</p><h3>Review before sending again</h3></header>
      <p className="scene-uncertain-note">The earlier request could not be confirmed. Some commands may already have run or may still arrive. Starting a new request can repeat those commands. Check the affected device states and routine history first.</p>
      <label className="scene-retry-consent"><input type="checkbox" checked={checked} disabled={confirmed} onChange={event => setChecked(event.target.checked)} /><span>I checked the affected device states and understand this new run may repeat commands.</span></label>
      <footer className="scene-results-footer">
        {onHistory && <button type="button" className="scene-results-history" disabled={confirmed} onClick={onHistory}>View routine history</button>}
        <button type="button" className="scene-results-history" disabled={confirmed} onClick={onClose}>Cancel</button>
        <button type="button" className="scene-results-close" disabled={!checked || confirmed} onClick={confirmNewRun}>Start new run</button>
      </footer>
    </div>
  </Modal>;
}
