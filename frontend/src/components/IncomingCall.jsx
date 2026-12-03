import React from 'react';
import { CloseIcon, PhoneIcon, VideoCameraIcon } from './CallIcons';

export default function IncomingCall({ callerName, mediaType = 'video', onAccept, onReject }) {
  const isAudio = mediaType === 'audio';

  return (
    <div className="incoming-overlay" role="dialog" aria-modal="true" aria-labelledby="incoming-title">
      <div className="incoming-card">
        <div className="incoming-avatar">{callerName.slice(0, 1).toUpperCase()}</div>
        <p className="eyebrow">{isAudio ? 'Incoming voice call' : 'Incoming video call'}</p>
        <h2 id="incoming-title">{callerName}</h2>
        <p className="muted">is inviting you to a {isAudio ? 'voice' : 'video'} call</p>
        <div className="incoming-actions">
          <button type="button" className="round-button reject" onClick={onReject} aria-label="Reject call">
            <CloseIcon size={22} />
          </button>
          <button type="button" className="round-button accept" onClick={onAccept} aria-label="Accept call">
            {isAudio ? <PhoneIcon size={22} /> : <VideoCameraIcon size={22} />}
          </button>
        </div>
        <div className="incoming-labels"><span>Reject</span><span>Accept</span></div>
      </div>
    </div>
  );
}
