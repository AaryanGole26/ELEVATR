'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useAuth } from '@/shared/auth-context';
import { Alert, Loading, Notice } from '@/shared/components/ui';
import type { UserRole } from '@/shared/types';

export default function SignupPage() {
  const router = useRouter();
  const { signUp, user, role: accountRole, loading } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [role, setRole] = useState<UserRole>('candidate');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [needsConfirmation, setNeedsConfirmation] = useState(false);

  // The home page's "Start hiring" button links here with the recruiter account preselected.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('role') === 'hr') setRole('hr');
  }, []);

  useEffect(() => {
    if (user) router.replace(accountRole === 'hr' ? '/hr' : '/dashboard');
  }, [user, accountRole, router]);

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

    setSubmitting(true);
    try {
      setNeedsConfirmation(await signUp(email.trim(), password, role));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Signup failed.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading || user) return <div className="shell"><Loading /></div>;

  if (needsConfirmation) {
    return (
      <div className="shell">
        <Notice title="Check your email" action={<Link className="btn" href="/login">Go to sign in</Link>}>
          <p>We sent a link to <strong className="break">{email}</strong>. Open it to confirm your address, then sign in.</p>
        </Notice>
      </div>
    );
  }

  return (
    <div className="shell">
      <div className="narrow">
        <h1>Create your account</h1>
        <div className="panel panel-body stack">
          {error && <Alert>{error}</Alert>}
          <form onSubmit={handleSubmit} className="form">
            <fieldset className="field">
              <legend>I want to</legend>
              <div className="options">
                <label className="option">
                  <input type="radio" name="role" value="candidate" checked={role === 'candidate'} onChange={() => setRole('candidate')} disabled={submitting} />
                  <span><strong>Find a role</strong><small>Candidate account</small></span>
                </label>
                <label className="option">
                  <input type="radio" name="role" value="hr" checked={role === 'hr'} onChange={() => setRole('hr')} disabled={submitting} />
                  <span><strong>Hire someone</strong><small>Recruiter account</small></span>
                </label>
              </div>
            </fieldset>
            <div className="field">
              <label htmlFor="email">Email</label>
              <input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={submitting} required />
            </div>
            <div className="field">
              <label htmlFor="password">Password</label>
              <input id="password" type="password" autoComplete="new-password" aria-describedby="password-hint" value={password} onChange={(e) => setPassword(e.target.value)} disabled={submitting} required minLength={8} />
              <small id="password-hint">At least 8 characters</small>
            </div>
            <div className="field">
              <label htmlFor="confirmPassword">Confirm password</label>
              <input id="confirmPassword" type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} disabled={submitting} required />
            </div>
            <button type="submit" disabled={submitting} className="btn btn-block">{submitting ? 'Creating account' : 'Create account'}</button>
          </form>
        </div>
        <div className="form-foot"><p>Already have an account? <Link href="/login">Sign in</Link></p></div>
      </div>
    </div>
  );
}
