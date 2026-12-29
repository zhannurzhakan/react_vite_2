import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './index.css'

// Фотостудия нужна только владельцу: грузим отдельным куском
const Studio = lazy(() => import('./components/Studio'))
const News = lazy(() => import('./components/News'))
const path = location.pathname.replace(/\/$/, '')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {path === '/studio' || path === '/news' ? (
      <Suspense fallback={null}>{path === '/studio' ? <Studio /> : <News />}</Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
)
