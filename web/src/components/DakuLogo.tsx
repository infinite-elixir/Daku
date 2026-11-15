type DakuLogoProps = {
  /** Rendered size in pixels. The mark is square. */
  size?: number;
  className?: string;
};

/** The Daku "D" mark. Inherits its accent colour from `currentColor`. */
export function DakuLogo({ size = 20, className }: DakuLogoProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      className={className}
      aria-hidden
      focusable="false"
    >
      <path
        d="M20 16h12c8.837 0 16 7.163 16 16s-7.163 16-16 16H20V16Z"
        stroke="currentColor"
        strokeWidth="6"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx="31" cy="32" r="3.5" fill="currentColor" />
    </svg>
  );
}
