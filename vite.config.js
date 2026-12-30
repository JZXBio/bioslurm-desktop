import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import monacoEditorPlugin from '@dvaji/vite-plugin-monaco-editor';

export default defineConfig({
    plugins: [
        react(),
        tailwindcss(),
        monacoEditorPlugin({
            languageWorkers: [
                'editorWorkerService',
                'typescript',
                'css',
                'html',
                'json',
            ],
        }),
    ],
    base: './',
    server: {
        port: 5173,
        strictPort: true,
        watch: {
            // electron-builder 会改写 dist_electron；Vite 递归监听项目根目录时，
            // Windows 上打包临时文件会触发 EBUSY，导致正在运行的 dev server 退出。
            ignored: [
                '**/dist/**',
                '**/dist_electron/**',
                '**/.electron-builder-skip/**',
            ],
        },
    },
});
