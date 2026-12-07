import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import './index.css';
import App from './App.tsx';
import { AppThemeRoot } from './AppThemeRoot';
import { AuthProvider } from './auth/AuthProvider';
import { applyColorModeToDocument, resolveInitialColorMode } from './colorMode';

// Apply the persisted color mode before React renders so direct-route loads do not flash.
applyColorModeToDocument(resolveInitialColorMode());

const router = createBrowserRouter([{ path: '*', element: <App /> }]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppThemeRoot>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </AppThemeRoot>
  </StrictMode>,
);
