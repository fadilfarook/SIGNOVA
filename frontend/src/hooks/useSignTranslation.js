import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getRegisteredSignRecognizer,
  normalizeRecognitionPayload,
  startFrameProcessing,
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
}) {
  const [signLanguageEnabled, setSignLanguageEnabled] = useState(false);
  const [recognizer, setRecognizer] = useState(() => getRegisteredSignRecognizer());
  const [recognizerStatus, setRecognizerStatus] = useState('idle');
  const [peerSigning, setPeerSigning] = useState(false);
  const [remoteSubtitle, setRemoteSubtitle] = useState(null);
  const [localTranslation, setLocalTranslation] = useState(null);
  const [history, setHistory] = useState([]);
  const [signError, setSignError] = useState('');

  const callRef = useRef(call);
  const enabledRef = useRef(signLanguageEnabled);
  const startedCallIdRef = useRef(null);
  const subtitleTimerRef = useRef(null);
  const errorTimerRef = useRef(null);

  callRef.current = call;
  enabledRef.current = signLanguageEnabled;

  const isCallConnected = Boolean(
    call?.callId && (call.status === 'connecting' || connectionState === 'connected')
  );
  const modelAvailable = Boolean(recognizer);

  const clearSubtitleTimer = useCallback(() => {
    if (subtitleTimerRef.current) {
      clearTimeout(subtitleTimerRef.current);
      subtitleTimerRef.current = null;
    }
  }, []);

  const clearErrorTimer = useCallback(() => {
    if (errorTimerRef.current) {
      clearTimeout(errorTimerRef.current);
      errorTimerRef.current = null;
    }
  }, []);

  const showSignError = useCallback((message, { autoClear = false } = {}) => {
    clearErrorTimer();
    setSignError(message || 'Sign language recognition error.');
    if (autoClear) {
      errorTimerRef.current = setTimeout(() => {
        setSignError('');
        errorTimerRef.current = null;
      }, ERROR_TTL_MS);
    }
  }, [clearErrorTimer]);

  const clearSignError = useCallback(() => {
    clearErrorTimer();
    setSignError('');
  }, [clearErrorTimer]);

  useEffect(() => {
    setRecognizer(getRegisteredSignRecognizer());
    return subscribeRecognizerAvailability((nextRecognizer) => {
      setRecognizer(nextRecognizer);
    });
  }, []);

  const recordHistoryItem = useCallback((entry) => {
    setHistory((current) => [entry, ...current].slice(0, 30));
  }, []);

  const reportRecognitionError = useCallback((message, code = 'RECOGNITION_ERROR') => {
    const text = typeof message === 'string' && message.trim()
      ? message.trim()
      : 'Sign language recognition encountered an error.';
    showSignError(text);
    setRecognizerStatus('error');

    const activeCallId = callRef.current?.callId;
    if (socket?.connected && activeCallId && startedCallIdRef.current === activeCallId) {
      socket.emit('sign:error', { callId: activeCallId, code, message: text });
    }
  }, [showSignError, socket]);

  const submitPrediction = useCallback((rawPrediction) => {
    if (!enabledRef.current) return;

    const normalized = normalizeRecognitionPayload(rawPrediction);
    if (!normalized) {
      reportRecognitionError('Received an invalid gesture prediction payload.', 'INVALID_PAYLOAD');
      return;
    }

    const activeCall = callRef.current;
    if (socket?.connected && activeCall?.callId && startedCallIdRef.current === activeCall.callId) {
      socket.emit(
        'sign:recognized',
        { callId: activeCall.callId, ...normalized },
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
          }
        }
      );
      return;
    }

    // Standalone preview fallback when not in an active connected call.
    if (normalized.supported === false) {
      showSignError(normalized.message || 'This sign is not supported yet.', { autoClear: true });
      return;
    }

    const item = {
      gesture: normalized.gesture,
      text: normalized.text,
      confidence: normalized.confidence,
      timestamp: rawPrediction?.timestamp || new Date().toISOString(),
      direction: 'outgoing',
    };
    setLocalTranslation(item);
    recordHistoryItem(item);
  }, [clearSignError, recordHistoryItem, reportRecognitionError, showSignError, socket]);

  // Listen to Member 3's CustomEvent contract ('signova:translation') while enabled.
  useEffect(() => {
    const handleCustomTranslation = (event) => {
      if (!enabledRef.current) return;
      submitPrediction(event.detail);
    };
    window.addEventListener('signova:translation', handleCustomTranslation);
    return () => window.removeEventListener('signova:translation', handleCustomTranslation);
  }, [submitPrediction]);

  // Subscribe to Socket.IO sign events on the existing socket connection.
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
        confidence: typeof payload.confidence === 'number' ? payload.confidence : null,
        senderName: payload.senderName || callRef.current?.peerName || 'Participant',
        timestamp: payload.timestamp || new Date().toISOString(),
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
      if (payload.callId && callRef.current?.callId && payload.callId !== callRef.current.callId) return;
      const isUnsupported = payload.code === 'UNSUPPORTED_SIGN';
      showSignError(payload.message || 'Sign language recognition error.', { autoClear: isUnsupported });
    };

    const handleSocketDisconnect = () => {
      startedCallIdRef.current = null;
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
  }, [clearSubtitleTimer, recordHistoryItem, showSignError, socket]);

  // Reset sign translation state when the call terminates.
  useEffect(() => {
    if (call?.callId) return;

    if (startedCallIdRef.current && socket?.connected) {
      socket.emit('sign:stop', { callId: startedCallIdRef.current, reason: 'call_ended' });
    }
    startedCallIdRef.current = null;
    setSignLanguageEnabled(false);
    setPeerSigning(false);
    clearSubtitleTimer();
    setRemoteSubtitle(null);
    setLocalTranslation(null);
    setRecognizerStatus('idle');
    clearSignError();
  }, [call?.callId, clearSignError, clearSubtitleTimer, socket]);

  // Synchronize sign:start and sign:stop with the active call room.
  useEffect(() => {
    const activeCallId = call?.callId;
    const shouldBeStarted = Boolean(signLanguageEnabled && isCallConnected && socket?.connected && activeCallId);

    if (shouldBeStarted) {
      if (startedCallIdRef.current !== activeCallId) {
        if (startedCallIdRef.current) {
          socket.emit('sign:stop', { callId: startedCallIdRef.current, reason: 'call_switched' });
        }
        startedCallIdRef.current = activeCallId;
        socket.emit('sign:start', { callId: activeCallId });
      }
      return undefined;
    }

    if (startedCallIdRef.current && socket?.connected) {
      socket.emit('sign:stop', { callId: startedCallIdRef.current, reason: 'disabled' });
    }
    startedCallIdRef.current = null;
    return undefined;
  }, [call?.callId, isCallConnected, signLanguageEnabled, socket]);

  // Connect Member 3's AI/ML model to the local WebRTC camera stream when enabled.
  useEffect(() => {
    if (!signLanguageEnabled) {
      setRecognizerStatus('idle');
      return undefined;
    }

    if (!isCallConnected) {
      setRecognizerStatus(recognizer ? 'starting' : 'model_unavailable');
      return undefined;
    }

    if (!cameraEnabled || !localStream || localStream.getVideoTracks().length === 0) {
      setRecognizerStatus('camera_off');
      return undefined;
    }

    if (!recognizer) {
      setRecognizerStatus('model_unavailable');
      return undefined;
    }

    setRecognizerStatus('active');
    const stopProcessing = startFrameProcessing({
      stream: localStream,
      recognizer,
      onPrediction: submitPrediction,
      onError: (message) => reportRecognitionError(message, 'RECOGNITION_ERROR'),
    });

    return () => {
      stopProcessing();
    };
  }, [
    cameraEnabled,
    isCallConnected,
    localStream,
    recognizer,
    reportRecognitionError,
    signLanguageEnabled,
    submitPrediction,
  ]);

  useEffect(() => () => {
    clearSubtitleTimer();
    clearErrorTimer();
  }, [clearErrorTimer, clearSubtitleTimer]);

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
  };
}
