import React, { useEffect, useMemo, useState } from 'react';
import { useSocket } from './hooks/useSocket';
import { useCall } from './hooks/useCall';
import { useSignTranslation } from './hooks/useSignTranslation';
import ChatPanel from './components/ChatPanel';
import AuthScreen from './components/AuthScreen';
import CallPage from './components/CallPage';
import IncomingCall from './components/IncomingCall';
import TranslationPanel from './components/TranslationPanel';
import ForgotPassword from './components/ForgotPassword';
import ResetPassword from './components/ResetPassword';
import { apiRequest } from './lib/api';
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';

const TOKEN_KEY = 'signova.communication.token';
const USER_KEY = 'signova.communication.user';

function loadToken() {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return '';
  }
}

export default function App() {
  const [token, setToken] = useState(loadToken);
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(() => Boolean(loadToken()));
  const [authError, setAuthError] = useState('');
  const [peerId, setPeerId] = useState('');
  const [peerName, setPeerName] = useState('');
  const [captionsEnabled, setCaptionsEnabled] = useState(true);
  const location = useLocation();
  const navigate = useNavigate();
  const { socket, connected, connectionError, onlineUsers, appError, clearAppError } = useSocket(session?.token);
  const callControls = useCall(socket);
  const signTranslation = useSignTranslation({
    socket,
    call: callControls.call,
    localStream: callControls.localStream,
    cameraEnabled: callControls.cameraEnabled,
    connectionState: callControls.connectionState,
    participantId: session?.user?.id,
  });
  const ownStatus = useMemo(() => session && onlineUsers.includes(session.user.id), [onlineUsers, session]);
  const currentCall = callControls.call;

  useEffect(() => {
    if (!token) {
      setAuthLoading(false);
      setSession(null);
      return undefined;
    }

    let active = true;
    setAuthLoading(true);
    apiRequest('/api/auth/me', { token })
      .then(({ user }) => {
        if (active) {
          setSession({ token, user });
          setAuthError('');
        }
      })
      .catch((error) => {
        if (!active) return;
        if (error.status === 401) {
          try {
            localStorage.removeItem(TOKEN_KEY);
            localStorage.removeItem(USER_KEY);
          } catch {
            setAuthError('Could not clear the expired local session.');
          }
          setToken('');
          setSession(null);
        } else {
          setAuthError(error.message || 'Could not restore your session.');
        }
      })
      .finally(() => {
        if (active) setAuthLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token]);

  useEffect(() => {
    if (currentCall?.direction === 'outgoing' && currentCall.callId) {
      navigate(`/call/${currentCall.callId}`);
    }
  }, [currentCall?.callId, currentCall?.direction, navigate]);

  useEffect(() => {
    if (
      location.pathname.startsWith('/call/')
      && (!currentCall || location.pathname !== `/call/${currentCall.callId}`)
    ) {
      navigate('/', { replace: true });
    }
  }, [currentCall?.callId, location.pathname, navigate]);

  const authenticate = (data) => {
    if (!data || typeof data.token !== 'string' || !data.user) {
      setAuthError('The server returned an invalid account response.');
      return;
    }
    try {
      localStorage.setItem(TOKEN_KEY, data.token);
      localStorage.setItem(USER_KEY, JSON.stringify(data.user));
    } catch {
      setAuthError('Could not save your session in this browser.');
      return;
    }
    setAuthError('');
    setToken(data.token);
    setSession({ token: data.token, user: data.user });
  };

  const logout = () => {
    if (callControls.call) callControls.endCall();
    try {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    } catch {
      setAuthError('Could not clear the local session.');
    }
    setToken('');
    setSession(null);
    setPeerId('');
    setPeerName('');
    navigate('/', { replace: true });
  };

  const acceptIncomingCall = async () => {
    const incomingCall = callControls.incomingCall;
    const accepted = await callControls.acceptCall();
    if (accepted && incomingCall?.callId) {
      setPeerId(incomingCall.callerId);
      setPeerName(incomingCall.callerName);
      navigate(`/call/${incomingCall.callId}`);
    }
  };

  if (authLoading) {
    return <main className="login-page"><p className="login-copy">Restoring your SIGNOVA session…</p></main>;
  }

  if (!session) {
    return (
      <Routes>
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="*" element={<AuthScreen onAuthenticated={authenticate} initialError={authError} />} />
      </Routes>
    );
  }

  return (
    <>
      <Routes>
        <Route
          path="/"
          element={(
            <main className="app-shell">
              <header className="topbar">
                <Link className="brand" to="/" aria-label="SIGNOVA home"><span className="brand-mark small">S<span>.</span></span><span>SIGNOVA</span></Link>
                <div className="topbar-right">
                  <span className={`connection-status ${connected ? 'connected' : ''}`}><span className="live-dot" />{connected ? 'Connected' : 'Connecting…'}</span>
                  <div className="user-chip"><span className="user-avatar">{session.user.name.slice(0, 1).toUpperCase()}</span><span>{session.user.name}</span></div>
                  <button className="text-button" onClick={logout}>Log out</button>
                </div>
              </header>
              <div className="workspace">
                <section className="main-column">
                  <div className="welcome-row">
                    <div><p className="eyebrow">YOUR COMMUNICATION SPACE</p><h1>Good to see you, {session.user.name.split(' ')[0]}.</h1></div>
                    <div className="your-id">USERNAME <strong>@{session.user.username}</strong></div>
                  </div>
                  {(callControls.callError || connectionError || appError) && (
                    <div className="alert" role="alert">
                      <span>{callControls.callError || connectionError || appError}</span>
                      <button onClick={() => { clearAppError(); callControls.clearCallError(); }} aria-label="Dismiss message">×</button>
                    </div>
                  )}
                  <section className="empty-call">
              <div className="empty-call-graphic"><div className="graphic-orbit orbit-one" /><div className="graphic-orbit orbit-two" /><div className="graphic-center">✳</div></div>
              <p className="eyebrow">A MORE HUMAN WAY TO CONNECT</p>
              <h2>Your next conversation<br />starts with a connection.</h2>
              <p>Search for a username to message or start a video call.</p>
              <div className="feature-tags"><span>Private messaging</span><span>HD video</span><span>Sign translation ready</span></div>
                  </section>
                  <div className="lower-grid">
                    <ChatPanel
                      socket={socket}
                      user={session.user}
                      token={session.token}
                      peerId={peerId}
                      selectedPeerName={peerName}
                      onPeerChange={(id, name) => { setPeerId(id); setPeerName(name); }}
                      onlineUsers={onlineUsers}
                      onStartCall={callControls.startCall}
                      connected={connected}
                    />
                    <TranslationPanel
                      enabled={signTranslation.signLanguageEnabled}
                      onToggle={signTranslation.toggleSignLanguage}
                      recognizedGesture={signTranslation.localTranslation?.gesture || signTranslation.remoteSubtitle?.gesture || ''}
                      translatedText={signTranslation.localTranslation?.text || signTranslation.remoteSubtitle?.text || ''}
                      confidence={signTranslation.localTranslation?.confidence ?? signTranslation.remoteSubtitle?.confidence ?? null}
                      history={signTranslation.history}
                      modelAvailable={signTranslation.modelAvailable}
                      signError={signTranslation.signError}
                    />
                  </div>
                </section>
                <aside className="side-column">
                  <section className="profile-card">
                    <div className="panel-heading"><div><p className="eyebrow">YOUR PRESENCE</p><h3>Available to connect</h3></div><span className={`presence-indicator ${ownStatus ? 'is-online' : ''}`} /></div>
                    <p className="profile-copy">Your status is visible to other SIGNOVA users while you’re connected.</p>
                    <div className="profile-detail"><span>Connection</span><strong>{connected ? 'Secure' : 'Reconnecting'}</strong></div>
                    <div className="profile-detail"><span>Availability</span><strong>{ownStatus ? 'Online' : 'Offline'}</strong></div>
                  </section>
                  <div className="privacy-note"><span>◇</span><p><strong>Private by design</strong><br />Messages and call signaling are delivered only to the intended user.</p></div>
                </aside>
              </div>
            </main>
          )}
        />
        <Route
          path="/call/:callId"
          element={(
            <CallPage
              call={callControls.call}
              localStream={callControls.localStream}
              remoteStream={callControls.remoteStream}
              microphoneEnabled={callControls.microphoneEnabled}
              cameraEnabled={callControls.cameraEnabled}
              mediaAvailable={Boolean(callControls.localStream)}
              connectionState={callControls.connectionState}
              availableCameras={callControls.availableCameras}
              selectedCameraId={callControls.selectedCameraId}
              callError={callControls.callError}
              onClearCallError={callControls.clearCallError}
              signLanguageEnabled={signTranslation.signLanguageEnabled}
              onToggleSignLanguage={signTranslation.toggleSignLanguage}
              captionsEnabled={captionsEnabled}
              onToggleCaptions={() => setCaptionsEnabled((enabled) => !enabled)}
              peerSigning={signTranslation.peerSigning}
              remoteSubtitle={signTranslation.remoteSubtitle}
              localTranslation={signTranslation.localTranslation}
              signStatus={signTranslation.recognizerStatus}
              modelAvailable={signTranslation.modelAvailable}
              signError={signTranslation.signError}
              onClearSignError={signTranslation.clearSignError}
              onToggleMicrophone={callControls.toggleMicrophone}
              onStartCamera={callControls.startCamera}
              onStopCamera={callControls.stopCamera}
              onSelectCamera={callControls.selectCamera}
              onEndCall={callControls.endCall}
            />
          )}
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      {callControls.incomingCall && (
        <IncomingCall
          callerName={callControls.incomingCall.callerName}
          mediaType={callControls.incomingCall.mediaType}
          onAccept={acceptIncomingCall}
          onReject={callControls.rejectCall}
        />
      )}
      <div className="visually-hidden" aria-live="polite">
        {signTranslation.signLanguageEnabled ? 'Sign language translation enabled' : 'Sign language translation disabled'}
      </div>
    </>
  );
}
