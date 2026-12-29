import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './index.css'

// Фотостудия и разбор входящих нужны только владельцу: грузим отдельными кусками
const Studio = lazy(() => import('./components/Studio'))
const News = lazy(() => import('./components/News'))
const Inbox = lazy(() => import('./components/Inbox'))
const pages = { '/studio': Studio, '/news': News, '/inbox': Inbox }
const path = location.pathname.replace(/\/$/, '')
const Page = pages[path as keyof typeof pages]

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {Page ? (
      <Suspense fallback={null}>
        <Page />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
)
