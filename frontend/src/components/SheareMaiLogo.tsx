import { useId } from 'react';

interface SheareMaiLogoProps {
  className?: string;
  size?: number;
}

export function SheareMaiLogo({ className, size = 28 }: SheareMaiLogoProps) {
  const maskId = useId();

  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      aria-hidden="true"
      className={className}
    >
      <defs>
        <mask id={maskId}>
          <rect width="100" height="100" fill="white" />
          <path
            d="M 7 25 Q 12 32 36 49 Q 50 59.5 64 49 Q 88 32 93 25"
            fill="none"
            stroke="black"
            strokeWidth="3.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 7 74 L 36 49"
            fill="none"
            stroke="black"
            strokeWidth="3.6"
            strokeLinecap="round"
          />
          <path
            d="M 93 74 L 64 49"
            fill="none"
            stroke="black"
            strokeWidth="3.6"
            strokeLinecap="round"
          />
          {/* Keep the envelope fold separated around the key silhouette. */}
          <circle
            cx="50"
            cy="40.5"
            r="10.2"
            fill="white"
            stroke="white"
            strokeWidth="4"
          />
          <rect
            x="46.4"
            y="47.5"
            width="7.2"
            height="27.5"
            rx="3.6"
            fill="white"
            stroke="white"
            strokeWidth="4"
          />
          <circle cx="50" cy="40.5" r="10.2" fill="black" />
          <rect
            x="46.4"
            y="47.5"
            width="7.2"
            height="27.5"
            rx="3.6"
            fill="black"
          />
          <rect x="50" y="61" width="9.8" height="4.4" rx="2.2" fill="black" />
          <rect x="50" y="68" width="9.8" height="4.4" rx="2.2" fill="black" />
        </mask>
      </defs>
      <rect
        x="6"
        y="18"
        width="88"
        height="64"
        rx="14"
        ry="14"
        fill="currentColor"
        mask={`url(#${maskId})`}
      />
    </svg>
  );
}
