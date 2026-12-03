/** ProxMAXX wordmark: heavy, wide geometric lettering (Orbitron, OFL) and an original mark. */
export function Logo() {
  return (
    <span className="logo" aria-label="ProxMAXX">
      <svg className="logo-mark" viewBox="0 0 32 32" aria-hidden="true">
        <rect x="1" y="1" width="30" height="30" rx="6" fill="#1c3550" />
        <path d="M8 9l6 7-6 7" fill="none" stroke="#8cbf26" strokeWidth="3.4" strokeLinecap="square" />
        <path d="M16 9l6 7-6 7" fill="none" stroke="#fff" strokeWidth="3.4" strokeLinecap="square" />
      </svg>
      <span className="logo-word">PROX<b>MAXX</b></span>
    </span>
  );
}
