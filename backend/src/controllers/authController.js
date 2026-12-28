const bcrypt = require('bcryptjs');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const {
  createPasswordResetUrl,
  formatMailerError,
  sendPasswordResetEmail,
  verifyPasswordResetMailer,
} = require('../services/passwordResetMailer');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,20}$/;
const USERNAME_ERROR = 'Username must be 3–20 letters, numbers, or underscores.';
const PASSWORD_RESET_RESPONSE = {
  message: 'If an account exists for that email, a password reset link will be sent.',
};
const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;

function passwordError(password) {
  if (Buffer.byteLength(password, 'utf8') > 72) return 'Password must be no more than 72 bytes.';
  if (password.length < 8) return 'Password must be at least 8 characters.';
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password) || !/[^a-zA-Z0-9]/.test(password)) {
    return 'Password must include a lowercase letter, uppercase letter, number, and symbol.';
  }
  return null;
}

function publicUser(user) {
  return {
    id: String(user._id),
    email: user.email,
    name: user.name,
    username: user.username,
  };
}

function signUser(user) {
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is not configured.');
  return jwt.sign(
    { name: user.name, username: user.username },
    process.env.JWT_SECRET,
    { subject: String(user._id), expiresIn: '7d' }
  );
}

function duplicateField(error) {
  if (error.code !== 11000) return null;
  return (error.keyPattern && Object.keys(error.keyPattern)[0])
    || (error.keyValue && Object.keys(error.keyValue)[0])
    || null;
}

async function register(req, res, next) {
  const body = req.body || {};
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const rawUsername = typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!EMAIL_PATTERN.test(email)) {
    return res.status(400).json({ message: 'Enter a valid email address.' });
  }
  if (name.length < 2 || name.length > 60) {
    return res.status(400).json({ message: 'Full name must be 2–60 characters.' });
  }
  if (!USERNAME_PATTERN.test(rawUsername)) {
    return res.status(400).json({ message: USERNAME_ERROR });
  }
  const username = rawUsername.toLowerCase();
  if (password.length < 8) {
    return res.status(400).json({ message: 'Password must be at least 8 characters.' });
  }
  if (!process.env.JWT_SECRET) {
    return res.status(500).json({ message: 'JWT_SECRET is not configured.' });
  }

  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const user = await User.create({ email, name, username, passwordHash });
    return res.status(201).json({ token: signUser(user), user: publicUser(user) });
  } catch (error) {
    const field = duplicateField(error);
    if (field === 'email') return res.status(409).json({ message: 'Email already registered' });
    if (field === 'username') return res.status(409).json({ message: 'Username already taken' });
    return next(error);
  }
}

async function login(req, res, next) {
  const body = req.body || {};
  const identifier = typeof body.identifier === 'string' ? body.identifier.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!identifier || !password) {
    return res.status(401).json({ message: 'Invalid credentials' });
  }
  if (!process.env.JWT_SECRET) {
    return res.status(500).json({ message: 'JWT_SECRET is not configured.' });
  }

  try {
    const user = await User.findOne({
      $or: [{ email: identifier }, { username: identifier }],
    }).select('+passwordHash');
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    return res.json({ token: signUser(user), user: publicUser(user) });
  } catch (error) {
    return next(error);
  }
}

async function getCurrentUser(req, res, next) {
  try {
    const user = await User.findById(req.user.id).select('_id email name username');
    if (!user) return res.status(401).json({ message: 'Account no longer exists.' });
    return res.json({ user: publicUser(user) });
  } catch (error) {
    return next(error);
  }
}

async function forgotPassword(req, res, next) {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
    return res.status(400).json({ message: 'Enter a valid email address.' });
  }

  try {
    createPasswordResetUrl();
    await verifyPasswordResetMailer();
  } catch (error) {
    console.error('Password reset setup failed:', formatMailerError(error));
    return res.status(503).json({ message: 'Password reset is temporarily unavailable.' });
  }

  try {
    const user = await User.findOne({ email }).select('_id email');
    if (!user) return res.status(202).json(PASSWORD_RESET_RESPONSE);

    const resetToken = crypto.randomBytes(32).toString('hex');
    const resetTokenHash = crypto.createHash('sha256').update(resetToken).digest('hex');
    const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);
    await User.updateOne(
      { _id: user._id },
      { $set: { resetPasswordTokenHash: resetTokenHash, resetPasswordExpiresAt: expiresAt } }
    );

    try {
      const delivery = await sendPasswordResetEmail({ to: user.email, token: resetToken });
      console.info('Password reset email accepted by SMTP relay.', {
        messageId: delivery.messageId,
      });
    } catch (error) {
      console.error('Password reset email delivery failed:', formatMailerError(error));
      try {
        await User.updateOne(
          { _id: user._id, resetPasswordTokenHash: resetTokenHash },
          { $unset: { resetPasswordTokenHash: 1, resetPasswordExpiresAt: 1 } }
        );
      } catch (cleanupError) {
        console.error('Could not clear undelivered password reset token:', cleanupError.name || 'unknown error');
      }
    }

    return res.status(202).json(PASSWORD_RESET_RESPONSE);
  } catch (error) {
    return next(error);
  }
}

async function resetPassword(req, res, next) {
  const body = req.body || {};
  const token = typeof body.token === 'string' ? body.token : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!/^[a-f0-9]{64}$/.test(token)) {
    return res.status(400).json({ message: 'This password reset link is invalid or has expired.' });
  }
  const errorMessage = passwordError(password);
  if (errorMessage) return res.status(400).json({ message: errorMessage });

  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const resetPasswordTokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const user = await User.findOneAndUpdate(
      {
        resetPasswordTokenHash,
        resetPasswordExpiresAt: { $gt: new Date() },
      },
      {
        $set: { passwordHash },
        $unset: { resetPasswordTokenHash: 1, resetPasswordExpiresAt: 1 },
      },
      { new: true, runValidators: true }
    );
    if (!user) {
      return res.status(400).json({ message: 'This password reset link is invalid or has expired.' });
    }
    return res.json({ message: 'Your password has been reset. You can now log in.' });
  } catch (error) {
    return next(error);
  }
}

module.exports = { register, login, getCurrentUser, forgotPassword, resetPassword };