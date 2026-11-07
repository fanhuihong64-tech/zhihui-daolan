import { RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { router } from './router.tsx'
import { applySettings } from './settings.ts'
import './styles.css'

applySettings()

const root = document.getElementById('root')
if (!root) throw new Error('缺少 #root')
createRoot(root).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
