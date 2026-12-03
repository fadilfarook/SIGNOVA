import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../lib/api';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    setSent(false);
    const normalizedEmail = email.trim();
    if (normalizedEmail.length > 254 || !EMAIL_PATTERN.test(normalizedEmail)) {
      setError('Enter a valid email address.');
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest('/api/auth/forgot-password', {
        method: 'POST',
        body: { email: normalizedEmail },
      });
      setSent(true);
    } catch (requestError) {
      setError(requestError.message || 'Could not submit your request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="login-page">
      <section className="login-card" aria-labelledby="forgot-heading">
        <Link className="brand-mark auth-brand" to="/" aria-label="SIGNOVA login">S<span>.</span></Link>
        <p className="eyebrow">ACCOUNT RECOVERY</p>
        <h1 id="forgot-heading">Forgot your password?</h1>
        <p className="login-copy">Enter your account email and we’ll send you a link to reset your password.</p>
        <form className="login-form" onSubmit={submit} noValidate>
          <label htmlFor="forgot-email">Email</label>
          <input
            id="forgot-email"
            type="email"
            autoComplete="email"
            maxLength={254}
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          {error && <p className="form-error" role="alert">{error}</p>}
          {sent && (
            <p className="form-success" role="status">
              If an account exists for that email, a password reset link will be sent.
            </p>
          )}
          <button type="submit" className="primary-button" disabled={submitting}>
            {submitting ? <><span className="loading-spinner" aria-hidden="true" />Sending…</> : <>Send reset link<span>→</span></>}
          </button>
        </form>
        <Link className="auth-link auth-back-link" to="/">← Back to log in</Link>
      </section>
    </main>
  );
}
