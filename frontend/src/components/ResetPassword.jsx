import React, { useEffect, useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { apiRequest } from '../lib/api';

function passwordStrengthError(password) {
  if (password.length < 8) return 'Use at least 8 characters.';
  if (new TextEncoder().encode(password).length > 72) return 'Password must be no more than 72 bytes.';
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password) || !/[^a-zA-Z0-9]/.test(password)) {
    return 'Include a lowercase letter, uppercase letter, number, and symbol.';
  }
  return '';
}

export default function ResetPassword() {
  const [searchParams] = useSearchParams();
  const [token] = useState(() => searchParams.get('token') || '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (token) window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.hash}`);
  }, [token]);

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    const strengthError = passwordStrengthError(password);
    if (strengthError) {
      setError(strengthError);
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest('/api/auth/reset-password', {
        method: 'POST',
        body: { token, password },
      });
      navigate('/', { replace: true, state: { passwordReset: true } });
    } catch (requestError) {
      setError(requestError.message || 'Could not reset your password.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="login-page">
      <section className="login-card" aria-labelledby="reset-heading">
        <Link className="brand-mark auth-brand" to="/" aria-label="SIGNOVA login">S<span>.</span></Link>
        <p className="eyebrow">ACCOUNT RECOVERY</p>
        <h1 id="reset-heading">{token ? 'Set a new password' : 'Reset link unavailable'}</h1>
        <p className="login-copy">
          {token
            ? 'Choose a strong password you have not used for this account before.'
            : 'This password reset link is invalid or has expired. Request a new link to continue.'}
        </p>
        {token ? (
          <form className="login-form" onSubmit={submit} noValidate>
            <label htmlFor="new-password">New password</label>
            <div className="password-field">
              <input
                id="new-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                minLength={8}
                maxLength={72}
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              <button type="button" className="password-toggle" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? 'Hide new password' : 'Show new password'}>{showPassword ? 'Hide' : 'Show'}</button>
            </div>
            <p className="password-hint">At least 8 characters, including lowercase, uppercase, a number, and a symbol.</p>
            <label htmlFor="confirm-password">Confirm password</label>
            <div className="password-field">
              <input
                id="confirm-password"
                type={showConfirmPassword ? 'text' : 'password'}
                autoComplete="new-password"
                minLength={8}
                maxLength={72}
                required
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
              />
              <button type="button" className="password-toggle" onClick={() => setShowConfirmPassword((visible) => !visible)} aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}>{showConfirmPassword ? 'Hide' : 'Show'}</button>
            </div>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button type="submit" className="primary-button" disabled={submitting}>
              {submitting ? <><span className="loading-spinner" aria-hidden="true" />Updating…</> : <>Update password<span>→</span></>}
            </button>
          </form>
        ) : (
          <Link className="primary-button auth-primary-link" to="/forgot-password">Request a new link<span>→</span></Link>
        )}
        <Link className="auth-link auth-back-link" to="/">← Back to log in</Link>
      </section>
    </main>
  );
}
