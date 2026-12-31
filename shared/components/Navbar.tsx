'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Menu, X } from 'lucide-react';
import { useAuth } from '@/shared/auth-context';
import { Logo } from '@/shared/components/Logo';

type NavPath = '/hr' | '/dashboard' | '/resume-tools';

export default function Navbar() {
  const pathname = usePathname();
  const { user, role, signOut, loading } = useAuth();
  const [open, setOpen] = useState(false);

  useEffect(() => setOpen(false), [pathname]);

  const links: Array<{ name: string; path: NavPath }> = !user
    ? [{ name: 'Resume tools', path: '/resume-tools' }]
    : role === 'hr'
      ? [{ name: 'Hiring', path: '/hr' }]
      : [{ name: 'My applications', path: '/dashboard' }, { name: 'Resume tools', path: '/resume-tools' }];

  return (
    <nav className="nav" aria-label="Main" data-open={open ? '' : undefined}>
      <div className="nav-inner">
        <Link href="/" className="brand"><Logo /> Elevatr</Link>
        <button type="button" className="nav-toggle" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-label="Menu">
          {open ? <X size={24} aria-hidden="true" /> : <Menu size={24} aria-hidden="true" />}
        </button>
        <div className="nav-links">
          {links.map((link) => (
            <Link key={link.path} href={link.path} className="nav-link" aria-current={pathname.startsWith(link.path) ? 'page' : undefined}>{link.name}</Link>
          ))}
        </div>
        <div className="nav-end">
          {loading ? null : user ? (
            <>
              <span className="nav-email">{user.email}</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={signOut}>Sign out</button>
            </>
          ) : (
            <>
              <Link href="/login" className="btn btn-ghost btn-sm">Sign in</Link>
              <Link href="/signup" className="btn btn-amber btn-sm">Create account</Link>
            </>
          )}
        </div>
      </div>
    </nav>
  );
}
