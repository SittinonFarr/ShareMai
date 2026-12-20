import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Layout />} />
        <Route path="/search" element={<Layout />} />
        <Route path="/upload" element={<Layout />} />
        <Route path="/folder/:name" element={<Layout />} />
        <Route path="*" element={<Layout />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
