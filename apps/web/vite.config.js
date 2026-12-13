import adapter from '@sveltejs/adapter-static';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    tailwindcss(),
    sveltekit({
      adapter: adapter({
        pages: 'build',
        assets: 'build',
        fallback: 'index.html',
        strict: false
      }),
      // SvelteKit 3 renamed the built-in `$lib` alias to `#lib`; keep the
      // existing `$lib` imports (and shadcn-svelte conventions) working.
      alias: {
        $lib: 'src/lib'
      },
      compilerOptions: { runes: true }
    })
  ],
  server: {
    port: 5175,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3100',
        changeOrigin: true
      }
    }
  }
});
