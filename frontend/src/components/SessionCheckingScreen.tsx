import { WindmillLandscape } from './WindmillLandscape';

export function SessionCheckingScreen() {
  return (
    <div className="app-shell">
      <WindmillLandscape />
      <main className="main-content login-main">
        <section className="card login-card">
          <p className="card-subtitle">Checking your session...</p>
        </section>
      </main>
    </div>
  );
}
