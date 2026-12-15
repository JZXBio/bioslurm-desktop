// Serialize paste/copy/move operations across all open file managers.
// Different managers can change the shared clipboard at any time, but only one
// remote paste/move may run at a time so two managers cannot race on the same
// source or destination path.
let tail = Promise.resolve();
let pending = 0;

export function getFilePasteQueueSize() {
    return pending;
}

export function enqueueFilePaste(run) {
    pending += 1;
    const task = tail.then(async () => {
        try {
            return await run();
        } finally {
            pending = Math.max(0, pending - 1);
        }
    });
    tail = task.catch(() => {});
    return task;
}

export function resetFilePasteQueue() {
    pending = 0;
    tail = Promise.resolve();
}

if (import.meta.hot) {
    import.meta.hot.dispose(() => resetFilePasteQueue());
}
