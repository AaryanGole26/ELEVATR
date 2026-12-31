'use client';

import { useState } from 'react';
import Link from 'next/link';
import { authClient, authErrorText } from '@/shared/auth-client';
import { Alert } from '@/shared/components/ui';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setLoading(true);
    const { error: resetError } = await authClient.requestPasswordReset({ email: email.trim(), redirectTo: '/reset-password' });
    if (resetError) setError(authErrorText(resetError));
    else setSent(true);
    setLoading(false);
  };

  return (
    <div className="shell">
      <div className="narrow">
        <h1>Reset your password</h1>
        <p>Enter your account email and we&apos;ll send you a link.</p>
        <div className="panel panel-body stack">
          {error && <Alert>{error}</Alert>}
          {sent ? (
            <Alert kind="success">If there&apos;s an account for {email}, a reset link is on its way.</Alert>
          ) : (
            <form onSubmit={handleSubmit} className="form">
              <div className="field">
                <label htmlFor="email">Email</label>
                <input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={loading} required />
              </div>
              <button type="submit" disabled={loading || !email.trim()} className="btn btn-block">{loading ? 'Sending' : 'Send reset link'}</button>
            </form>
          )}
        </div>
        <div className="form-foot"><p><Link href="/login">Back to sign in</Link></p></div>
      </div>
    </div>
  );
}
