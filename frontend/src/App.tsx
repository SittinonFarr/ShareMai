import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { FolderPage } from './pages/FolderPage';
import { SearchPage } from './pages/SearchPage';
import { UploadPage } from './pages/UploadPage';

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<SearchPage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/upload" element={<UploadPage />} />
          <Route path="/folder/:name" element={<FolderPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

export default App;
