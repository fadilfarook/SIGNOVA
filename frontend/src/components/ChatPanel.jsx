import React, { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../lib/api';
import { useChatHistory } from '../hooks/useChatHistory';
import { PhoneIcon, VideoCameraIcon } from './CallIcons';

export default function ChatPanel({ socket, user, token, peerId, selectedPeerName = '', onPeerChange, onlineUsers, onStartCall, connected }) {
  const [draft, setDraft] = useState('');
  const [searchText, setSearchText] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searchError, setSearchError] = useState('');
  const [searching, setSearching] = useState(false);
  const bottomRef = useRef(null);
  const {
    messages,
    historyLoading,
    olderLoading,
    historyError,
    hasMore,
    recentChats,
    recentChatsError,
    loadOlder,
    retryHistory,
  } = useChatHistory(peerId, token, socket);
  const activePeerId = peerId || '';
  const peerName = selectedPeerName;
  const isOnline = Boolean(activePeerId) && onlineUsers.includes(activePeerId);

  useEffect(() => {
    const query = searchText.trim();
    if (!query || !token) {
      setSearchResults([]);
      setSearchError('');
      setSearching(false);
      return undefined;
    }

    const controller = new AbortController();
    setSearching(true);
    setSearchError('');
    const timeout = setTimeout(() => {
      apiRequest(`/api/users/search?q=${encodeURIComponent(query)}`, { token, signal: controller.signal })
        .then((data) => setSearchResults(data.users || []))
        .catch((error) => {
          if (!controller.signal.aborted) setSearchError(error.message || 'Could not search users.');
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 250);

    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [searchText, token]);

  useEffect(() => {
    if (socket && peerId) socket.emit('chat:join', { peerId });
  }, [socket, peerId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const selectPeer = (contact) => {
    onPeerChange(contact.id, contact.name);
  };

  const sendMessage = (event) => {
    event.preventDefault();
    const text = draft.trim();
    const recipientId = activePeerId;
    if (!text || !recipientId || !connected) return;
    socket.emit('chat:join', { peerId: recipientId });
    socket.emit('chat:message', { recipientId, text });
    setDraft('');
  };

  return (
    <aside className="chat-card">
      <div className="panel-heading chat-heading">
        <div className="chat-contact-heading">
          <div><p className="eyebrow">MESSAGES</p><h3>{peerName || 'Private chat'}</h3></div>
          {activePeerId && <span className={`status-label ${isOnline ? 'online' : ''}`}><span className="live-dot" />{isOnline ? 'Online' : 'Offline'}</span>}
        </div>
        {activePeerId && (
          <div className="call-actions">
            <button
              type="button"
              className="call-icon-button"
              disabled={!connected || !isOnline}
              onClick={() => onStartCall(activePeerId, peerName || activePeerId, { mediaType: 'audio' })}
              aria-label="Start voice call"
              title={!connected ? 'Connecting to server. Voice call is unavailable until connected.' : isOnline ? 'Start voice call' : 'User is offline. Voice call is only available when the user is online.'}
            >
              <PhoneIcon size={15} />
            </button>
            <button
              type="button"
              className="call-icon-button"
              disabled={!connected || !isOnline}
              onClick={() => onStartCall(activePeerId, peerName || activePeerId, { mediaType: 'video' })}
              aria-label="Start video call"
              title={!connected ? 'Connecting to server. Video call is unavailable until connected.' : isOnline ? 'Start video call' : 'User is offline. Video call is only available when the user is online.'}
            >
              <VideoCameraIcon size={15} />
            </button>
          </div>
        )}
      </div>
      <label className="peer-label" htmlFor="user-search">Find a user</label>
      <div className="peer-controls">
        <input
          id="user-search"
          value={searchText}
          onChange={(event) => setSearchText(event.target.value)}
          placeholder="Search by username or name"
          maxLength={64}
        />
      </div>
      {searching && <p className="search-status">Searching…</p>}
      {searchError && <p className="form-error" role="alert">{searchError}</p>}
      {searchResults.length > 0 && (
        <div className="search-results" role="listbox" aria-label="Search results">
          {searchResults.map((result) => (
            <button
              type="button"
              className="search-result"
              key={result.id}
              onClick={() => {
                selectPeer(result);
                setSearchText('');
                setSearchResults([]);
              }}
            >
              <span className="user-avatar">{result.name.slice(0, 1).toUpperCase()}</span>
              <span><strong>{result.name}</strong><small>@{result.username}</small></span>
            </button>
          ))}
        </div>
      )}
      {!searching && searchText.trim() && !searchError && searchResults.length === 0 && <p className="search-status">No users found.</p>}
      <div className="recent-chats">
        <p className="peer-label">Recent chats</p>
        {recentChatsError
          ? <p className="form-error" role="alert">{recentChatsError} <button type="button" className="inline-retry" onClick={retryHistory}>Retry</button></p>
          : recentChats.map((chat) => (
            <button type="button" className={`recent-chat ${chat.contact.id === peerId ? 'active' : ''}`} key={chat.contact.id} onClick={() => selectPeer(chat.contact)}>
              <span className="user-avatar">{chat.contact.name.slice(0, 1).toUpperCase()}</span>
              <span className="recent-chat-copy"><strong>{chat.contact.name}</strong><small>@{chat.contact.username}</small><small>{chat.lastMessage.text}</small></span>
              <time>{new Date(chat.lastMessageAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
            </button>
          ))}
      </div>
      <div className="chat-messages" aria-live="polite">
        {!peerId
          ? <div className="chat-empty">Search for a username or name to start a private conversation.</div>
          : historyLoading && messages.length === 0
            ? <div className="chat-empty">Loading messages…</div>
            : historyError
              ? <div className="chat-empty">{historyError}<button type="button" className="inline-retry" onClick={retryHistory}>Retry</button></div>
              : messages.length === 0
                ? <div className="chat-empty">Say hello to {peerName || peerId}.</div>
                : (
                  <>
                    {hasMore && <button type="button" className="load-older" onClick={loadOlder} disabled={olderLoading}>{olderLoading ? 'Loading…' : 'Load older messages'}</button>}
                    {messages.map((message) => (
                      message.type === 'call'
                        ? (
                          <div key={message._id || message.id} className="call-history-message">
                            {/video/i.test(message.text) ? <VideoCameraIcon size={12} /> : <PhoneIcon size={12} />}
                            <span>{message.text}</span>
                            <time>{new Date(message.createdAt || message.sentAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
                          </div>
                        )
                        : <div key={message._id || message.id} className={`message ${message.senderId === user.id ? 'sent' : 'received'}`}>
                          <span>{message.text}</span>
                          <time>{new Date(message.sentAt || message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
                        </div>
                    ))}
                    {historyError && <p className="form-error" role="alert">{historyError}<button type="button" className="inline-retry" onClick={retryHistory}>Retry</button></p>}
                  </>
                )}
        <div ref={bottomRef} />
      </div>
      <form className="message-form" onSubmit={sendMessage}>
        <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Write a message…" aria-label="Message" maxLength={4000} disabled={!activePeerId || !connected} />
        <button type="submit" disabled={!draft.trim() || !activePeerId || !connected} aria-label="Send message">↑</button>
      </form>
    </aside>
  );
}
