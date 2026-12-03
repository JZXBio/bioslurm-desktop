import { BrowserWindow } from 'electron';

export function reportRunStage(sourceRunId, sessionId, stage, detail = '', kind = 'prepare') {
    const payload = {
        sourceRunId: String(sourceRunId || ''),
        sessionId: String(sessionId || ''),
        stage: String(stage || ''),
        detail: String(detail || ''),
        kind: String(kind || 'prepare'),
        at: Date.now(),
    };
    for (const win of BrowserWindow.getAllWindows()) {
        try {
            if (!win.isDestroyed()) win.webContents.send('run:stage', payload);
        } catch {
            /* ignore disconnected renderer */
        }
    }
}
