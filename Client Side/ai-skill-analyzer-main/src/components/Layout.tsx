import { useEffect, useState, type ReactNode } from "react";
import { Menu, X } from "lucide-react";
import { NavLink, useLocation } from "react-router-dom";
import { MAIN_APP } from "@/lib/api";
import Assistant from "./Assistant";

export default function Layout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
    window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <>
      <nav className="nav" aria-label="Main" data-open={open ? "" : undefined}>
        <div className="nav-inner">
          <a href={MAIN_APP} className="brand">
            <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
              <circle cx="13" cy="3" r="2.5" fill="#ffb627" />
              <path d="M2 8h8v18H2zM16 8h8v18h-8z" fill="currentColor" />
            </svg>
            Elevatr
          </a>
          <button type="button" className="nav-toggle" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-label="Menu">
            {open ? <X size={24} aria-hidden="true" /> : <Menu size={24} aria-hidden="true" />}
          </button>
          <div className="nav-links">
            <NavLink to="/upload" className="nav-link">Check a resume</NavLink>
            <NavLink to="/agents" className="nav-link">Agent review</NavLink>
            <NavLink to="/buildcv" className="nav-link">Build a resume</NavLink>
          </div>
          <div className="nav-end"><a className="btn btn-ghost btn-sm" href={`${MAIN_APP}/dashboard`}>My applications</a></div>
        </div>
      </nav>
      <main className="shell">{children}</main>
      <Assistant />
    </>
  );
}
