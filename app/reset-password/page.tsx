'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { authClient, authErrorText } from '@/shared/auth-client';
import { Alert, Loading, Notice } from '@/shared/components/ui';

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<div className="shell"><Loading label="Checking your link" /></div>}>
      <ResetPassword />
    </Suspense>
  );
}

function ResetPassword() {
  const router = useRouter();
  // The emailed link is checked on the server first, which then sends the person here with a token or an error.
  const token = useSearchParams().get('token');

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');

    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSaving(true);
    const { error: resetError } = await authClient.resetPassword({ newPassword: password, token: token! });
    setSaving(false);
    if (resetError) {
      setError(authErrorText(resetError));
      return;
    }
    setDone(true);
    window.setTimeout(() => router.replace('/login'), 1500);
  };

  if (!token) {
    return (
      <div className="shell">
        <Notice title="This link has expired" action={<Link href="/forgot-password" className="btn">Send a new link</Link>}>
          <p>Reset links work once, for a limited time.</p>
        </Notice>
      </div>
    );
  }

  return (
    <div className="shell">
      <div className="narrow">
        <h1>Set a new password</h1>
        <div className="panel panel-body stack">
          {error && <Alert>{error}</Alert>}
          {done ? (
            <Alert kind="success">Password updated. Taking you to sign in.</Alert>
          ) : (
            <form onSubmit={handleSubmit} className="form">
              <div className="field">
                <label htmlFor="password">New password</label>
                <input id="password" type="password" autoComplete="new-password" aria-describedby="password-hint" value={password} onChange={(e) => setPassword(e.target.value)} disabled={saving} required minLength={8} />
                <small id="password-hint">At least 8 characters</small>
              </div>
              <div className="field">
                <label htmlFor="confirmPassword">Confirm password</label>
                <input id="confirmPassword" type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} disabled={saving} required />
              </div>
              <button type="submit" disabled={saving} className="btn btn-block">{saving ? 'Updating' : 'Update password'}</button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
