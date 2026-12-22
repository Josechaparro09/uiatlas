import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { usersApi } from '../shared/api.ts';

export default defineConfig({
  plugins: [react(), usersApi()],
  optimizeDeps: { include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime'] },
});
