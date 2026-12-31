import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";
import AgentsPage from "./pages/AgentsPage";
import BuildPage from "./pages/BuildPage";
import CheckPage from "./pages/CheckPage";
import ResultPage from "./pages/ResultPage";

export default function App() {
  return (
    <HashRouter>
      <Layout>
        <Routes>
          <Route path="/upload" element={<CheckPage />} />
          <Route path="/results" element={<ResultPage />} />
          <Route path="/agents" element={<AgentsPage />} />
          <Route path="/buildcv" element={<BuildPage />} />
          <Route path="*" element={<Navigate to="/upload" replace />} />
        </Routes>
      </Layout>
    </HashRouter>
  );
}
