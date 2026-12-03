import React from 'react';
import { EndCallIcon, MicIcon, MicOffIcon, VideoCameraIcon, VideoOffIcon } from './CallIcons';

export default function CallControls({
  microphoneEnabled,
  cameraEnabled,
  mediaAvailable,
  showCamera = true,
  signLanguageEnabled,
  captionsEnabled,
  onToggleMicrophone,
  onStartCamera,
  onStopCamera,
  onToggleSignLanguage,
  onToggleCaptions,
  onEndCall,
}) {
  return (
    <div className="call-controls" aria-label="Call controls">
      <button type="button" className={`control-button ${microphoneEnabled ? '' : 'is-off'}`} onClick={onToggleMicrophone} disabled={!mediaAvailable} aria-label={microphoneEnabled ? 'Mute microphone' : 'Unmute microphone'}>
        <span className="control-icon">{microphoneEnabled ? <MicIcon size={18} /> : <MicOffIcon size={18} />}</span>
        <span>{microphoneEnabled ? 'Mute' : 'Unmute'}</span>
      </button>
      {showCamera && (
        <>
          <button type="button" className="control-button" onClick={() => onStartCamera?.()} disabled={cameraEnabled} aria-label="Start Camera">
            <span className="control-icon"><VideoCameraIcon size={18} /></span>
            <span>Start Camera</span>
          </button>
          <button type="button" className={`control-button ${cameraEnabled ? '' : 'is-off'}`} onClick={() => onStopCamera?.()} disabled={!cameraEnabled} aria-label="Stop Camera">
            <span className="control-icon"><VideoOffIcon size={18} /></span>
            <span>Stop Camera</span>
          </button>
        </>
      )}
      <button type="button" className={`control-button ${signLanguageEnabled ? 'is-off' : ''}`} onClick={onToggleSignLanguage} aria-pressed={signLanguageEnabled}>
        <span className="control-icon">✳</span>
        <span>Sign language</span>
      </button>
      <button type="button" className={`control-button ${captionsEnabled ? 'is-off' : ''}`} onClick={onToggleCaptions} aria-pressed={captionsEnabled}>
        <span className="control-icon">CC</span>
        <span>Captions</span>
      </button>
      <button type="button" className="control-button end-call" onClick={onEndCall} aria-label="End call">
        <span className="control-icon"><EndCallIcon size={18} /></span>
        <span>End call</span>
      </button>
    </div>
  );
}
