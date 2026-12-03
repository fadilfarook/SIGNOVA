import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { apiRequest } from '../lib/api';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,20}$/;
const USERNAME_ERROR = 'Username must be 3–20 letters, numbers, or underscores.';

export default function AuthScreen({ onAuthenticated, initialError = '' }) {
  const location = useLocation();
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(initialError);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setError('');

    const trimmedEmail = email.trim();
    const trimmedName = name.trim();
    const trimmedUsername = username.trim();
    const trimmedIdentifier = identifier.trim();

    if (mode === 'signup') {
      if (!EMAIL_PATTERN.test(trimmedEmail)) {
        setError('Enter a valid email address.');
        return;
      }
      if (trimmedName.length < 2 || trimmedName.length > 60) {
        setError('Full name must be 2–60 characters.');
        return;
      }
      if (!USERNAME_PATTERN.test(trimmedUsername)) {
        setError(USERNAME_ERROR);
        return;
      }
    } else if (!trimmedIdentifier) {
      setError('Enter your email or username.');
      return;
    }

    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }

    setSubmitting(true);
    try {
      const data = await apiRequest(
        mode === 'signup' ? '/api/auth/register' : '/api/auth/login',
        {
          method: 'POST',
          body: mode === 'signup'
            ? { email: trimmedEmail, name: trimmedName, username: trimmedUsername, password }
            : { identifier: trimmedIdentifier, password },
        }
      );
      onAuthenticated(data);
    } catch (requestError) {
      setError(requestError.message || 'Could not sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="login-page">
      <div className="login-card">
        <div className="brand-mark">S<span>.</span></div>
        <p className="eyebrow">SIGNOVA COMMUNICATION</p>
        <h1>Connect beyond words.</h1>
        <p className="login-copy">Create an account or log in to message and call people on SIGNOVA.</p>
        <div className="auth-tabs" role="tablist" aria-label="Account access">
          <button type="button" className={mode === 'signup' ? 'active' : ''} onClick={() => { setMode('signup'); setError(''); }} role="tab" aria-selected={mode === 'signup'}>Sign up</button>
          <button type="button" className={mode === 'login' ? 'active' : ''} onClick={() => { setMode('login'); setError(''); }} role="tab" aria-selected={mode === 'login'}>Log in</button>
        </div>
        <form key={mode} onSubmit={submit} className="login-form" noValidate>
          {mode === 'signup' ? (
            <>
              <label htmlFor="signup-email">Email</label>
              <input id="signup-email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
              <label htmlFor="signup-name">Full name</label>
              <input id="signup-name" autoComplete="name" minLength={2} maxLength={60} required value={name} onChange={(event) => setName(event.target.value)} />
              <label htmlFor="signup-username">Username</label>
              <input id="signup-username" name="username" autoComplete="username" required value={username} onChange={(event) => setUsername(event.target.value)} />
            </>
          ) : (
            <>
              <label htmlFor="login-identifier">Email or username</label>
              <input id="login-identifier" name="username" autoComplete="username" required value={identifier} onChange={(event) => setIdentifier(event.target.value)} />
            </>
          )}
          <label htmlFor="account-password">Password</label>
          <div className="password-field">
            <input id="account-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} />
            <button type="button" className="password-toggle" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? 'Hide' : 'Show'}</button>
          </div>
          {mode === 'login' && location.state?.passwordReset && (
            <p className="form-success" role="status">Password reset successfully. Log in using your new password.</p>
          )}
          {mode === 'login' && <Link className="auth-link forgot-link" to="/forgot-password">Forgot Password?</Link>}
          {error && <p className="form-error" role="alert">{error}</p>}
          <button type="submit" className="primary-button" disabled={submitting}>
            {submitting ? 'Please wait…' : mode === 'signup' ? 'Create account' : 'Log in'}
            <span>→</span>
          </button>
        </form>
        <p className="login-footnote">Your account is protected with a hashed password.</p>
      </div>
    </main>
  );
}