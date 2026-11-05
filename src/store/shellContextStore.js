// src/store/shellContextStore.js
import { create } from 'zustand';

/**
 * 每个终端的 shell 上下文
 * {
 *   [terminalId]: {
 *     cwd, lastCommand, exitCode, startedAt, finishedAt, durationMs
 *   }
 * }
 */
const useShellContextStore = create((set) => ({
    contexts: {},

    setCwd: (terminalId, cwd) => {
        set((state) => ({
            contexts: {
                ...state.contexts,
                [terminalId]: {
                    ...(state.contexts[terminalId] || {}),
                    cwd,
                },
            },
        }));
    },

    setCommandStart: (terminalId, { command, cwd, startedAt }) => {
        set((state) => ({
            contexts: {
                ...state.contexts,
                [terminalId]: {
                    ...(state.contexts[terminalId] || {}),
                    lastCommand: command,
                    cwd: cwd || state.contexts[terminalId]?.cwd || '',
                    startedAt,
                },
            },
        }));
    },

    setCommandEnd: (terminalId, { command, cwd, exitCode, startedAt, finishedAt, durationMs }) => {
        set((state) => ({
            contexts: {
                ...state.contexts,
                [terminalId]: {
                    ...(state.contexts[terminalId] || {}),
                    lastCommand: command,
                    cwd: cwd || state.contexts[terminalId]?.cwd || '',
                    exitCode,
                    startedAt,
                    finishedAt,
                    durationMs,
                },
            },
        }));
    },

    clearTerminal: (terminalId) => {
        set((state) => {
            const next = { ...state.contexts };
            delete next[terminalId];
            return { contexts: next };
        });
    },

    clearAll: () => {
        set({ contexts: {} });
    },
}));

export default useShellContextStore;