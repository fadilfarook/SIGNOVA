import { useCallback, useEffect, useRef, useState } from 'react';

import {
  getConfiguredAiEndpoint,
  getRegisteredSignRecognizer,
  getRecognizedText,
  normalizeRecognitionPayload,
  startPythonFrameProcessing,
  stopRecognition,
  subscribeRecognizerAvailability,
} from '../lib/signRecognizer';

const SUBTITLE_TTL_MS = 5000;
const ERROR_TTL_MS = 4000;

export function useSignTranslation({
  socket,
  call,
  localStream,
  cameraEnabled,
  connectionState,
  participantId,
}) {
  const [signLanguageEnabled, setSignLanguageEnabled] = useState(false);
  const [recognizer, setRecognizer] = useState(
    () => getRegisteredSignRecognizer()
  );
  const [recognizerStatus, setRecognizerStatus] = useState('idle');
  const [peerSigning, setPeerSigning] = useState(false);
  const [remoteSubtitle, setRemoteSubtitle] = useState(null);
  const [localTranslation, setLocalTranslation] = useState(null);
  const [history, setHistory] = useState([]);
  const [signError, setSignError] = useState('');
  const [socketSignStarted, setSocketSignStarted] = useState(false);

  const callRef = useRef(call);
  const enabledRef = useRef(signLanguageEnabled);
  const startedCallIdRef = useRef(null);
  const startingCallIdRef = useRef(null);
  const connectionStateRef = useRef(connectionState);
  const subtitleTimerRef = useRef(null);
  const errorTimerRef = useRef(null);

  callRef.current = call;
  enabledRef.current = signLanguageEnabled;
  connectionStateRef.current = connectionState;

  const isCallConnected = Boolean(
    call?.callId &&
    connectionState === 'connected'
  );

  const aiEndpoint = getConfiguredAiEndpoint();

  const aiWebSocketBaseUrl =
    import.meta.env.VITE_SIGNOVA_AI_WS_URL ||
    'ws://localhost:8000';

  const modelAvailable = Boolean(
    recognizer || aiEndpoint || aiWebSocketBaseUrl
  );

  // Clear subtitle timer
  const clearSubtitleTimer = useCallback(() => {
    if (subtitleTimerRef.current) {
      clearTimeout(subtitleTimerRef.current);
      subtitleTimerRef.current = null;
    }
  }, []);

  // Clear error timer
  const clearErrorTimer = useCallback(() => {
    if (errorTimerRef.current) {
      clearTimeout(errorTimerRef.current);
      errorTimerRef.current = null;
    }
  }, []);

  // Display sign recognition errors
  const showSignError = useCallback(
    (message, { autoClear = false } = {}) => {
      clearErrorTimer();

      setSignError(
        message || 'Sign language recognition error.'
      );

      if (autoClear) {
        errorTimerRef.current = setTimeout(() => {
          setSignError('');
          errorTimerRef.current = null;
        }, ERROR_TTL_MS);
      }
    },
    [clearErrorTimer]
  );

  const clearSignError = useCallback(() => {
    clearErrorTimer();
    setSignError('');
  }, [clearErrorTimer]);

  // Check registered recognizer availability
  useEffect(() => {
    setRecognizer(getRegisteredSignRecognizer());

    return subscribeRecognizerAvailability((nextRecognizer) => {
      setRecognizer(nextRecognizer);
    });
  }, []);

  // Store translation history
  const recordHistoryItem = useCallback((entry) => {
    setHistory((current) => [entry, ...current].slice(0, 30));
  }, []);

  // Report recognition errors
  const reportRecognitionError = useCallback(
    (message, code = 'RECOGNITION_ERROR') => {
      const text =
        typeof message === 'string' && message.trim()
          ? message.trim()
          : 'Sign language recognition encountered an error.';

      showSignError(text);
      setRecognizerStatus('error');

      const activeCallId = callRef.current?.callId;

      if (
        socket?.connected &&
        activeCallId &&
        startedCallIdRef.current === activeCallId
      ) {
        socket.emit('sign:error', {
          callId: activeCallId,
          code,
          message: text,
        });
      }
    },
    [showSignError, socket]
  );

  // Receive and submit sign predictions
  const submitPrediction = useCallback(
    (rawPrediction) => {
      if (!enabledRef.current) return;

      const normalized =
        normalizeRecognitionPayload(rawPrediction);

      if (!normalized) {
        reportRecognitionError(
          'Received an invalid gesture prediction payload.',
          'INVALID_PAYLOAD'
        );
        return;
      }

      const activeCall = callRef.current;

      if (
        socket?.connected &&
        activeCall?.callId &&
        connectionState === 'connected' &&
        socketSignStarted &&
        startedCallIdRef.current === activeCall.callId
      ) {
        socket.emit(
          'sign:recognized',
          {
            callId: activeCall.callId,
            ...normalized,
          },
          (ack) => {
            if (ack?.accepted && ack.translation) {
              const item = {
                gesture: ack.translation.gesture,
                text: ack.translation.text,
                confidence: ack.translation.confidence,
                timestamp: ack.translation.timestamp,
                direction: 'outgoing',
              };

              setLocalTranslation(item);
              recordHistoryItem(item);
              clearSignError();
            } else if (ack?.reason === 'below_confidence_threshold') {
              showSignError(
                'The sign was not clear enough. Hold the gesture steady and try again.',
                { autoClear: true }
              );
            }
          }
        );

        return;
      }

      // Standalone preview fallback
      if (normalized.supported === false) {
        showSignError(
          normalized.message || 'This sign is not supported yet.',
          { autoClear: true }
        );

        return;
      }

      const item = {
        gesture: normalized.gesture,
        text: normalized.text,
        confidence: normalized.confidence,
        timestamp:
          rawPrediction?.timestamp || new Date().toISOString(),
        direction: 'outgoing',
      };

      setLocalTranslation(item);
      recordHistoryItem(item);
    },
    [
      clearSignError,
      recordHistoryItem,
      reportRecognitionError,
      showSignError,
      connectionState,
      socketSignStarted,
      socket,
    ]
  );

  // Listen to Member 3's CustomEvent
  useEffect(() => {
    const handleCustomTranslation = (event) => {
      if (!enabledRef.current) return;

      submitPrediction(event.detail);
    };

    window.addEventListener(
      'signova:translation',
      handleCustomTranslation
    );

    return () => {
      window.removeEventListener(
        'signova:translation',
        handleCustomTranslation
      );
    };
  }, [submitPrediction]);

  // Socket.IO sign events
  useEffect(() => {
    if (!socket) return undefined;

    const handleSignStart = (payload = {}) => {
      if (payload.callId !== callRef.current?.callId) return;

      setPeerSigning(true);
    };

    const handleSignStop = (payload = {}) => {
      if (payload.callId !== callRef.current?.callId) return;

      setPeerSigning(false);
      clearSubtitleTimer();
      setRemoteSubtitle(null);
    };

    const handleSignTranslation = (payload = {}) => {
      if (payload.callId !== callRef.current?.callId) return;

      if (payload.supported === false) return;

      const subtitle = {
        gesture: payload.gesture || '',
        text: payload.text || '',
        confidence:
          typeof payload.confidence === 'number'
            ? payload.confidence
            : null,
        senderName:
          payload.senderName ||
          callRef.current?.peerName ||
          'Participant',
        timestamp:
          payload.timestamp || new Date().toISOString(),
        direction: 'incoming',
      };

      setRemoteSubtitle(subtitle);
      recordHistoryItem(subtitle);

      clearSubtitleTimer();

      subtitleTimerRef.current = setTimeout(() => {
        setRemoteSubtitle(null);
        subtitleTimerRef.current = null;
      }, SUBTITLE_TTL_MS);
    };

    const handleSignError = (payload = {}) => {
      if (
        payload.callId &&
        callRef.current?.callId &&
        payload.callId !== callRef.current.callId
      ) {
        return;
      }

      const isUnsupported =
        payload.code === 'UNSUPPORTED_SIGN';

      showSignError(
        payload.message || 'Sign language recognition error.',
        { autoClear: isUnsupported }
      );
    };

    const handleSocketDisconnect = () => {
      stopRecognition();

      startedCallIdRef.current = null;
      startingCallIdRef.current = null;

      setSocketSignStarted(false);
      setSignLanguageEnabled(false);
      setPeerSigning(false);

      clearSubtitleTimer();
      setRemoteSubtitle(null);
      setRecognizerStatus('idle');
    };

    socket.on('sign:start', handleSignStart);
    socket.on('sign:stop', handleSignStop);
    socket.on('sign:translation', handleSignTranslation);
    socket.on('sign:error', handleSignError);
    socket.on('disconnect', handleSocketDisconnect);

    return () => {
      socket.off('sign:start', handleSignStart);
      socket.off('sign:stop', handleSignStop);
      socket.off('sign:translation', handleSignTranslation);
      socket.off('sign:error', handleSignError);
      socket.off('disconnect', handleSocketDisconnect);
    };
  }, [
    clearSubtitleTimer,
    recordHistoryItem,
    showSignError,
    socket,
  ]);

  // Reset when the call terminates
  useEffect(() => {
    if (call?.callId) return;

    stopRecognition();

    const activeSignCallId =
      startedCallIdRef.current || startingCallIdRef.current;
    if (activeSignCallId && socket?.connected) {
      socket.emit('sign:stop', {
        callId: activeSignCallId,
        reason: 'call_ended',
      });
    }

    startedCallIdRef.current = null;
    startingCallIdRef.current = null;

    setSocketSignStarted(false);
    setSignLanguageEnabled(false);
    setPeerSigning(false);

    clearSubtitleTimer();
    setRemoteSubtitle(null);
    setLocalTranslation(null);
    setRecognizerStatus('idle');

    clearSignError();
  }, [
    call?.callId,
    clearSignError,
    clearSubtitleTimer,
    socket,
  ]);

  // Synchronize sign:start and sign:stop with Socket.IO
  useEffect(() => {
    const activeCallId = call?.callId;

    const shouldBeStarted = Boolean(
      signLanguageEnabled &&
      isCallConnected &&
      socket?.connected &&
      activeCallId
    );

    if (shouldBeStarted) {
      if (
        startedCallIdRef.current !== activeCallId &&
        startingCallIdRef.current !== activeCallId
      ) {
        const previousSignCallId =
          startedCallIdRef.current || startingCallIdRef.current;
        if (previousSignCallId) {
          socket.emit('sign:stop', {
            callId: previousSignCallId,
            reason: 'call_switched',
          });
        }

        startedCallIdRef.current = null;
        startingCallIdRef.current = activeCallId;
        setSocketSignStarted(false);
        socket.emit('sign:start', {
          callId: activeCallId,
        }, (ack) => {
          const isCurrentRequest =
            startingCallIdRef.current === activeCallId;
          if (isCurrentRequest) startingCallIdRef.current = null;

          if (!ack?.ok) {
            if (
              isCurrentRequest &&
              enabledRef.current &&
              callRef.current?.callId === activeCallId
            ) {
              showSignError(
                ack?.error?.message ||
                  'Could not start sign language translation.'
              );
            }
            return;
          }

          if (!isCurrentRequest) return;

          const stillActive =
            enabledRef.current &&
            callRef.current?.callId === activeCallId &&
            connectionStateRef.current === 'connected' &&
            socket.connected;

          if (!stillActive) {
            socket.emit('sign:stop', {
              callId: activeCallId,
              reason: 'disabled',
            });
            return;
          }

          startedCallIdRef.current = activeCallId;
          setSocketSignStarted(true);
        });
      }

      return undefined;
    }

    const activeSignCallId =
      startedCallIdRef.current || startingCallIdRef.current;
    if (activeSignCallId && socket?.connected) {
      socket.emit('sign:stop', {
        callId: activeSignCallId,
        reason: 'disabled',
      });
    }

    startedCallIdRef.current = null;
    startingCallIdRef.current = null;
    setSocketSignStarted(false);

    return undefined;
  }, [
    call?.callId,
    isCallConnected,
    showSignError,
    signLanguageEnabled,
    socket,
  ]);

  // Connect the existing WebRTC camera stream to Python AI WebSocket
  useEffect(() => {
    if (!signLanguageEnabled) {
      setRecognizerStatus('idle');
      return undefined;
    }

    if (!isCallConnected) {
      setRecognizerStatus('starting');
      return undefined;
    }

    if (!socketSignStarted || startedCallIdRef.current !== call?.callId) {
      setRecognizerStatus('starting');
      return undefined;
    }

    if (
      !cameraEnabled ||
      !localStream ||
      localStream.getVideoTracks().length === 0
    ) {
      setRecognizerStatus('camera_off');
      return undefined;
    }

    if (!participantId || !call?.callId) {
      setRecognizerStatus('starting');
      return undefined;
    }

    setRecognizerStatus('starting');

    const AI_SERVER_URL =
      import.meta.env.VITE_SIGNOVA_AI_WS_URL ||
      'ws://localhost:8000';

    const websocketUrl =
      `${AI_SERVER_URL.replace(/\/$/, '')}/ws/${encodeURIComponent(call.callId)}/${encodeURIComponent(participantId)}`;

    const stopProcessing = startPythonFrameProcessing({
      stream: localStream,
      websocketUrl,
      onOpen: () => {
        setRecognizerStatus('active');
      },
      onPrediction: submitPrediction,
      onError: (message) => {
        reportRecognitionError(message, 'RECOGNITION_ERROR');
      },
    });

    return () => {
      stopProcessing();
    };
  }, [
    signLanguageEnabled,
    isCallConnected,
    cameraEnabled,
    localStream,
    call?.callId,
    socketSignStarted,
    participantId,
    submitPrediction,
    reportRecognitionError,
  ]);

  // Clear timers when component unmounts
  useEffect(() => {
    return () => {
      clearSubtitleTimer();
      clearErrorTimer();
    };
  }, [clearErrorTimer, clearSubtitleTimer]);

  // Enable or disable sign language
  const toggleSignLanguage = useCallback(() => {
    clearSignError();

    setSignLanguageEnabled((current) => !current);
  }, [clearSignError]);

  return {
    signLanguageEnabled,
    setSignLanguageEnabled,
    toggleSignLanguage,
    modelAvailable,
    recognizerStatus,
    peerSigning,
    remoteSubtitle,
    localTranslation,
    history,
    signError,
    clearSignError,
    submitPrediction,
    reportRecognitionError,
    getRecognizedText,
  };
}