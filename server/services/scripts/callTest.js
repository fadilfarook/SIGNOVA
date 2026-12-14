const { io } = require('socket.io-client');
const [tokenA, tokenB, calleeId] = process.argv.slice(2);
const URL = 'http://localhost:5000';

const b = io(URL, { auth: { token: tokenB } });
b.on('call:incoming', ({ callId, callerName }) => {
    console.log('B: incoming call from', callerName);
    b.emit('call:accept', { callId });
});
b.on('call:offer', (m) => {
    console.log('B: got offer', m.offer);
    b.emit('call:end', { callId: m.callId });
});
b.on('call:ended', (m) => console.log('B: ended', m.reason));
b.on('new_message', (m) => console.log('B: chat message:', m.text));

b.on('connect', () => {
    const a = io(URL, { auth: { token: tokenA } });
    a.on('app:error', (e) => console.log('A error:', e.message));
    a.on('call:accepted', ({ callId }) => {
        console.log('A: accepted');
        a.emit('call:offer', { callId, offer: { sdp: 'fake' } });
    });
    a.on('call:ended', (m) => {
        console.log('A: ended', m.reason);
        setTimeout(() => process.exit(0), 800);
    });
    a.on('connect', () => a.emit('call:invite', { calleeId, mediaType: 'video' }));
});