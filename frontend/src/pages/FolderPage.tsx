import { Link, useParams } from 'react-router-dom';

export function FolderPage() {
  const { name } = useParams<{ name: string }>();

  return (
    <section className="card">
      <h1>Folder: {name}</h1>
      <p className="muted">
        Folder unlocking, live countdown, and file downloads will be available
        here.
      </p>
      <p>
        <Link to="/search" className="text-link">
          Back to search
        </Link>
      </p>
    </section>
  );
}
