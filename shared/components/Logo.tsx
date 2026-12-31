/** Two lift doors, part open, under a lit lamp. */
export function Logo({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true">
      <circle cx="13" cy="3" r="2.5" fill="#ffb627" />
      <path d="M2 8h8v18H2zM16 8h8v18h-8z" fill="currentColor" />
    </svg>
  );
}
