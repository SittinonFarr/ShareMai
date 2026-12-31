import { ShareMaiLogo } from './ShareMaiLogo';

export function SessionCheckingScreen() {
  return (
    <div className="sm-login-shell">
      <div className="sm-login-frame">
        <section className="sm-login-card" style={{ alignItems: 'center' }}>
          <div className="login-brand">
            <ShareMaiLogo className="brand-logo" size={32} />
            <span className="brand-name">ShareMai</span>
          </div>
          <p className="muted" style={{ textAlign: 'center' }}>
            Checking your session...
          </p>
        </section>
      </div>
    </div>
  );
}
