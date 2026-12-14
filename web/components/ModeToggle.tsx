"use client";
export default function ModeToggle() {
  const flip = () => {
    const root = document.documentElement;
    const next = root.dataset.mode === "light" ? "dark" : "light";
    if (next === "light") root.dataset.mode = "light"; else delete root.dataset.mode;
    try { localStorage.setItem("up-mode", next); } catch {}
  };
  return (
    <button onClick={flip} aria-label="Light or dark" className="up-btn up-btn-ghost ml-1 h-9 w-9 justify-center">
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.4" />
        <path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" />
      </svg>
    </button>
  );
}
