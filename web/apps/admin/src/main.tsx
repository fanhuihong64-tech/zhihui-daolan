import { RouterProvider } from '@tanstack/react-router'
import { ZjProvider } from '@zhijing/ui'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { router } from './router.tsx'
import { applySettings, useSettings } from './settings.ts'
import './styles.css'

applySettings()

function App() {
  const { motion } = useSettings()
  return (
    <ZjProvider motion={motion}>
      <RouterProvider router={router} />
    </ZjProvider>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('缺少 #root')
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
