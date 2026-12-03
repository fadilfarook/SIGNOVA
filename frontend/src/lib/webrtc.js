const iceServers = (import.meta.env?.VITE_ICE_SERVERS || '')
  .split(',')
  .map((url) => url.trim())
  .filter(Boolean);

export function createPeerConnection({ onIceCandidate, onTrack, onConnectionStateChange }) {
  const connection = new RTCPeerConnection({
    iceServers: iceServers.length
      ? iceServers.map((urls) => ({ urls }))
      : [{ urls: 'stun:stun.l.google.com:19302' }],
  });

  connection.onicecandidate = (event) => {
    if (event.candidate) {
      console.debug('[WebRTC] Sending ICE candidate.');
      onIceCandidate(event.candidate.toJSON());
    }
  };
  connection.onicecandidateerror = (event) => {
    console.error('[WebRTC] ICE candidate gathering error.', {
      errorCode: event.errorCode,
      errorText: event.errorText,
    });
  };
  connection.oniceconnectionstatechange = () => {
    console.info('[WebRTC] ICE connection state:', connection.iceConnectionState);
  };
  connection.onsignalingstatechange = () => {
    console.info('[WebRTC] Signaling state:', connection.signalingState);
  };
  connection.ontrack = (event) => {
    console.info(`[WebRTC] Received remote ${event.track.kind} track.`, {
      enabled: event.track.enabled,
      readyState: event.track.readyState,
    });
    onTrack(event);
  };
  connection.onconnectionstatechange = () => {
    console.info('[WebRTC] Peer connection state:', connection.connectionState);
    onConnectionStateChange(connection.connectionState);
  };

  return connection;
}

function mediaError(name, message) {
  const error = new Error(message);
  error.name = name;
  return error;
}

export function describeMediaError(error, { audioOnly = false } = {}) {
  if (!window.isSecureContext) {
    return 'Camera and microphone access requires localhost or HTTPS.';
  }
  if (error?.name === 'NotAllowedError' || error?.name === 'PermissionDeniedError') {
    return audioOnly
      ? 'Microphone permission was denied. Allow microphone access for this site in Chrome settings and Windows 11 privacy settings, then try again.'
      : 'Camera permission was denied. Allow camera and microphone access for this site in Chrome settings and Windows 11 privacy settings, then try again.';
  }
  if (error?.name === 'NotReadableError' || error?.name === 'TrackStartError') {
    return audioOnly
      ? 'Your microphone is already in use by another app or browser tab. Close it and try again.'
      : 'Your camera is already in use by another app or browser tab. Close it and try again.';
  }
  if (error?.name === 'OverconstrainedError') {
    return 'The selected camera does not support the requested video settings.';
  }
  if (error?.name === 'NotFoundError' || error?.name === 'DevicesNotFoundError') {
    return error?.missingDeviceMessage
      || (audioOnly
        ? 'No microphone was found on this device.'
        : 'No camera was found on this device. Connect a webcam or check Windows 11 camera privacy settings.');
  }
  if (error?.name === 'NotSupportedError') {
    return error.message;
  }
  return error?.message || 'Could not access your camera and microphone.';
}

export async function listVideoDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((device) => device.kind === 'videoinput');
  } catch (error) {
    console.warn('[WebRTC] Could not enumerate media devices.', error);
    return [];
  }
}

async function detectMissingDeviceMessage() {
  if (!navigator.mediaDevices?.enumerateDevices) {
    return 'No camera was found on this device. Connect a webcam or check Windows 11 camera privacy settings.';
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const hasCamera = devices.some((device) => device.kind === 'videoinput');
    const hasMic = devices.some((device) => device.kind === 'audioinput');
    if (!hasCamera && !hasMic) {
      return 'No camera or microphone was found on this device. Connect a webcam and check Windows 11 privacy settings.';
    }
    if (!hasCamera) {
      return 'No camera was found on this device. Connect a webcam or check Windows 11 camera privacy settings.';
    }
    if (!hasMic) return 'No microphone was found on this device.';
  } catch {
    return 'No camera or microphone was found on this device.';
  }
  return 'No camera was found on this device. Connect a webcam or check Windows 11 camera privacy settings.';
}

function isPermissionError(error) {
  return error?.name === 'NotAllowedError' || error?.name === 'PermissionDeniedError';
}

function isRecoverableCameraError(error) {
  return error?.name === 'NotFoundError'
    || error?.name === 'DevicesNotFoundError'
    || error?.name === 'OverconstrainedError'
    || error?.name === 'NotReadableError'
    || error?.name === 'TrackStartError';
}

export async function requestCameraStream({ preferredDeviceId } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw mediaError('NotSupportedError', 'This browser does not support camera access.');
  }
  if (!window.isSecureContext) {
    throw mediaError('NotSupportedError', 'Camera and microphone access requires localhost or HTTPS.');
  }

  const attempts = [];
  if (preferredDeviceId) {
    attempts.push({ video: { deviceId: { exact: preferredDeviceId } }, audio: false });
  }
  attempts.push({ video: true, audio: false });
  attempts.push({ video: { facingMode: 'user' }, audio: false });

  const videoDevices = await listVideoDevices();
  for (const device of videoDevices) {
    if (device.deviceId && device.deviceId !== preferredDeviceId) {
      attempts.push({ video: { deviceId: { exact: device.deviceId } }, audio: false });
    }
  }

  let lastError = null;
  for (const constraints of attempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (stream.getVideoTracks().some((track) => track.readyState === 'live')) {
        return stream;
      }
      stream.getTracks().forEach((track) => track.stop());
    } catch (error) {
      if (isPermissionError(error)) throw error;
      lastError = error;
      if (!isRecoverableCameraError(error)) throw error;
    }
  }

  if (lastError && (lastError.name === 'NotFoundError' || lastError.name === 'DevicesNotFoundError')) {
    lastError.missingDeviceMessage = 'No camera was found on this device. Connect a webcam or check Windows 11 camera privacy settings.';
  }
  throw lastError || mediaError('NotFoundError', 'No camera was found on this device.');
}

async function logMicrophonePermission() {
  if (!navigator.permissions?.query) {
    console.info('[WebRTC] Microphone permission status is not available in this browser.');
    return;
  }

  try {
    const permission = await navigator.permissions.query({ name: 'microphone' });
    console.info('[WebRTC] Microphone permission state:', permission.state);
  } catch (error) {
    console.debug('[WebRTC] Could not query microphone permission status.', error);
  }
}

export async function getCallMedia({ audioOnly = false, preferredVideoDeviceId } = {}) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw mediaError('NotSupportedError', 'This browser does not support camera and microphone access.');
  }
  if (!window.isSecureContext) {
    throw mediaError('NotSupportedError', 'Camera and microphone access requires localhost or HTTPS.');
  }

  await logMicrophonePermission();
  if (audioOnly) {
    console.info('[WebRTC] Requesting microphone access for a voice call.');
    return navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  }

  console.info('[WebRTC] Requesting microphone and camera access.');
  const videoConstraint = preferredVideoDeviceId
    ? { deviceId: { exact: preferredVideoDeviceId } }
    : true;

  try {
    return await navigator.mediaDevices.getUserMedia({ audio: true, video: videoConstraint });
  } catch (combinedError) {
    if (isPermissionError(combinedError)) throw combinedError;
    if (!isRecoverableCameraError(combinedError)) throw combinedError;

    console.warn('[WebRTC] Combined audio+video request failed; attempting device-by-device recovery.', {
      name: combinedError.name,
      message: combinedError.message,
    });

    let videoStream;
    try {
      videoStream = await requestCameraStream({ preferredDeviceId: preferredVideoDeviceId });
    } catch (videoError) {
      if (videoError?.name === 'NotFoundError' || videoError?.name === 'DevicesNotFoundError') {
        videoError.missingDeviceMessage = await detectMissingDeviceMessage();
      }
      throw videoError;
    }

    try {
      const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      return new MediaStream([
        ...videoStream.getVideoTracks(),
        ...audioStream.getAudioTracks(),
      ]);
    } catch (audioError) {
      videoStream.getTracks().forEach((track) => track.stop());
      if (audioError?.name === 'NotFoundError' || audioError?.name === 'DevicesNotFoundError') {
        audioError.missingDeviceMessage = 'No microphone was found on this device.';
      }
      throw audioError;
    }
  }
}
