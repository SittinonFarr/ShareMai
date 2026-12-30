interface PrivacyBannerProps {
  variant?: 'room' | 'pre-unlock';
}

export function PrivacyBanner({ variant = 'room' }: PrivacyBannerProps) {
  return (
    <div
      className="privacy-banner"
      role="region"
      aria-label="Activity tracking privacy disclosure"
    >
      <div className="privacy-banner-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none">
          <path
            d="M12 3L4 6.5V11.8C4 16.7 7.4 20.6 12 22C16.6 20.6 20 16.7 20 11.8V6.5L12 3Z"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="11.5" r="2.2" fill="currentColor" />
          <path
            d="M8.2 15.8C9.2 14.7 10.5 14.2 12 14.2C13.5 14.2 14.8 14.7 15.8 15.8"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      </div>
      <div className="privacy-banner-body">
        <strong className="privacy-banner-title">
          Activity Tracking Enabled
        </strong>
        <p className="privacy-banner-text">
          {variant === 'pre-unlock'
            ? 'Notice before entering: this room records your email address, unlock attempts, visits, and file downloads for the room Owner. Tracking was locked at room creation.'
            : 'Your identity (email), room visits, file uploads, edits, and downloads in this room are recorded in the Owner’s Activity Log. This setting is permanently locked for transparency.'}
        </p>
      </div>
    </div>
  );
}
