import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const online = {
  '/online/': {
    target: `http://127.0.0.1:${process.env.PORT ?? '2567'}`,
    ws: true,
    rewrite: (path: string) => path.slice('/online'.length),
  },
};
export default defineConfig({
  server: { proxy: online }, preview: { proxy: online },
  build: { rollupOptions: { input: {
    game: fileURLToPath(new URL('./index.html', import.meta.url)),
    admin: fileURLToPath(new URL('./admin.html', import.meta.url)),
  } } },
});
