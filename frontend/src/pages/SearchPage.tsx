import { Link } from 'react-router-dom';

export function SearchPage() {
  return (
    <section className="card">
      <h1>Find a Temporary Folder</h1>
      <p className="muted">
        Enter an exact folder name and password to unlock and download files
        before they expire.
      </p>
      <p>
        Need to share files instead?{' '}
        <Link to="/upload" className="text-link">
          Create a one-shot folder
        </Link>
        .
      </p>
    </section>
  );
}
