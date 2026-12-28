const DEFAULT_FPS = 4;
const DEFAULT_CONFIDENCE_THRESHOLD = 0.75;
const DEFAULT_REQUEST_TIMEOUT_MS = 2500;
const DEFAULT_CAPTURE_WIDTH = 320;
const DEFAULT_CAPTURE_HEIGHT = 240;
const MAX_STATIC_FRAME_SKIPS = 3;

const GESTURE_TEXT_MAP = {
  HELLO: 'Hello',
  HI: 'Hi',
  THANK_YOU: 'Thank you',
  THANKS: 'Thanks',
  YES: 'Yes',
  NO: 'No',
  PLEASE: 'Please',
  SORRY: 'Sorry',
  HELP: 'Help',
  GOOD_MORNING: 'Good morning',
  GOOD_NIGHT: 'Good night',
  HOW_ARE_YOU: 'How are you?',
  I_LOVE_YOU: 'I love you',
  NICE_TO_MEET_YOU: 'Nice to meet you',
  WAIT: 'Wait',
  STOP: 'Stop',
  OK: 'OK',
};

let registeredRecognizer = null;
const availabilityListeners = new Set();

const recognitionState = {
  running: false,
  latestResult: null,
  latestText: '',
  stopInternal: null,
};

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

export function getConfiguredAiEndpoint() {
  const configured = import.meta.env?.VITE_SIGN_AI_URL;
  return typeof configured === 'string' ? configured.trim() : '';
}

export function hasConfiguredRecognizer() {
  return Boolean(
    getRegisteredSignRecognizer() || getConfiguredAiEndpoint()
  );
}

export function registerSignRecognizer(recognizer) {
  if (
    !recognizer ||
    (typeof recognizer.start !== 'function' &&
      typeof recognizer.predictFrame !== 'function')
  ) {
    throw new Error(
      'Sign recognizer must implement start() or predictFrame().'
    );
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

  if (
    typeof window !== 'undefined' &&
    window.__SIGNOVA_SIGN_RECOGNIZER__
  ) {
    return window.__SIGNOVA_SIGN_RECOGNIZER__;
  }

  return null;
}

export function subscribeRecognizerAvailability(listener) {
  availabilityListeners.add(listener);
  return () => availabilityListeners.delete(listener);
}

export function gestureToText(gesture, providedText = '') {
  if (typeof providedText === 'string' && providedText.trim()) {
    return providedText.trim();
  }

  if (typeof gesture !== 'string' || !gesture.trim()) {
    return '';
  }

  const normalized = gesture
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '_');

  if (GESTURE_TEXT_MAP[normalized]) {
    return GESTURE_TEXT_MAP[normalized];
  }

  const readable = normalized.replace(/_/g, ' ').toLowerCase();

  return readable.charAt(0).toUpperCase() + readable.slice(1);
}

export function normalizeRecognitionPayload(raw) {
  if (!raw || typeof raw !== 'object') return null;

  if (raw.detected === false) {
    return null;
  }

  if (raw.supported === false) {
    return {
      supported: false,
      gesture:
        typeof raw.gesture === 'string'
          ? raw.gesture.trim().toUpperCase()
          : '',
      text: '',
      confidence: 0,
      message:
        typeof raw.message === 'string' && raw.message.trim()
          ? raw.message.trim()
          : 'This sign is not supported yet.',
    };
  }

  const rawGesture =
    typeof raw.gesture === 'string' ? raw.gesture.trim() : '';

  if (!rawGesture) return null;

  const gesture = rawGesture.toUpperCase().replace(/\s+/g, '_');

  const text = gestureToText(gesture, raw.text);

  const confidence = Number(raw.confidence);

  if (!text || !Number.isFinite(confidence)) {
    return null;
  }

  return {
    supported: true,
    gesture,
    text,
    confidence: Math.max(
      0,
      Math.min(1, Number(confidence.toFixed(4)))
    ),
  };
}

function validateVideoStream(stream) {
  if (!stream || typeof stream.getVideoTracks !== 'function') {
    return {
      ok: false,
      error: 'Local webcam stream is unavailable.',
    };
  }

  const videoTracks = stream.getVideoTracks();

  if (videoTracks.length === 0) {
    return {
      ok: false,
      error: 'No camera video track is active in the current call.',
    };
  }

  const liveTrack = videoTracks.find(
    (track) => track.readyState === 'live'
  );

  if (!liveTrack) {
    return {
      ok: false,
      error: 'The webcam video track has ended.',
    };
  }

  if (!liveTrack.enabled) {
    return {
      ok: false,
      error: 'Your camera is currently turned off.',
    };
  }

  return {
    ok: true,
    track: liveTrack,
  };
}

function computeFrameSignature(context, width, height) {
  const sampleWidth = 16;
  const sampleHeight = 12;

  const tempCanvas = document.createElement('canvas');

  tempCanvas.width = sampleWidth;
  tempCanvas.height = sampleHeight;

  const tempCtx = tempCanvas.getContext('2d');

  if (!tempCtx) return null;

  tempCtx.drawImage(
    context.canvas,
    0,
    0,
    width,
    height,
    0,
    0,
    sampleWidth,
    sampleHeight
  );

  const pixels = tempCtx.getImageData(
    0,
    0,
    sampleWidth,
    sampleHeight
  ).data;

  const signature = new Uint8Array(
    sampleWidth * sampleHeight
  );

  for (let i = 0, j = 0; i < pixels.length; i += 4, j += 1) {
    signature[j] =
      (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
  }

  return signature;
}

function hasSignificantFrameChange(
  prevSignature,
  nextSignature,
  threshold = 4
) {
  if (
    !prevSignature ||
    !nextSignature ||
    prevSignature.length !== nextSignature.length
  ) {
    return true;
  }

  let diffSum = 0;

  for (let i = 0; i < nextSignature.length; i += 1) {
    diffSum += Math.abs(
      prevSignature[i] - nextSignature[i]
    );
  }

  const meanDiff = diffSum / nextSignature.length;

  return meanDiff >= threshold;
}

function captureCanvasBlob(
  videoElement,
  canvas,
  context,
  quality = 0.7
) {
  const sourceWidth =
    videoElement.videoWidth || DEFAULT_CAPTURE_WIDTH;

  const sourceHeight =
    videoElement.videoHeight || DEFAULT_CAPTURE_HEIGHT;

  const scale = Math.min(
    1,
    DEFAULT_CAPTURE_WIDTH / sourceWidth,
    DEFAULT_CAPTURE_HEIGHT / sourceHeight
  );

  const targetWidth = Math.max(
    1,
    Math.round(sourceWidth * scale)
  );

  const targetHeight = Math.max(
    1,
    Math.round(sourceHeight * scale)
  );

  if (
    canvas.width !== targetWidth ||
    canvas.height !== targetHeight
  ) {
    canvas.width = targetWidth;
    canvas.height = targetHeight;
  }

  context.drawImage(
    videoElement,
    0,
    0,
    targetWidth,
    targetHeight
  );

  const signature = computeFrameSignature(
    context,
    targetWidth,
    targetHeight
  );

  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) => resolve({ blob, signature }),
      'image/jpeg',
      quality
    );
  });
}

async function sendFrameToPythonBackend({
  apiUrl,
  blob,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  signal,
}) {
  const formData = new FormData();

  formData.append('frame', blob, 'frame.jpg');

  const controller = new AbortController();

  const timer = setTimeout(
    () => controller.abort(),
    timeoutMs
  );

  const onParentAbort = () => controller.abort();

  signal?.addEventListener('abort', onParentAbort, {
    once: true,
  });

  try {
    const response = await fetch(apiUrl, {
      method: 'POST',
      body: formData,
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(
        `AI backend responded with status ${response.status}`
      );
    }

    const data = await response.json();

    return normalizeRecognitionPayload(data);
  } finally {
    clearTimeout(timer);

    signal?.removeEventListener(
      'abort',
      onParentAbort
    );
  }
}

export function createPythonBackendRecognizer({
  apiUrl = getConfiguredAiEndpoint(),
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
} = {}) {
  if (!apiUrl) return null;

  let canvas = null;
  let context = null;
  let previousSignature = null;
  let staticSkipCount = 0;
  let activeController = null;

  return {
    async predictFrame(videoElement) {
      if (!canvas) {
        canvas = document.createElement('canvas');

        context = canvas.getContext('2d', {
          willReadFrequently: true,
        });
      }

      if (!context) {
        throw new Error(
          'Browser canvas 2D context is unavailable.'
        );
      }

      const { blob, signature } = await captureCanvasBlob(
        videoElement,
        canvas,
        context
      );

      if (!blob) return null;

      if (
        !hasSignificantFrameChange(
          previousSignature,
          signature
        ) &&
        staticSkipCount < MAX_STATIC_FRAME_SKIPS
      ) {
        staticSkipCount += 1;
        return null;
      }

      previousSignature = signature;
      staticSkipCount = 0;

      activeController = new AbortController();

      try {
        return await sendFrameToPythonBackend({
          apiUrl,
          blob,
          timeoutMs,
          signal: activeController.signal,
        });
      } catch (error) {
        if (error?.name === 'AbortError') return null;
        throw error;
      } finally {
        activeController = null;
      }
    },

    stop() {
      activeController?.abort();
      activeController = null;
      previousSignature = null;
      staticSkipCount = 0;
      canvas = null;
      context = null;
    },
  };
}

export function startFrameProcessing({
  stream,
  recognizer,
  fps = DEFAULT_FPS,
  confidenceThreshold = 0,
  onPrediction,
  onError,
}) {
  if (!stream || !recognizer) return () => { };

  const validation = validateVideoStream(stream);

  if (!validation.ok) {
    onError?.(validation.error);
    return () => { };
  }

  let active = true;
  let timerId = null;
  let predicting = false;

  const videoElement = document.createElement('video');

  videoElement.playsInline = true;
  videoElement.muted = true;
  videoElement.autoplay = true;
  videoElement.srcObject = stream;

  const handleTrackEnded = () => {
    if (!active) return;

    onError?.('The local webcam stream ended.');

    stop();
  };

  validation.track.addEventListener(
    'ended',
    handleTrackEnded
  );

  const emitNormalized = (rawResult) => {
    if (!active || !rawResult) return;

    const normalized = normalizeRecognitionPayload(rawResult);

    if (!normalized) return;

    if (
      normalized.supported &&
      normalized.confidence < confidenceThreshold
    ) {
      return;
    }

    onPrediction?.(normalized);
  };

  function stop() {
    if (!active) return;

    active = false;

    validation.track.removeEventListener(
      'ended',
      handleTrackEnded
    );

    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }

    try {
      recognizer.stop?.();
    } catch (error) {
      console.warn(
        '[SignRecognizer] Error while stopping recognizer:',
        error
      );
    }

    videoElement.pause();
    videoElement.srcObject = null;
  }

  const beginSampling = async () => {
    if (!active) return;

    try {
      await videoElement.play();
    } catch (error) {
      if (active) {
        onError?.(
          error?.message ||
          'Unable to read camera frames for sign recognition.'
        );
      }

      return;
    }

    if (!active) return;

    if (typeof recognizer.start === 'function') {
      try {
        await recognizer.start({
          videoElement,
          stream,
          onPrediction: emitNormalized,

          onError: (error) => {
            if (active) {
              const message =
                typeof error === 'string'
                  ? error
                  : error?.message;

              onError?.(
                message ||
                'Sign recognition encountered an error.'
              );
            }
          },
        });
      } catch (error) {
        if (active) {
          onError?.(
            error?.message ||
            'Failed to start the sign language recognizer.'
          );
        }
      }

      return;
    }

    const intervalMs = Math.max(
      100,
      Math.round(1000 / Math.max(1, fps))
    );

    timerId = setInterval(async () => {
      if (!active || predicting) return;

      const liveTrack = stream
        .getVideoTracks()
        .find(
          (track) =>
            track.readyState === 'live' &&
            track.enabled
        );

      if (!liveTrack || videoElement.readyState < 2) {
        return;
      }

      predicting = true;

      try {
        const result = await recognizer.predictFrame(
          videoElement
        );

        if (active && result) {
          emitNormalized(result);
        }
      } catch (error) {
        if (active) {
          onError?.(
            error?.message ||
            'Sign recognition frame processing failed.'
          );
        }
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

export function startRecognition({
  stream,
  apiUrl = getConfiguredAiEndpoint(),
  fps = DEFAULT_FPS,
  confidenceThreshold = DEFAULT_CONFIDENCE_THRESHOLD,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  onResult,
  onError,
} = {}) {
  stopRecognition();

  const validation = validateVideoStream(stream);

  if (!validation.ok) {
    onError?.(validation.error);
    return () => { };
  }

  const customRecognizer = getRegisteredSignRecognizer();

  const recognizer =
    customRecognizer ||
    createPythonBackendRecognizer({
      apiUrl,
      timeoutMs,
    });

  if (!recognizer) {
    onError?.(
      'AI sign recognition backend is not configured. Set VITE_SIGN_AI_URL or register a recognizer.'
    );

    return () => { };
  }

  recognitionState.running = true;

  const stopLoop = startFrameProcessing({
    stream,
    recognizer,
    fps,
    confidenceThreshold,

    onPrediction: (result) => {
      recognitionState.latestResult = result;

      if (result.supported && result.text) {
        recognitionState.latestText = result.text;
      }

      onResult?.(result);
    },

    onError: (message) => {
      onError?.(message);
    },
  });

  recognitionState.stopInternal = () => {
    stopLoop();

    recognitionState.running = false;
    recognitionState.stopInternal = null;
  };

  return stopRecognition;
}

export function stopRecognition() {
  if (typeof recognitionState.stopInternal === 'function') {
    recognitionState.stopInternal();
  } else {
    recognitionState.running = false;
  }
}

export function getRecognizedText() {
  return recognitionState.latestText;
}

export function getLatestRecognition() {
  return recognitionState.latestResult;
}

export function isRecognitionRunning() {
  return recognitionState.running;
}

/* =========================================
   PYTHON WEBSOCKET FRAME PROCESSING
   ========================================= */

export function startPythonFrameProcessing({
  stream,
  websocketUrl,
  onOpen,
  onPrediction,
  onError,
}) {
  if (!stream || typeof stream.getVideoTracks !== 'function') {
    onError?.('Local webcam stream is unavailable.');
    return () => { };
  }

  if (!websocketUrl || typeof websocketUrl !== 'string') {
    onError?.('Python AI WebSocket URL is not configured.');
    return () => { };
  }

  const validation = validateVideoStream(stream);

  if (!validation.ok) {
    onError?.(validation.error);
    return () => { };
  }

  const video = document.createElement('video');
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');

  if (!context) {
    onError?.('Browser canvas 2D context is unavailable.');
    return () => { };
  }

  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;

  canvas.width = DEFAULT_CAPTURE_WIDTH;
  canvas.height = DEFAULT_CAPTURE_HEIGHT;

  let socket = null;
  let animationFrame = null;
  let lastFrameTime = 0;
  let sending = false;
  let stopped = false;
  let hadSocketError = false;
  let unsupportedReported = false;

  const FPS_INTERVAL = 200;

  const handleTrackEnded = () => {
    if (!stopped) {
      onError?.('The local webcam stream ended.');
      stop();
    }
  };

  validation.track.addEventListener(
    'ended',
    handleTrackEnded
  );

  const connect = async () => {
    try {
      await video.play();

      if (stopped) return;

      socket = new WebSocket(websocketUrl);
      socket.binaryType = 'arraybuffer';

      socket.onopen = () => {
        if (!stopped) {
          hadSocketError = false;
          console.log(
            'Connected to SIGNOVA Python AI server'
          );
          onOpen?.();
        }
      };

      socket.onmessage = (event) => {
        if (stopped) return;

        try {
          const data = JSON.parse(event.data);

          if (data.type === 'no_hand') {
            unsupportedReported = false;
            return;
          }

          if (data.type === 'unsupported_sign') {
            if (!unsupportedReported) {
              onPrediction?.({
                supported: false,
                gesture:
                  typeof data.gloss === 'string' ? data.gloss : '',
                confidence: 0,
                message:
                  data.message || 'This sign is not supported yet.',
              });
              unsupportedReported = true;
            }
            return;
          }

          if (data.type !== 'sign_prediction') {
            return;
          }

          unsupportedReported = false;

          const gloss =
            typeof data.gloss === 'string'
              ? data.gloss.trim()
              : '';

          const confidence = Number(data.confidence);

          if (!gloss || !Number.isFinite(confidence)) {
            return;
          }

          const gesture = gloss
            .toUpperCase()
            .replace(/\s+/g, '_');

          const normalized = normalizeRecognitionPayload({
            supported: data.supported,
            gesture,
            text: data.text || gestureToText(gesture),
            confidence,
            message: data.message,
          });

          if (normalized) {
            onPrediction?.(normalized);
          }
        } catch (error) {
          onError?.('Invalid response from AI server.');
        }
      };

      socket.onerror = () => {
        if (!stopped) {
          hadSocketError = true;
          onError?.('Could not connect to the AI server.');
        }
      };

      socket.onclose = () => {
        if (!stopped && !hadSocketError) {
          onError?.('AI server connection closed.');
        }
      };

      const processFrame = async (timestamp) => {
        if (stopped) return;

        animationFrame = requestAnimationFrame(processFrame);

        if (
          !socket ||
          socket.readyState !== WebSocket.OPEN ||
          sending ||
          video.readyState < 2 ||
          timestamp - lastFrameTime < FPS_INTERVAL
        ) {
          return;
        }

        lastFrameTime = timestamp;
        sending = true;

        try {
          context.drawImage(
            video,
            0,
            0,
            canvas.width,
            canvas.height
          );

          const blob = await new Promise((resolve) => {
            canvas.toBlob(
              resolve,
              'image/jpeg',
              0.65
            );
          });

          if (
            !stopped &&
            blob &&
            socket?.readyState === WebSocket.OPEN
          ) {
            socket.send(await blob.arrayBuffer());
          }
        } catch (error) {
          if (!stopped) {
            onError?.('Failed to send camera frame.');
          }
        } finally {
          sending = false;
        }
      };

      animationFrame = requestAnimationFrame(processFrame);
    } catch (error) {
      if (!stopped) {
        onError?.(
          error?.message ||
          'Unable to start camera frame processing.'
        );
      }
    }
  };

  function stop() {
    if (stopped) return;

    stopped = true;

    if (animationFrame !== null) {
      cancelAnimationFrame(animationFrame);
      animationFrame = null;
    }

    validation.track.removeEventListener(
      'ended',
      handleTrackEnded
    );

    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;

      if (
        socket.readyState === WebSocket.OPEN ||
        socket.readyState === WebSocket.CONNECTING
      ) {
        socket.close();
      }

      socket = null;
    }

    video.pause();
    video.srcObject = null;
  }

  connect();

  return stop;
}