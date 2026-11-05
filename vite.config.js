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
    },
});
