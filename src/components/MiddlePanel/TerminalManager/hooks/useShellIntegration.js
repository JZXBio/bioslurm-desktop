// src/components/MiddlePanel/TerminalManager/hooks/useShellIntegration.js
import { useEffect } from 'react';
import useShellContextStore from '../../../../store/shellContextStore';

/**
 * 订阅后端 shell 集成事件，写入 shellContextStore
 *
 * 使用方式：在 App / DesktopManager 挂载一次即可
 *
 * ⚠️ 坑 2：preload 的 onXxx 现在返回取消函数，
 *    这里用返回的取消函数，避免 offXxx 的 removeAllListeners 误伤其他终端
 */
export function useShellIntegration() {
    useEffect(() => {
        const api = window.electronAPI;
        if (!api) return;

        const { setCwd, setCommandStart, setCommandEnd } = useShellContextStore.getState();

        const handleCwd = (data) => {
            if (!data?.terminalId) return;
            setCwd(data.terminalId, data.cwd || '');
        };

        const handleCommandStart = (data) => {
            if (!data?.terminalId) return;
            setCommandStart(data.terminalId, {
                command: data.command,
                cwd: data.cwd,
                startedAt: data.startedAt,
            });
        };

        const handleCommandEnd = (data) => {
            if (!data?.terminalId) return;
            setCommandEnd(data.terminalId, {
                command: data.command,
                cwd: data.cwd,
                exitCode: data.exitCode,
                startedAt: data.startedAt,
                finishedAt: data.finishedAt,
                durationMs: data.durationMs,
            });
        };

        const unsubCwd = api.onShellCwdChange?.(handleCwd);
        const unsubStart = api.onShellCommandStart?.(handleCommandStart);
        const unsubEnd = api.onShellCommandEnd?.(handleCommandEnd);

        return () => {
            if (typeof unsubCwd === 'function') unsubCwd();
            else api.offShellCwdChange?.();

            if (typeof unsubStart === 'function') unsubStart();
            else api.offShellCommandStart?.();

            if (typeof unsubEnd === 'function') unsubEnd();
            else api.offShellCommandEnd?.();
        };
    }, []);
}

export default useShellIntegration;