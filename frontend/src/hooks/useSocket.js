import { useEffect, useMemo, useState } from 'react';
import { createSocket } from '../lib/socket';

export function useSocket(token) {
  const socket = useMemo(() => (token ? createSocket(token) : null), [token]);
  const [connected, setConnected] = useState(false);
  const [connectionError, setConnectionError] = useState('');
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [appError, setAppError] = useState('');

  useEffect(() => {
    if (!socket) {
      setConnected(false);
      setOnlineUsers([]);
      return undefined;
    }

    const handleConnect = () => {
      setConnected(true);
      setConnectionError('');
      socket.emit('presence:get', null, (users) => {
        if (Array.isArray(users)) setOnlineUsers(users);
      });
    };
    const handleDisconnect = () => setConnected(false);
    const handleConnectError = (error) => {
      setConnected(false);
      setConnectionError(error.message || 'Unable to connect. Check the server and your login.');
    };
    const handlePresenceSnapshot = (users) => setOnlineUsers(users);
    const handlePresence = ({ userId, isOnline }) => {
      setOnlineUsers((current) => (
        isOnline
          ? Array.from(new Set([...current, userId]))
          : current.filter((id) => id !== userId)
      ));
    };
    const handleAppError = ({ message }) => setAppError(message || 'Something went wrong.');

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    socket.on('presence:snapshot', handlePresenceSnapshot);
    socket.on('presence:update', handlePresence);
    socket.on('app:error', handleAppError);
    socket.connect();

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      socket.off('presence:snapshot', handlePresenceSnapshot);
      socket.off('presence:update', handlePresence);
      socket.off('app:error', handleAppError);
      socket.disconnect();
    };
  }, [socket]);

  return { socket, connected, connectionError, onlineUsers, appError, clearAppError: () => setAppError('') };
}
