import { useEffect, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { askAssistant, errorText } from "@/lib/api";

type Message = { role: "user" | "assistant"; content: string };

export default function Assistant() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([{ role: "assistant", content: "Ask me about your resume, a job description, or preparing for an interview." }]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => end.current?.scrollIntoView({ block: "end" }), [messages, sending, open]);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const text = input.trim();
    if (!text || sending) return;
    const next: Message[] = [...messages, { role: "user", content: text }];
    setMessages(next);
    setInput("");
    setSending(true);
    const reply = await askAssistant(next.slice(-20)).catch(errorText);
    setMessages((current) => [...current, { role: "assistant", content: reply }]);
    setSending(false);
  };

  if (!open) return <div className="assist"><button type="button" className="btn" onClick={() => setOpen(true)}>Ask Neuro</button></div>;

  return (
    <div className="assist">
      <section className="assist-panel" aria-label="Neuro assistant">
        <header className="assist-head">
          <h3>Neuro</h3>
          <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Close assistant"><X size={18} aria-hidden="true" /></button>
        </header>
        <div className="assist-log" aria-live="polite">
          {messages.map((message, index) => <p key={index} className={message.role === "user" ? "mine" : undefined}>{message.content}</p>)}
          {sending && <p className="soft">Thinking</p>}
          <div ref={end} />
        </div>
        <form className="assist-form" onSubmit={send}>
          <input type="text" aria-label="Message Neuro" placeholder="Type a question" value={input} onChange={(event) => setInput(event.target.value)} maxLength={4000} disabled={sending} />
          <button type="submit" className="btn" disabled={!input.trim() || sending}>Send</button>
        </form>
      </section>
    </div>
  );
}
