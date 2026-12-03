import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createPeerConnection,
  describeMediaError,
  getCallMedia,
  listVideoDevices,
  requestCameraStream,
} from '../lib/webrtc';

export function useCall(socket) {
  const [call, setCall] = useState(null);
  const [incomingCall, setIncomingCall] = useState(null);
  const [localStream, setLocalStream] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [microphoneEnabled, setMicrophoneEnabled] = useState(true);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [availableCameras, setAvailableCameras] = useState([]);
  const [selectedCameraId, setSelectedCameraId] = useState('');
  const [callError, setCallError] = useState('');
  const [connectionState, setConnectionState] = useState('new');
  const peerConnectionRef = useRef(null);
  const videoSenderRef = useRef(null);
  const localStreamRef = useRef(null);
  const remoteStreamRef = useRef(null);
  const pendingCandidatesRef = useRef([]);
  const callRef = useRef(null);
  const offerForCallIdRef = useRef(null);
  const iceRestartAttemptedRef = useRef(false);
  const recoveryTimerRef = useRef(null);
  const endActiveCallRef = useRef(() => {});

  const updateCall = useCallback((nextCall) => {
    const resolvedCall = typeof nextCall === 'function' ? nextCall(callRef.current) : nextCall;
    callRef.current = resolvedCall;
    setCall(resolvedCall);
  }, []);

  const refreshCameras = useCallback(async () => {
    const cameras = await listVideoDevices();
    setAvailableCameras(cameras);
    setSelectedCameraId((current) => {
      if (current && cameras.some((cam) => cam.deviceId === current)) return current;
      return cameras.find((cam) => cam.deviceId)?.deviceId || '';
    });
    return cameras;
  }, []);

  useEffect(() => {
    refreshCameras();
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices?.addEventListener) return undefined;
    mediaDevices.addEventListener('devicechange', refreshCameras);
    return () => mediaDevices.removeEventListener('devicechange', refreshCameras);
  }, [refreshCameras]);

  const releaseMedia = useCallback(() => {
    if (peerConnectionRef.current) {
      peerConnectionRef.current.ontrack = null;
      peerConnectionRef.current.close();
      peerConnectionRef.current = null;
    }
    videoSenderRef.current = null;
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
    }
    remoteStreamRef.current = null;
    pendingCandidatesRef.current = [];
    offerForCallIdRef.current = null;
    iceRestartAttemptedRef.current = false;
    if (recoveryTimerRef.current) {
      clearTimeout(recoveryTimerRef.current);
      recoveryTimerRef.current = null;
    }
    setLocalStream(null);
    setRemoteStream(null);
    setMicrophoneEnabled(true);
    setCameraEnabled(true);
    setConnectionState('new');
  }, []);

  const prepareMedia = useCallback(async (audioOnly = false) => {
    if (localStreamRef.current) return localStreamRef.current;
    try {
      const stream = await getCallMedia({
        audioOnly,
        preferredVideoDeviceId: selectedCameraId || undefined,
      });
      const audioTracks = stream.getAudioTracks();
      const videoTracks = stream.getVideoTracks();
      if (!audioTracks.some((track) => track.readyState === 'live')) {
        stream.getTracks().forEach((track) => track.stop());
        throw new Error('No active microphone was found. Connect a microphone and allow access in your browser settings.');
      }
      if (!audioOnly && !videoTracks.some((track) => track.readyState === 'live')) {
        stream.getTracks().forEach((track) => track.stop());
        throw new Error('No camera was found on this device. Connect a webcam or check Windows 11 camera privacy settings.');
      }

      console.info('[WebRTC] Local media acquired.', {
        audioTracks: audioTracks.length,
        videoTracks: videoTracks.length,
      });
      localStreamRef.current = stream;
      setLocalStream(stream);
      setCameraEnabled(videoTracks.length > 0);
      setMicrophoneEnabled(audioTracks.some((track) => track.enabled));
      if (!audioOnly && videoTracks[0]) {
        const activeDeviceId = videoTracks[0].getSettings?.().deviceId;
        if (activeDeviceId) setSelectedCameraId(activeDeviceId);
      }
      refreshCameras();
      return stream;
    } catch (error) {
      console.error('[WebRTC] Could not acquire local media.', error);
      const message = describeMediaError(error, { audioOnly });
      setCallError(message);
      throw new Error(message);
    }
  }, [refreshCameras, selectedCameraId]);

  const ensurePeerConnection = useCallback(async (callId, { audioOnly = false } = {}) => {
    if (peerConnectionRef.current) return peerConnectionRef.current;
    const stream = await prepareMedia(audioOnly);
    const peerConnection = createPeerConnection({
      onIceCandidate: (candidate) => {
        socket?.emit('call:ice-candidate', { callId, candidate });
      },
      onTrack: (event) => {
        if (!event.track) {
          console.error('[WebRTC] Received a track event without a media track.');
          return;
        }
        let streamFromPeer = remoteStreamRef.current;
        if (!streamFromPeer) {
          streamFromPeer = new MediaStream();
          remoteStreamRef.current = streamFromPeer;
        }
        if (!streamFromPeer.getTracks().some((track) => track.id === event.track.id)) {
          streamFromPeer.addTrack(event.track);
        }
        // Pass a new MediaStream wrapper so React updates when additional tracks (e.g. video after audio) arrive.
        setRemoteStream(new MediaStream(streamFromPeer.getTracks()));
      },
      onConnectionStateChange: (state) => {
        setConnectionState(state);
        if (state === 'connected' || state === 'closed') {
          if (state === 'connected') iceRestartAttemptedRef.current = false;
          if (recoveryTimerRef.current) {
            clearTimeout(recoveryTimerRef.current);
            recoveryTimerRef.current = null;
          }
          return;
        }
        if (state === 'disconnected') {
          if (recoveryTimerRef.current) return;
          recoveryTimerRef.current = setTimeout(() => {
            recoveryTimerRef.current = null;
            if (peerConnectionRef.current?.connectionState === 'disconnected') {
              endActiveCallRef.current('The call connection was lost.');
            }
          }, 12000);
          return;
        }
        if (state === 'failed') {
          const peerConnection = peerConnectionRef.current;
          const currentCall = callRef.current;
          if (peerConnection && currentCall?.direction === 'outgoing' && !iceRestartAttemptedRef.current) {
            iceRestartAttemptedRef.current = true;
            peerConnection.restartIce();
            peerConnection.createOffer({ iceRestart: true })
              .then(async (offer) => {
                if (callRef.current?.callId !== callId) return;
                await peerConnection.setLocalDescription(offer);
                console.info('[WebRTC] Sending ICE restart offer.');
                socket?.emit('call:offer', {
                  callId,
                  offer: peerConnection.localDescription.toJSON(),
                  mediaType: currentCall.mediaType === 'audio' ? 'audio' : 'video',
                });
              })
              .catch((error) => {
                console.error('[WebRTC] ICE restart failed.', error);
                endActiveCallRef.current('The call connection failed. Check your network and try again.');
              });
            return;
          }
          endActiveCallRef.current('The call connection failed. Check your network and try again.');
        }
      },
    });
    stream.getTracks().forEach((track) => {
      const sender = peerConnection.addTrack(track, stream);
      if (track.kind === 'video') videoSenderRef.current = sender;
      console.info(`[WebRTC] Added local ${track.kind} track to the peer connection.`, {
        enabled: track.enabled,
        readyState: track.readyState,
      });
    });
    peerConnectionRef.current = peerConnection;
    return peerConnection;
  }, [prepareMedia, socket]);

  const flushCandidates = useCallback(async (peerConnection) => {
    const queuedCandidates = pendingCandidatesRef.current;
    pendingCandidatesRef.current = [];
    for (const candidate of queuedCandidates) {
      try {
        await peerConnection.addIceCandidate(candidate);
      } catch (error) {
        if (peerConnection.signalingState === 'closed') return;
        console.error('[WebRTC] Could not apply a queued ICE candidate.', error);
        setCallError(error.message || 'Could not connect the call media.');
      }
    }
  }, []);

  const resetCall = useCallback(() => {
    setIncomingCall(null);
    updateCall(null);
    releaseMedia();
  }, [releaseMedia, updateCall]);

  const endActiveCall = useCallback((reasonMessage) => {
    if (reasonMessage) setCallError(reasonMessage);
    const activeCallId = callRef.current?.callId;
    if (socket && activeCallId) socket.emit('call:end', { callId: activeCallId });
    resetCall();
  }, [resetCall, socket]);

  useEffect(() => {
    endActiveCallRef.current = endActiveCall;
  }, [endActiveCall]);

  useEffect(() => {
    if (!socket) return undefined;

    const handleIncoming = (payload) => {
      setIncomingCall(payload);
      updateCall({
        callId: payload.callId,
        peerId: payload.callerId,
        peerName: payload.callerName,
        direction: 'incoming',
        status: 'ringing',
        mediaType: payload.mediaType === 'audio' ? 'audio' : 'video',
      });
    };
    const handleRinging = ({ callId, calleeId }) => {
      updateCall((previous) => {
        if (!previous || previous.direction !== 'outgoing' || (previous.callId && previous.callId !== callId)) return previous;
        if (previous.callId === callId && previous.status !== 'calling') return previous;
        return {
          ...previous,
          callId,
          peerId: calleeId,
          status: previous.status === 'calling' ? 'ringing' : previous.status,
        };
      });
    };
    const handleAccepted = ({ callId }) => {
      updateCall((previous) => {
        if (!previous || (previous.callId && previous.callId !== callId)) return previous;
        return { ...previous, callId, status: 'connecting' };
      });
    };
    const handleOffer = async ({ callId, offer, mediaType }) => {
      if (callRef.current?.callId !== callId || callRef.current.direction !== 'incoming') return;
      const resolvedMediaType = mediaType === 'audio'
        ? 'audio'
        : mediaType === 'video'
          ? 'video'
          : callRef.current.mediaType;
      if (resolvedMediaType !== callRef.current.mediaType) {
        updateCall((previous) => (previous ? { ...previous, mediaType: resolvedMediaType } : previous));
      }
      try {
        console.info('[WebRTC] Received offer.');
        const peerConnection = await ensurePeerConnection(callId, { audioOnly: resolvedMediaType === 'audio' });
        await peerConnection.setRemoteDescription(offer);
        await flushCandidates(peerConnection);
        const answer = await peerConnection.createAnswer();
        await peerConnection.setLocalDescription(answer);
        console.info('[WebRTC] Sending answer.');
        socket.emit('call:answer', { callId, answer: peerConnection.localDescription.toJSON() });
      } catch (error) {
        console.error('[WebRTC] Could not process the incoming offer.', error);
        setCallError(error.message || 'Unable to answer the call.');
        socket.emit('call:end', { callId });
        resetCall();
      }
    };
    const handleAnswer = async ({ callId, answer }) => {
      if (callRef.current?.callId !== callId) return;
      try {
        const peerConnection = peerConnectionRef.current;
        if (!peerConnection) throw new Error('The call connection was not ready for the answer.');
        console.info('[WebRTC] Received answer.');
        await peerConnection.setRemoteDescription(answer);
        await flushCandidates(peerConnection);
      } catch (error) {
        console.error('[WebRTC] Could not apply the call answer.', error);
        setCallError(error.message || 'Unable to complete the call connection.');
      }
    };
    const handleCandidate = async ({ callId, candidate }) => {
      if (callRef.current?.callId !== callId) return;
      try {
        const peerConnection = peerConnectionRef.current;
        if (!peerConnection || peerConnection.signalingState === 'closed' || !peerConnection.remoteDescription) {
          if (peerConnection?.signalingState === 'closed') return;
          console.debug('[WebRTC] Queuing ICE candidate until the remote description is ready.');
          pendingCandidatesRef.current.push(candidate);
        } else {
          await peerConnection.addIceCandidate(candidate);
          console.debug('[WebRTC] Applied remote ICE candidate.');
        }
      } catch (error) {
        console.error('[WebRTC] Could not apply a remote ICE candidate.', error);
        setCallError(error.message || 'Could not connect the call media.');
      }
    };
    const handleRejected = ({ callId, reason }) => {
      const current = callRef.current;
      if (current?.direction === 'outgoing' && (!current.callId || current.callId === callId)) {
        setCallError(reason === 'media_unavailable'
          ? 'The other person could not access their camera or microphone.'
          : 'The other person declined the call.');
        resetCall();
      }
    };
    const handleEnded = ({ callId, reason }) => {
      if (!callRef.current || callRef.current.callId !== callId) return;
      if (reason === 'user_disconnected') setCallError('The other person disconnected.');
      else if ((reason === 'no_answer' || reason === 'timeout') && callRef.current.direction === 'outgoing') {
        setCallError('The call was not answered.');
      }
      resetCall();
    };
    const handleUnavailable = ({ calleeId, reason }) => {
      if (callRef.current?.direction !== 'outgoing' || callRef.current.peerId !== calleeId || callRef.current.callId) return;
      setCallError(reason === 'busy' ? 'This person is already on another call.' : 'This person is offline.');
      resetCall();
    };
    const handleSocketDisconnect = () => {
      if (!callRef.current) return;
      setCallError('You were disconnected from the call.');
      resetCall();
    };

    socket.on('call:incoming', handleIncoming);
    socket.on('call:ringing', handleRinging);
    socket.on('call:accepted', handleAccepted);
    socket.on('call:offer', handleOffer);
    socket.on('call:answer', handleAnswer);
    socket.on('call:ice-candidate', handleCandidate);
    socket.on('call:rejected', handleRejected);
    socket.on('call:ended', handleEnded);
    socket.on('call:unavailable', handleUnavailable);
    socket.on('disconnect', handleSocketDisconnect);

    return () => {
      socket.off('call:incoming', handleIncoming);
      socket.off('call:ringing', handleRinging);
      socket.off('call:accepted', handleAccepted);
      socket.off('call:offer', handleOffer);
      socket.off('call:answer', handleAnswer);
      socket.off('call:ice-candidate', handleCandidate);
      socket.off('call:rejected', handleRejected);
      socket.off('call:ended', handleEnded);
      socket.off('call:unavailable', handleUnavailable);
      socket.off('disconnect', handleSocketDisconnect);
    };
  }, [socket, ensurePeerConnection, flushCandidates, resetCall, updateCall]);

  const startCall = useCallback(async (peerId, peerName, { mediaType = 'video' } = {}) => {
    if (!socket || !peerId) return;
    if (callRef.current) {
      setCallError('Finish your current call before starting another one.');
      return;
    }
    setCallError('');
    try {
      await prepareMedia(mediaType === 'audio');
    } catch {
      return;
    }
    updateCall({ peerId, peerName, mediaType, direction: 'outgoing', status: 'calling' });
    socket.emit('call:invite', { calleeId: peerId, mediaType });
  }, [prepareMedia, socket, updateCall]);

  const acceptCall = useCallback(async () => {
    if (!socket || !incomingCall) return false;
    setCallError('');
    try {
      await prepareMedia(incomingCall.mediaType === 'audio');
    } catch {
      socket.emit('call:reject', { callId: incomingCall.callId, reason: 'media_unavailable' });
      resetCall();
      return false;
    }
    socket.emit('call:accept', { callId: incomingCall.callId });
    setIncomingCall(null);
    updateCall((previous) => previous ? { ...previous, status: 'connecting' } : previous);
    return true;
  }, [incomingCall, prepareMedia, resetCall, socket, updateCall]);

  const rejectCall = useCallback(() => {
    if (!socket || !incomingCall) return;
    socket.emit('call:reject', { callId: incomingCall.callId });
    resetCall();
  }, [incomingCall, resetCall, socket]);

  useEffect(() => {
    if (!socket || !call || call.direction !== 'outgoing' || call.status !== 'connecting' || !call.callId) return;
    if (offerForCallIdRef.current === call.callId) return;
    offerForCallIdRef.current = call.callId;
    const callId = call.callId;
    const mediaType = call.mediaType === 'audio' ? 'audio' : 'video';
    const createOffer = async () => {
      try {
        const peerConnection = await ensurePeerConnection(callId, { audioOnly: mediaType === 'audio' });
        if (callRef.current?.callId !== callId) return;
        const offer = await peerConnection.createOffer();
        if (callRef.current?.callId !== callId) return;
        await peerConnection.setLocalDescription(offer);
        if (callRef.current?.callId !== callId) return;
        console.info('[WebRTC] Sending offer.');
        socket.emit('call:offer', { callId, offer: peerConnection.localDescription.toJSON(), mediaType });
      } catch (error) {
        if (callRef.current?.callId !== callId) return;
        offerForCallIdRef.current = null;
        console.error('[WebRTC] Could not create the call offer.', error);
        setCallError(error.message || 'Could not start the call.');
        socket.emit('call:end', { callId });
        resetCall();
      }
    };
    createOffer();
  }, [call, ensurePeerConnection, resetCall, socket]);

  const endCall = useCallback(() => {
    if (socket && callRef.current) socket.emit('call:end', { callId: callRef.current.callId });
    resetCall();
  }, [resetCall, socket]);

  const toggleMicrophone = useCallback(() => {
    const audioTracks = localStreamRef.current?.getAudioTracks()
      .filter((track) => track.readyState === 'live') || [];
    if (audioTracks.length === 0) {
      console.error('[WebRTC] Cannot toggle microphone: no active local audio track.');
      setCallError('No active microphone was found. Check your browser permission and microphone connection.');
      return;
    }
    const enabled = !microphoneEnabled;
    audioTracks.forEach((track) => { track.enabled = enabled; });
    setMicrophoneEnabled(enabled);
    console.info(`[WebRTC] Microphone ${enabled ? 'unmuted' : 'muted'}.`);
  }, [microphoneEnabled]);

  const stopCamera = useCallback(async () => {
    const stream = localStreamRef.current;
    if (stream) {
      stream.getVideoTracks().forEach((track) => {
        track.stop();
        stream.removeTrack(track);
      });
      const updatedStream = new MediaStream(stream.getTracks());
      localStreamRef.current = updatedStream;
      setLocalStream(updatedStream);
    }
    const peerConnection = peerConnectionRef.current;
    const videoSender = videoSenderRef.current
      || peerConnection?.getSenders().find((sender) => sender.track?.kind === 'video');
    if (videoSender) {
      videoSenderRef.current = videoSender;
      try {
        await videoSender.replaceTrack(null);
      } catch (error) {
        console.warn('[WebRTC] Could not clear remote video track.', error);
      }
    }
    setCameraEnabled(false);
    console.info('[WebRTC] Camera stopped.');
  }, []);

  const startCamera = useCallback(async (deviceId) => {
    setCallError('');
    const targetDeviceId = typeof deviceId === 'string' ? deviceId : selectedCameraId;
    try {
      const cameraStream = await requestCameraStream({
        preferredDeviceId: targetDeviceId || undefined,
      });
      const newVideoTrack = cameraStream.getVideoTracks()[0];
      if (!newVideoTrack || newVideoTrack.readyState !== 'live') {
        cameraStream.getTracks().forEach((track) => track.stop());
        throw new Error('No camera was found on this device. Connect a webcam or check Windows 11 camera privacy settings.');
      }

      const activeDeviceId = newVideoTrack.getSettings?.().deviceId || targetDeviceId || '';
      if (activeDeviceId) setSelectedCameraId(activeDeviceId);
      refreshCameras();

      const existingAudioTracks = localStreamRef.current ? localStreamRef.current.getAudioTracks() : [];
      if (localStreamRef.current) {
        localStreamRef.current.getVideoTracks().forEach((track) => {
          track.stop();
          localStreamRef.current.removeTrack(track);
        });
      }

      const nextStream = new MediaStream([...existingAudioTracks, newVideoTrack]);
      localStreamRef.current = nextStream;
      setLocalStream(nextStream);
      setCameraEnabled(true);

      const peerConnection = peerConnectionRef.current;
      if (peerConnection) {
        const videoSender = videoSenderRef.current
          || peerConnection.getSenders().find((sender) => sender.track?.kind === 'video');
        if (videoSender) {
          videoSenderRef.current = videoSender;
          await videoSender.replaceTrack(newVideoTrack);
        } else {
          videoSenderRef.current = peerConnection.addTrack(newVideoTrack, nextStream);
        }
      }
      console.info('[WebRTC] Camera started.');
    } catch (error) {
      console.error('[WebRTC] Could not start camera.', error);
      setCallError(describeMediaError(error, { audioOnly: false }));
    }
  }, [refreshCameras, selectedCameraId]);

  const selectCamera = useCallback(async (deviceId) => {
    setSelectedCameraId(deviceId);
    if (cameraEnabled && localStreamRef.current) {
      await startCamera(deviceId);
    }
  }, [cameraEnabled, startCamera]);

  const toggleCamera = useCallback(() => {
    if (cameraEnabled) {
      stopCamera();
    } else {
      startCamera();
    }
  }, [cameraEnabled, startCamera, stopCamera]);

  useEffect(() => () => releaseMedia(), [releaseMedia]);

  return {
    call,
    incomingCall,
    localStream,
    remoteStream,
    microphoneEnabled,
    cameraEnabled,
    availableCameras,
    selectedCameraId,
    callError,
    connectionState,
    startCall,
    acceptCall,
    rejectCall,
    endCall,
    toggleMicrophone,
    toggleCamera,
    startCamera,
    stopCamera,
    selectCamera,
    clearCallError: () => setCallError(''),
  };
}
