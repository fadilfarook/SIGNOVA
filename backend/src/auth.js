const jwt = require('jsonwebtoken');

function verifyToken(token, secret) {
  const payload = jwt.verify(token, secret);
  if (!payload || typeof payload !== 'object' || typeof payload.sub !== 'string') {
    throw new Error('Invalid authentication token');
  }

  return {
    id: payload.sub,
    name: typeof payload.name === 'string' ? payload.name : payload.sub,
  };
}

module.exports = { verifyToken };
