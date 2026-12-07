import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/**
 * در بیلد تک‌فایلی، PWA/Service Worker وجود ندارد؛
 * ماژول virtual:pwa-register را با یک پیاده‌سازی خالی جایگزین می‌کنیم
 * تا نیازی به تغییر main.tsx نباشد.
 */
const virtualPwaRegisterStub: Plugin = {
  name: 'virtual-pwa-register-stub',
  resolveId(id: string) {
    if (id === 'virtual:pwa-register') return '\0virtual:pwa-register';
    return null;
  },
  load(id: string) {
    if (id === '\0virtual:pwa-register') {
      return [
        'export function registerSW() { return () => {}; }',
        'export function updateSW() { return Promise.resolve(); }',
      ].join('\n');
    }
    return null;
  },
};

/**
 * بیلد تک‌فایلی (یک فایل HTML مستقل) برای اجرای مستقیم در ویندوز:
 * کافی است فایل خروجی (release/index.html) را با دابل‌کلیک در مرورگر
 * Edge یا Chrome باز کنید. بدون سرور و بدون نصب اجرا می‌شود.
 *
 * استفاده: npx vite build --config vite.singlefile.config.ts
 */
export default defineConfig({
  base: './',
  plugins: [virtualPwaRegisterStub, react(), tailwindcss(), viteSingleFile()],
  build: {
    outDir: 'release',
    emptyOutDir: true,
    // حذف هشدار chunk-size (همه چیز در یک فایل inline می‌شود)
    chunkSizeWarningLimit: 100000,
  },
});
