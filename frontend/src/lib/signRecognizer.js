let registeredRecognizer = null;
const availabilityListeners = new Set();

function notifyAvailabilityListeners() {
  const recognizer = getRegisteredSignRecognizer();
  for (const listener of availabilityListeners) {
    try {
      listener(recognizer);
    } catch (error) {
      console.error('[SignRecognizer] Listener error:', error);
    }
  }
}

/**
 * Allows Member 3's AI/ML module to register a real-time ASL recognizer.
 *
 * Expected recognizer interface:
 * - start({ videoElement, stream, onPrediction, onError }): optional setup/loop
 * - predictFrame(videoElement): optional frame-by-frame predictor returning
 *   { supported, gesture, text, confidence } | null
 * - stop(): optional cleanup
 */
export function registerSignRecognizer(recognizer) {
  if (
    !recognizer
    || (typeof recognizer.start !== 'function' && typeof recognizer.predictFrame !== 'function')
  ) {
    throw new Error('Sign recognizer must implement start() or predictFrame().');
  }
  registeredRecognizer = recognizer;
  notifyAvailabilityListeners();
  return () => {
    if (registeredRecognizer === recognizer) {
      registeredRecognizer = null;
      notifyAvailabilityListeners();
    }
  };
}

export function unregisterSignRecognizer() {
  registeredRecognizer = null;
  notifyAvailabilityListeners();
}

export function getRegisteredSignRecognizer() {
  if (registeredRecognizer) return registeredRecognizer;
  if (typeof window !== 'undefined' && window.__SIGNOVA_SIGN_RECOGNIZER__) {
    return window.__SIGNOVA_SIGN_RECOGNIZER__;
  }
  return null;
}

export function subscribeRecognizerAvailability(listener) {
  availabilityListeners.add(listener);
  return () => availabilityListeners.delete(listener);
}

export function normalizeRecognitionPayload(raw) {
  if (!raw || typeof raw !== 'object') return null;

  if (raw.supported === false) {
    return {
      supported: false,
      gesture: typeof raw.gesture === 'string' ? raw.gesture.trim() : '',
      text: '',
      confidence: 0,
      message: typeof raw.message === 'string' ? raw.message.trim() : 'This sign is not supported yet.',
    };
  }

  const gesture = typeof raw.gesture === 'string' ? raw.gesture.trim() : '';
  const text = typeof raw.text === 'string' ? raw.text.trim() : '';
  const confidence = Number(raw.confidence);

  if (!gesture || !text || !Number.isFinite(confidence)) {
    return null;
  }

  return {
    supported: true,
    gesture,
    text,
    confidence: Math.max(0, Math.min(1, confidence)),
  };
}

/**
 * Samples local WebRTC camera frames into Member 3's recognizer without
 * creating a second camera stream or interrupting WebRTC media tracks.
 */
export function startFrameProcessing({
  stream,
  recognizer,
  fps = 6,
  onPrediction,
  onError,
}) {
  if (!stream || !recognizer) return () => {};

  let active = true;
  let timerId = null;
  let predicting = false;

  const videoElement = document.createElement('video');
  videoElement.playsInline = true;
  videoElement.muted = true;
  videoElement.autoplay = true;
  videoElement.srcObject = stream;

  const stop = () => {
    active = false;
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
    try {
      recognizer.stop?.();
    } catch (error) {
      console.warn('[SignRecognizer] Error while stopping recognizer:', error);
    }
    videoElement.pause();
    videoElement.srcObject = null;
  };

  const beginSampling = async () => {
    if (!active) return;
    try {
      await videoElement.play();
    } catch (error) {
      if (active) onError?.(error?.message || 'Unable to read camera frames for sign recognition.');
      return;
    }

    if (!active) return;

    if (typeof recognizer.start === 'function') {
      try {
        await recognizer.start({
          videoElement,
          stream,
          onPrediction: (result) => {
            if (active && result) onPrediction?.(result);
          },
          onError: (error) => {
            if (active) {
              const message = typeof error === 'string' ? error : error?.message;
              onError?.(message || 'Sign recognition encountered an error.');
            }
          },
        });
      } catch (error) {
        if (active) onError?.(error?.message || 'Failed to start the sign language recognizer.');
      }
      return;
    }

    const intervalMs = Math.max(80, Math.round(1000 / Math.max(1, fps)));
    timerId = setInterval(async () => {
      if (!active || predicting) return;
      const liveTrack = stream.getVideoTracks().find((track) => track.readyState === 'live' && track.enabled);
      if (!liveTrack || videoElement.readyState < 2) return;

      predicting = true;
      try {
        const result = await recognizer.predictFrame(videoElement);
        if (active && result) onPrediction?.(result);
      } catch (error) {
        if (active) onError?.(error?.message || 'Sign recognition frame processing failed.');
      } finally {
        predicting = false;
      }
    }, intervalMs);
  };

  if (videoElement.readyState >= 1) {
    beginSampling();
  } else {
    videoElement.onloadedmetadata = beginSampling;
  }

  return stop;
}
