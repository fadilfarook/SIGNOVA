const nodemailer = require('nodemailer');

let transporter = null;
let verificationPromise = null;
let cachedConfigKey = '';

const PLACEHOLDER_VALUES = new Set([
  'smtp.example.com',
  'your-smtp-username',
  'your-smtp-password',
]);

function configurationError(message) {
  const error = new Error(message);
  error.code = 'PASSWORD_RESET_CONFIGURATION';
  return error;
}

function readMailerEnv() {
  const host = typeof process.env.SMTP_HOST === 'string' ? process.env.SMTP_HOST.trim() : '';
  const portRaw = typeof process.env.SMTP_PORT === 'string' ? process.env.SMTP_PORT.trim() : '';
  const port = Number(portRaw);
  const secureRaw = typeof process.env.SMTP_SECURE === 'string'
    ? process.env.SMTP_SECURE.trim().toLowerCase()
    : '';
  const user = typeof process.env.SMTP_USER === 'string' ? process.env.SMTP_USER.trim() : '';
  const pass = typeof process.env.SMTP_PASS === 'string' ? process.env.SMTP_PASS : '';
  const from = typeof process.env.SMTP_FROM === 'string' ? process.env.SMTP_FROM.trim() : '';

  const missingOrInvalid = [];
  if (!host || PLACEHOLDER_VALUES.has(host.toLowerCase())) missingOrInvalid.push('SMTP_HOST');
  if (!Number.isInteger(port) || port < 1 || port > 65535) missingOrInvalid.push('SMTP_PORT');
  if (secureRaw !== 'true' && secureRaw !== 'false') missingOrInvalid.push('SMTP_SECURE');
  if (!user || PLACEHOLDER_VALUES.has(user.toLowerCase())) missingOrInvalid.push('SMTP_USER');
  if (!pass || PLACEHOLDER_VALUES.has(pass.trim().toLowerCase())) missingOrInvalid.push('SMTP_PASS');
  if (!from || !from.includes('@') || from.toLowerCase().includes('@example.com')) {
    missingOrInvalid.push('SMTP_FROM');
  }

  return {
    host,
    port,
    secure: secureRaw === 'true',
    user,
    pass,
    from,
    missingOrInvalid,
    configKey: `${host}|${port}|${secureRaw}|${user}|${pass ? 'set' : ''}|${from}`,
  };
}

function isFrontendUrlValid() {
  try {
    createPasswordResetUrl();
    return true;
  } catch {
    return false;
  }
}

function getMailerConfigStatus() {
  const env = readMailerEnv();
  const frontendUrlValid = isFrontendUrlValid();
  const issues = [...env.missingOrInvalid];
  if (!frontendUrlValid) issues.unshift('FRONTEND_URL');

  return {
    configured: issues.length === 0,
    missingOrInvalid: issues,
    frontendUrlValid,
    host: env.host || null,
    port: Number.isInteger(env.port) ? env.port : null,
    secure: env.secure,
  };
}

function logPasswordResetMailerStatus() {
  const status = getMailerConfigStatus();
  if (status.configured) {
    console.info(
      `Password reset email service configured (host=${status.host}, port=${status.port}, secure=${status.secure}).`
    );
  } else {
    console.warn(
      `Password reset email delivery is not configured; missing or invalid env vars: ${status.missingOrInvalid.join(', ')}.`
    );
  }
  return status;
}

function formatMailerError(error) {
  if (!error) return 'Unknown email error';
  if (error.code === 'PASSWORD_RESET_CONFIGURATION') return error.message;

  const code = error.code || error.name || 'SMTP_ERROR';
  const responseCode = error.responseCode ? ` (SMTP ${error.responseCode})` : '';

  switch (error.code) {
    case 'EAUTH':
      return `SMTP authentication failed (${code}${responseCode}). Check SMTP_USER and SMTP_PASS (use an App Password for Gmail/Outlook).`;
    case 'ECONNREFUSED':
      return `Could not connect to SMTP server (${code}). Check SMTP_HOST and SMTP_PORT.`;
    case 'ENOTFOUND':
      return `SMTP host could not be resolved (${code}). Check SMTP_HOST.`;
    case 'ETIMEDOUT':
    case 'ESOCKET':
      return `SMTP connection or TLS handshake failed (${code}). Check SMTP_PORT and SMTP_SECURE.`;
    case 'EENVELOPE':
    case 'EMESSAGE_REJECTED':
      return `SMTP server rejected the sender or recipient (${code}${responseCode}). Check SMTP_FROM.`;
    default:
      return `${code}${responseCode}`;
  }
}

function resetMailerCache() {
  transporter = null;
  verificationPromise = null;
  cachedConfigKey = '';
}

function getPasswordResetMailer() {
  const env = readMailerEnv();
  if (env.missingOrInvalid.length > 0) {
    throw configurationError(
      `Missing or invalid environment variables: ${env.missingOrInvalid.join(', ')}`
    );
  }

  if (!transporter || cachedConfigKey !== env.configKey) {
    transporter = nodemailer.createTransport({
      host: env.host,
      port: env.port,
      secure: env.secure,
      auth: { user: env.user, pass: env.pass },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
    });
    cachedConfigKey = env.configKey;
    verificationPromise = null;
  }

  return transporter;
}

function verifyPasswordResetMailer() {
  const mailer = getPasswordResetMailer();
  if (!verificationPromise) {
    verificationPromise = mailer.verify().catch((error) => {
      verificationPromise = null;
      throw error;
    });
  }
  return verificationPromise;
}

function createPasswordResetUrl(token) {
  const rawFrontendUrl = typeof process.env.FRONTEND_URL === 'string'
    ? process.env.FRONTEND_URL.trim()
    : '';
  let url;
  try {
    url = new URL(rawFrontendUrl);
  } catch {
    throw configurationError('FRONTEND_URL must be a valid absolute URL.');
  }

  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) {
    throw configurationError('FRONTEND_URL must use HTTP or HTTPS and must not contain credentials.');
  }

  url.pathname = '/reset-password';
  url.search = '';
  url.hash = '';
  if (token) url.searchParams.set('token', token);
  return url.toString();
}

async function sendPasswordResetEmail({ to, token }) {
  const resetUrl = createPasswordResetUrl(token);
  const htmlResetUrl = resetUrl.replace(/&/g, '&amp;');
  const mailer = getPasswordResetMailer();
  const from = typeof process.env.SMTP_FROM === 'string' ? process.env.SMTP_FROM.trim() : '';

  const info = await mailer.sendMail({
    from,
    to,
    subject: 'Reset your SIGNOVA password',
    text: `Use this link within 30 minutes to reset your SIGNOVA password:\n\n${resetUrl}\n\nIf you did not request this, you can ignore this email.`,
    html: `<p>Use this link within 30 minutes to reset your SIGNOVA password:</p><p><a href="${htmlResetUrl}">Reset password</a></p><p>If you did not request this, you can ignore this email.</p>`,
  });

  if (Array.isArray(info?.rejected) && info.rejected.length > 0 && (!info.accepted || info.accepted.length === 0)) {
    const error = new Error('SMTP server rejected the password reset email.');
    error.code = 'EMESSAGE_REJECTED';
    throw error;
  }

  return {
    messageId: info?.messageId || null,
    accepted: info?.accepted || [],
  };
}

module.exports = {
  createPasswordResetUrl,
  formatMailerError,
  getMailerConfigStatus,
  getPasswordResetMailer,
  logPasswordResetMailerStatus,
  resetMailerCache,
  sendPasswordResetEmail,
  verifyPasswordResetMailer,
};
