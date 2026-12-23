/**
 * KG Practica's mark: code brackets around a pass tick, on KiTE navy with a KiTE-red tick.
 * The same drawing as the app icon (src-tauri/icons/app-icon.svg); decorative, so hidden from
 * screen readers. The name beside it carries the meaning.
 */
export function BrandMark() {
  return (
    <svg
      className="brand-mark"
      viewBox="16 16 480 480"
      width="32"
      height="32"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="16" y="16" width="480" height="480" rx="112" className="brand-mark-ground" />
      <g fill="none" strokeWidth="42" strokeLinecap="round" strokeLinejoin="round">
        <path
          d="M158 184 L100 256 L158 328 M354 184 L412 256 L354 328"
          className="brand-mark-brackets"
        />
        <path d="M208 260 L244 296 L308 214" className="brand-mark-tick" />
      </g>
    </svg>
  );
}
