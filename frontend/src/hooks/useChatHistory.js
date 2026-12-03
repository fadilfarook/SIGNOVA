import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';

const PAGE_SIZE = 50;

function mergeMessages(existing, incoming) {
  const messagesById = new Map();
  for (const message of [...existing, ...incoming]) {
    const id = message._id || message.id;
    if (id) messagesById.set(id, message);
  }
  return [...messagesById.values()].sort(
    (first, second) => new Date(first.createdAt || first.sentAt) - new Date(second.createdAt || second.sentAt)
  );
}

export function useChatHistory(peerId, token, socket) {
  const [messages, setMessages] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [olderLoading, setOlderLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const [recentChats, setRecentChats] = useState([]);
  const [recentChatsError, setRecentChatsError] = useState('');
  const [retryCount, setRetryCount] = useState(0);

  const refreshRecentChats = useCallback(async () => {
    if (!token) {
      setRecentChats([]);
      return;
    }

    try {
      const data = await apiRequest('/api/chats', { token });
      setRecentChats(data.chats || []);
      setRecentChatsError('');
    } catch (error) {
      setRecentChatsError(error.message || 'Could not load recent chats.');
    }
  }, [token]);

  useEffect(() => {
    refreshRecentChats();
  }, [refreshRecentChats]);

  useEffect(() => {
    if (!socket) return undefined;
    const handleMessage = () => refreshRecentChats();
    socket.on('chat:message', handleMessage);
    return () => socket.off('chat:message', handleMessage);
  }, [refreshRecentChats, socket]);

  useEffect(() => {
    let active = true;
    setMessages([]);
    setHistoryError('');
    setHasMore(false);

    if (!peerId || !token) {
      setHistoryLoading(false);
      return () => { active = false; };
    }

    setHistoryLoading(true);
    apiRequest(`/api/messages/${encodeURIComponent(peerId)}?limit=${PAGE_SIZE}`, { token })
      .then((data) => {
        if (!active) return;
        const page = data.messages || [];
        setMessages((current) => mergeMessages(current, page));
        setHasMore(page.length === PAGE_SIZE);
      })
      .catch((error) => {
        if (active) setHistoryError(error.message || 'Chat history could not be loaded.');
      })
      .finally(() => {
        if (active) setHistoryLoading(false);
      });

    return () => { active = false; };
  }, [peerId, retryCount, token]);

  useEffect(() => {
    if (!socket || !peerId) return undefined;
    const handleMessage = (message) => {
      if (message.senderId !== peerId && message.recipientId !== peerId) return;
      setMessages((current) => mergeMessages(current, [message]));
    };
    socket.on('chat:message', handleMessage);
    return () => socket.off('chat:message', handleMessage);
  }, [peerId, socket]);

  const loadOlder = useCallback(async () => {
    if (!peerId || !token || !hasMore || olderLoading || messages.length === 0) return;
    setOlderLoading(true);
    setHistoryError('');
    const before = messages[0].createdAt || messages[0].sentAt;
    try {
      const data = await apiRequest(
        `/api/messages/${encodeURIComponent(peerId)}?limit=${PAGE_SIZE}&before=${encodeURIComponent(before)}`,
        { token }
      );
      const older = data.messages || [];
      setMessages((current) => mergeMessages(older, current));
      setHasMore(older.length === PAGE_SIZE);
    } catch (error) {
      setHistoryError(error.message || 'Older messages could not be loaded.');
    } finally {
      setOlderLoading(false);
    }
  }, [hasMore, messages, olderLoading, peerId, token]);

  const retryHistory = useCallback(() => {
    setRetryCount((count) => count + 1);
    refreshRecentChats();
  }, [refreshRecentChats]);

  return {
    messages,
    historyLoading,
    olderLoading,
    historyError,
    hasMore,
    recentChats,
    recentChatsError,
    loadOlder,
    retryHistory,
    refreshRecentChats,
  };
}