const base = { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 3, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };

export const CheckIcon = () => (
  <svg {...base}><path d="M5 12l5 5L20 7" /></svg>
);
export const WarnIcon = () => (
  <svg {...base}><path d="M12 7v6" /><path d="M12 17h.01" /></svg>
);
export const CrossIcon = () => (
  <svg {...base}><path d="M7 7l10 10M17 7L7 17" /></svg>
);

export const GitHubIcon = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.27-.01-1-.02-1.96-3.2.7-3.87-1.54-3.87-1.54-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.04 11.04 0 0 1 5.8 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.8 1.19 1.83 1.19 3.09 0 4.42-2.69 5.39-5.25 5.68.41.36.78 1.06.78 2.13 0 1.54-.01 2.78-.01 3.16 0 .31.21.68.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z" />
  </svg>
);

/** The SummitPay logo, same artwork as app/icon.svg. Gradient ids are prefixed so they can't clash with other inline SVGs. */
export const LogoMark = ({ size = 26 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden="true" className="brand-mark">
    <defs>
      <linearGradient id="sp-logo-bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#2f7bff" />
        <stop offset="1" stopColor="#0b2a6b" />
      </linearGradient>
      <linearGradient id="sp-logo-peak" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#ffffff" />
        <stop offset="1" stopColor="#cfe0ff" />
      </linearGradient>
    </defs>
    <rect width="512" height="512" rx="112" fill="url(#sp-logo-bg)" />
    <circle cx="360" cy="150" r="46" fill="#ffd166" />
    <circle cx="360" cy="150" r="30" fill="none" stroke="#e8a92c" strokeWidth="8" />
    <path d="M40 392 L178 214 L246 296 L300 236 L472 392 Z" fill="#5d93ff" opacity="0.55" />
    <path d="M70 412 L256 150 L442 412 Z" fill="#0d2353" />
    <path d="M256 150 L313 230 L286 216 L262 240 L238 214 L208 232 Z" fill="url(#sp-logo-peak)" />
    <line x1="256" y1="150" x2="256" y2="88" stroke="#ffffff" strokeWidth="9" strokeLinecap="round" />
    <path d="M260 90 L314 106 L260 124 Z" fill="#3ddc97" />
    <rect x="70" y="410" width="372" height="10" rx="5" fill="#3ddc97" />
  </svg>
);
