import { Link } from 'react-router-dom';

export function UploadPage() {
  return (
    <section className="card">
      <h1>Create a One-Shot Folder</h1>
      <p className="muted">
        Upload 1–5 files (up to 5 MB each) with a password and auto-delete
        timer (1, 2, 5, or 10 minutes).
      </p>
      <p>
        Already have a folder name?{' '}
        <Link to="/search" className="text-link">
          Search for a folder
        </Link>
        .
      </p>
    </section>
  );
}
