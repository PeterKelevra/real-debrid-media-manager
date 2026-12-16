import { HashRouter, Navigate, Route, Routes } from 'react-router'
import { useSettings } from './store/settings'
import { Toaster } from './components/ui'
import Layout from './components/Layout'
import LoginPage from './pages/LoginPage'
import BibliotecaPage from './pages/BibliotecaPage'
import FuentesPage from './pages/FuentesPage'
import TorrentPage from './pages/TorrentPage'
import DescargasPage from './pages/DescargasPage'
import PlayLinkPage from './pages/PlayLinkPage'
import TitlePage from './pages/TitlePage'
import AccountPage from './pages/AccountPage'
import PlayPage from './pages/PlayPage'
import ExplorePage from './pages/ExplorePage'
import CastPage from './pages/CastPage'

/** Entrar en Explorar lleva a la última vista usada (tipo, listado y género). */
function ExploreEntry() {
  const to = useSettings((s) => s.exploreTo)
  const mediaType = useSettings((s) => s.mediaType)
  // Explorar entra con el tipo compartido (películas o series), igual que Biblioteca
  return <Navigate to={to.replace(/^\/explore\/(movie|series)\//, `/explore/${mediaType}/`)} replace />
}

export default function App() {
  const token = useSettings((s) => s.token)

  return (
    <HashRouter>
      {token ? (
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<BibliotecaPage />} />
            <Route path="torrent/:id" element={<TorrentPage />} />
            <Route path="torrent/:id/file/:fileId" element={<TorrentPage />} />
            <Route path="explore" element={<ExploreEntry />} />
            <Route path="explore/:type/:catalog" element={<ExplorePage />} />
            <Route path="descargas" element={<DescargasPage />} />
            <Route path="title/:type/:id" element={<TitlePage />} />
            <Route path="fuentes" element={<FuentesPage />} />
            <Route path="downloads" element={<Navigate to="/fuentes?tab=descargas" replace />} />
            <Route path="account" element={<AccountPage />} />
            <Route path="cast" element={<CastPage />} />
            <Route path="play" element={<PlayPage />} />
            <Route path="reproducir" element={<PlayLinkPage />} />
            <Route path="play/:hash/:file" element={<PlayPage />} />
            <Route path="play/:hash" element={<PlayPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      ) : (
        <LoginPage />
      )}
      <Toaster />
    </HashRouter>
  )
}
