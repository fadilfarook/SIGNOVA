import React, { useEffect, useRef, useState } from 'react';
import CallControls from './CallControls';

function formatDuration(seconds) {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, '0');
  return `${minutes}:${(seconds % 60).toString().padStart(2, '0')}`;
}

function RemoteAudio({ stream }) {
  const audioRef = useRef(null);
  const [playbackBlocked, setPlaybackBlocked] = useState(false);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return undefined;
    audio.srcObject = stream || null;
    setPlaybackBlocked(false);
    if (!stream) return undefined;

    let active = true;
    const playAudio = () => {
      if (!stream.getAudioTracks().some((track) => track.readyState === 'live')) {
        console.warn('[WebRTC] Remote stream has no live audio track yet.');
        return;
      }

      audio.play()
        .then(() => {
          if (!active) return;
          setPlaybackBlocked(false);
          console.info('[WebRTC] Remote audio playback started.');
        })
        .catch((error) => {
          if (!active) return;
          console.warn('[WebRTC] Browser blocked remote audio autoplay.', error);
          setPlaybackBlocked(true);
        });
    };
    stream.addEventListener('addtrack', playAudio);
    playAudio();

    return () => {
      active = false;
      stream.removeEventListener('addtrack', playAudio);
      audio.pause();
      audio.srcObject = null;
    };
  }, [stream]);

  const enableAudio = async () => {
    try {
      await audioRef.current?.play();
      setPlaybackBlocked(false);
      console.info('[WebRTC] Remote audio playback enabled by the user.');
    } catch (error) {
      console.error('[WebRTC] Could not start remote audio playback.', error);
      setPlaybackBlocked(true);
    }
  };

  return (
    <>
      <audio
        ref={audioRef}
        autoPlay
        playsInline
        aria-label="Remote call audio"
        onError={(event) => console.error('[WebRTC] Remote audio element error.', event.currentTarget.error)}
      />
      {playbackBlocked && (
        <button type="button" className="audio-enable-button" onClick={enableAudio}>
          Enable remote audio
        </button>
      )}
    </>
  );
}

function VideoTile({ stream, label, name, muted = false, className = '', onPlaybackBlocked }) {
  const videoRef = useRef(null);
  const hasVideo = Boolean(stream && stream.getVideoTracks().length > 0);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return undefined;
    video.srcObject = stream || null;
    if (!stream) return undefined;

    video.play()
      .then(() => {
        if (!muted && onPlaybackBlocked) onPlaybackBlocked(false);
      })
      .catch((error) => {
        console.warn('[WebRTC] Video playback could not start automatically.', error);
        if (!muted && onPlaybackBlocked) onPlaybackBlocked(true);
      });

    return () => {
      video.srcObject = null;
    };
  }, [stream, hasVideo, muted, onPlaybackBlocked]);

  return (
    <div className={`video-tile ${className} ${hasVideo ? '' : 'video-placeholder'}`}>
      {stream && <video ref={videoRef} autoPlay playsInline muted={muted} />}
      {!hasVideo && <div className="video-avatar">{(name || '?').slice(0, 1).toUpperCase()}</div>}
      <div className="video-caption"><span className="live-dot" />{label}</div>
      <div className="video-name">{name}</div>
    </div>
  );
}

export default function VideoCall({
  call,
  localStream,
  remoteStream,
  microphoneEnabled,
  cameraEnabled,
  mediaAvailable,
  connectionState,
  availableCameras = [],
  selectedCameraId = '',
  callError = '',
  onClearCallError,
  signLanguageEnabled,
  onToggleSignLanguage,
  captionsEnabled,
  onToggleCaptions,
  peerSigning = false,
  remoteSubtitle = null,
  localTranslation = null,
  signStatus = 'idle',
  modelAvailable = false,
  signError = '',
  onClearSignError,
  onToggleMicrophone,
  onStartCamera,
  onStopCamera,
  onSelectCamera,
  onEndCall,
}) {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [videoAudioBlocked, setVideoAudioBlocked] = useState(false);
  const voiceOnly = call.mediaType === 'audio';
  const contactName = call.peerName || call.peerId || 'SIGNOVA user';
  const stateLabel = connectionState === 'connected'
    ? 'Connected'
    : call.status === 'ringing'
      ? 'Ringing…'
      : 'Connecting…';

  useEffect(() => {
    if (connectionState !== 'connected') {
    setElapsedSeconds(0);
    return undefined;
    }

    const connectedAt = Date.now();
    const updateElapsed = () => setElapsedSeconds(Math.floor((Date.now() - connectedAt) / 1000));
    updateElapsed();
    const timer = setInterval(updateElapsed, 1000);
    return () => clearInterval(timer);
  }, [call.callId, connectionState]);

  return (
    <main className="call-screen">
    <section className={`call-view ${voiceOnly ? 'voice-call-view' : ''}`} aria-label={voiceOnly ? 'Voice call' : 'Video call'}>
      <div className="call-topline">
      <div><p className="eyebrow">SECURE {voiceOnly ? 'VOICE' : 'VIDEO'} CALL</p><h2>{contactName}</h2></div>
        <div className="call-status">
          {voiceOnly && <RemoteAudio stream={remoteStream} />}
          {!voiceOnly && videoAudioBlocked && (
            <button
              type="button"
              className="audio-enable-button"
              onClick={() => {
                const remoteVideo = document.querySelector('.remote-video-tile video');
                remoteVideo?.play().then(() => setVideoAudioBlocked(false)).catch(() => {});
              }}
            >
              Enable remote audio
            </button>
          )}
          {!voiceOnly && availableCameras.length > 0 && (
            <select
              className="camera-select"
              aria-label="Select camera"
              value={selectedCameraId}
              onChange={(event) => onSelectCamera?.(event.target.value)}
            >
              {availableCameras.map((camera, index) => (
                <option key={camera.deviceId || `cam-${index}`} value={camera.deviceId}>
                  {camera.label || `Camera ${index + 1}`}
                </option>
              ))}
            </select>
          )}
          <span className="connection-pill"><span className="live-dot" />{stateLabel}</span>
        <span className="connection-pill call-timer" aria-label="Call duration">{formatDuration(elapsedSeconds)}</span>
        </div>
      </div>
    {callError && (
      <div className="alert" role="alert">
        <span>{callError}</span>
        {onClearCallError && <button type="button" onClick={onClearCallError} aria-label="Dismiss message">×</button>}
      </div>
    )}
    {signError && (
      <div className="alert" role="alert">
        <span>{signError}</span>
        {onClearSignError && <button type="button" onClick={onClearSignError} aria-label="Dismiss sign language message">×</button>}
      </div>
    )}
    {voiceOnly ? (
      <div className="voice-call-stage">
        <div className="voice-call-avatar">{contactName.slice(0, 1).toUpperCase()}</div>
        <h2>{contactName}</h2>
        <p>{stateLabel}</p>
      </div>
    ) : (
      <div className="video-stage">
        <VideoTile stream={remoteStream} label="REMOTE" name={contactName} muted={false} onPlaybackBlocked={setVideoAudioBlocked} className="remote-video-tile" />
        <VideoTile stream={localStream} label="YOU" name="You" muted className="local-video-tile" />
      </div>
    )}
    {captionsEnabled && remoteSubtitle && (
      <div className="captions-bar" role="status" aria-live="polite">
        <span className="captions-speaker">{remoteSubtitle.senderName || contactName}</span>
        <span className="captions-text">{remoteSubtitle.text}</span>
        {remoteSubtitle.gesture && (
          <span className="captions-meta">
            {remoteSubtitle.gesture}
            {remoteSubtitle.confidence != null ? ` · ${Math.round(remoteSubtitle.confidence * 100)}%` : ''}
          </span>
        )}
      </div>
    )}
    {captionsEnabled && !remoteSubtitle && peerSigning && (
      <div className="captions-placeholder" role="status">
        {contactName} enabled sign language translation — waiting for signs…
      </div>
    )}
    {signLanguageEnabled && (
      <div className="sign-status-bar" role="status" aria-live="polite">
        {signStatus === 'camera_off'
          ? 'Sign language is on — turn on your camera to send signs.'
          : !modelAvailable
            ? 'Sign language channel active — waiting for the AI/ML recognition model.'
            : localTranslation
              ? `Translated sign: ${localTranslation.text} (${localTranslation.gesture}, ${Math.round(localTranslation.confidence * 100)}%)`
              : 'Sign language recognition is active.'}
      </div>
    )}
      <CallControls
        microphoneEnabled={microphoneEnabled}
        cameraEnabled={cameraEnabled}
        mediaAvailable={mediaAvailable}
      showCamera={!voiceOnly}
      signLanguageEnabled={signLanguageEnabled}
      captionsEnabled={captionsEnabled}
        onToggleMicrophone={onToggleMicrophone}
        onStartCamera={onStartCamera}
        onStopCamera={onStopCamera}
      onToggleSignLanguage={onToggleSignLanguage}
      onToggleCaptions={onToggleCaptions}
        onEndCall={onEndCall}
      />
    </section>
    </main>
  );
}
