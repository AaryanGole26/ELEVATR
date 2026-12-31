'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { X } from 'lucide-react';
import { useAuth } from '@/shared/auth-context';
import { fetchJson } from '@/shared/components/ui';

type Message = { role: 'user' | 'assistant'; content: string };

const MAX_HISTORY_SENT = 20;

function readHistory(key: string): Message[] | null {
  try {
    const saved = window.localStorage.getItem(key);
    const parsed = saved ? JSON.parse(saved) : null;
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export default function Chatbot() {
  const pathname = usePathname();
  const { user, role, loading } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  // Kept off the interview pages: it would sit over the controls, and help isn't allowed there.
  const visible = !loading && !!user && !/^\/(video-)?interview\//.test(pathname);
  const historyKey = user ? `neuro_history_${user.id}` : '';

  useEffect(() => {
    if (!historyKey) return;
    setMessages(
      readHistory(historyKey) ?? [
        {
          role: 'assistant',
          content: role === 'hr'
            ? 'Ask me about your pipelines, or how anything here works.'
            : 'Ask me where your applications stand, or how the interview works.'
        }
      ]
    );
  }, [historyKey, role]);

  useEffect(() => {
    if (!historyKey || messages.length === 0) return;
    try {
      window.localStorage.setItem(historyKey, JSON.stringify(messages.slice(-50)));
    } catch {
      // Storage can be full or blocked. History is a convenience, so carry on without it.
    }
  }, [messages, historyKey]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending, isOpen]);

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    const text = input.trim();
    if (!text || sending) return;

    const next: Message[] = [...messages, { role: 'user', content: text }];
    setMessages(next);
    setInput('');
    setSending(true);

    try {
      const data = await fetchJson<{ reply: string }>('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: next.slice(-MAX_HISTORY_SENT) })
      });
      setMessages((current) => [...current, { role: 'assistant', content: data.reply }]);
    } catch (err) {
      setMessages((current) => [
        ...current,
        { role: 'assistant', content: err instanceof Error ? err.message : 'Sorry, something went wrong. Please try again.' }
      ]);
    } finally {
      setSending(false);
    }
  };

  if (!visible) return null;

  if (!isOpen) {
    return (
      <div className="assist">
        <button type="button" className="btn" onClick={() => setIsOpen(true)}>Ask Neuro</button>
      </div>
    );
  }

  return (
    <div className="assist">
      <section className="assist-panel" aria-label="Neuro assistant">
        <header className="assist-head">
          <h3>Neuro</h3>
          <button type="button" className="icon-btn" onClick={() => setIsOpen(false)} aria-label="Close assistant"><X size={18} aria-hidden="true" /></button>
        </header>
        <div className="assist-log" aria-live="polite">
          {messages.map((message, index) => <p key={index} className={message.role === 'user' ? 'mine' : undefined}>{message.content}</p>)}
          {sending && <p className="soft">Thinking</p>}
          <div ref={endRef} />
        </div>
        <form className="assist-form" onSubmit={send}>
          <input type="text" aria-label="Message Neuro" placeholder="Type a question" value={input} onChange={(e) => setInput(e.target.value)} maxLength={4000} disabled={sending} />
          <button type="submit" className="btn" disabled={!input.trim() || sending}>Send</button>
        </form>
      </section>
    </div>
  );
}
