import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.tsx';
import { ToastProvider } from './components/ui.tsx';
import { ThemeProvider } from './lib/theme.tsx';
import './index.css';

const root = createRoot(document.getElementById('root')!);
const render = () => root.render(
  <StrictMode>
    <ThemeProvider>
      <BrowserRouter>
        <ToastProvider>
          <App />
        </ToastProvider>
      </BrowserRouter>
    </ThemeProvider>
  </StrictMode>,
);
render();
window.addEventListener('ndg-language', render);
