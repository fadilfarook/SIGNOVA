const http = require('http');
const jwt = require('jsonwebtoken');
const { io } = require('../frontend/node_modules/socket.io-client');
const { createSocketServer } = require('./src/socketServer');

const secret = 'test-secret-test-secret-test-secret';
const port = 4011;
const server = http.createServer();
const socketServer = createSocketServer(server, {
  jwtSecret: secret,
  clientOrigins: ['http://localhost:5173'],
});

function token(id, name) {
  return jwt.sign({ name }, secret, { subject: id, expiresIn: '1h' });
}

function connect(id, name) {
  return io(`http://localhost:${port}`, {
    auth: { token: token(id, name) },
    transports: ['websocket'],
  });
}

function once(socket, event) {
  return new Promise((resolve) => socket.once(event, resolve));
}

async function waitFor(socket, event, timeoutMs = 2000) {
  return Promise.race([
    once(socket, event),
    new Promise((_, reject) => setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), timeoutMs)),
  ]);
}

const failures = [];
function check(condition, message) {
  if (!condition) failures.push(message);
}

async function main() {
  await new Promise((resolve) => server.listen(port, resolve));
  const alex = connect('alex', 'Alex');
  const sam = connect('sam', 'Sam');
  const samLaptop = connect('sam', 'Sam');
  await Promise.all([once(alex, 'connect'), once(sam, 'connect'), once(samLaptop, 'connect')]);

  alex.emit('chat:join', { peerId: 'sam' });
  await waitFor(alex, 'chat:joined');
  const messageWait = waitFor(sam, 'chat:message');
  alex.emit('chat:message', { recipientId: 'sam', text: 'hello' });
  const message = await messageWait;
  check(message.text === 'hello' && message.senderId === 'alex', 'chat message was not delivered');

  alex.emit('call:invite', { calleeId: 'nobody' });
  const offline = await waitFor(alex, 'call:unavailable');
  check(offline.reason === 'offline', 'offline callee was not reported');

  const incomingSam = waitFor(sam, 'call:incoming');
  const incomingLaptop = waitFor(samLaptop, 'call:incoming');
  const ringing = waitFor(alex, 'call:ringing');
  alex.emit('call:invite', { calleeId: 'sam' });
  const incoming = await incomingSam;
  const laptopIncoming = await incomingLaptop;
  const ringingPayload = await ringing;
  check(incoming.callId === laptopIncoming.callId, 'both callee devices did not ring with the same call');
  check(ringingPayload.callId === incoming.callId, 'caller did not receive the ringing call id');

  const elsewhere = waitFor(samLaptop, 'call:ended');
  const accepted = waitFor(alex, 'call:accepted');
  sam.emit('call:accept', { callId: incoming.callId });
  const endedElsewhere = await elsewhere;
  await accepted;
  check(endedElsewhere.reason === 'answered_elsewhere', 'second device was not dismissed');

  const offerWait = waitFor(sam, 'call:offer');
  const laptopOffer = Promise.race([
    waitFor(samLaptop, 'call:offer', 400).then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 400)),
  ]);
  alex.emit('call:offer', {
    callId: incoming.callId,
    offer: { type: 'offer', sdp: 'v=0' },
  });
  const offer = await offerWait;
  const laptopSawOffer = await laptopOffer;
  check(offer.offer.type === 'offer', 'callee did not receive the offer');
  check(laptopSawOffer === false, 'dismissed device still received the offer');

  const answerWait = waitFor(alex, 'call:answer');
  sam.emit('call:answer', {
    callId: incoming.callId,
    answer: { type: 'answer', sdp: 'v=0' },
  });
  const answer = await answerWait;
  check(answer.answer.type === 'answer', 'caller did not receive the answer');

  const iceWait = waitFor(sam, 'call:ice-candidate');
  alex.emit('call:ice-candidate', {
    callId: incoming.callId,
    candidate: { candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 },
  });
  const ice = await iceWait;
  check(ice.candidate.candidate === 'candidate:1', 'ICE candidate was not relayed');

  const ended = waitFor(sam, 'call:ended');
  alex.emit('call:end', { callId: incoming.callId });
  const endedPayload = await ended;
  check(endedPayload.reason === 'ended', 'callee was not told the call ended');

  alex.emit('call:end', { callId: incoming.callId });
  const strayError = await Promise.race([
    waitFor(alex, 'app:error', 400).then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 400)),
  ]);
  check(strayError === false, 'ending an already finished call raised an error');

  alex.disconnect();
  sam.disconnect();
  samLaptop.disconnect();
  socketServer.close();
  server.close();

  if (failures.length) {
    console.error(failures.join('\n'));
    process.exitCode = 1;
  } else {
    console.log('signaling checks passed');
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  alexSafeDisconnect();
  socketServer.close();
  server.close();
});

function alexSafeDisconnect() {
  // sockets may not exist if startup failed
}
