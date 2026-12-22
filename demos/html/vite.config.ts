import { defineConfig } from 'vite';
import { usersApi } from '../shared/api.ts';

export default defineConfig({ plugins: [usersApi()] });
