import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './index.css'

// Фотостудия нужна только владельцу: грузим отдельным куском
const Studio = lazy(() => import('./components/Studio'))
const isStudio = location.pathname.replace(/\/$/, '') === '/studio'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isStudio ? (
      <Suspense fallback={null}>
        <Studio />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
)
