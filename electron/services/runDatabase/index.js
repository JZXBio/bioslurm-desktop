// electron/services/runDatabase/index.js
export {
    getRunDbPath,
    initRunDatabase,
    getRunDb,
    closeRunDatabase,
} from './connection.js';

export {
    createRunSession,
    updateRunSession,
    getRunSession,
    getRunSessionBySource,
    listRunSessionsBySource,
    findReusableRunSession,
    listRunSessions,
    getActiveRunSessions,
    deleteRunSession,
    pruneRunSessionsPerSource,
    resetRunForClean,
} from './RunSessionRepository.js';

export {
    createRunSamples,
    updateRunSample,
    getRunSample,
    listRunSamples,
} from './RunSampleRepository.js';

export {
    createRunTasks,
    createRunTaskDeps,
    deleteRunTaskDepsByRunId,
    deleteRunTasksByIds,
    updateRunTask,
    getRunTask,
    getRunTaskByKey,
    listRunTasks,
    countRunTasks,
} from './RunTaskRepository.js';

export { addRunEvent, listRunEvents } from './RunEventRepository.js';
export { upsertRunJobAttempt, listRunJobAttempts } from './RunJobAttemptRepository.js';
export { upsertRunSlurmJob, listRunSlurmJobs, getRunSlurmJobBySample } from './RunSlurmJobRepository.js';
export { addRunRevision, getLatestRevision, listRunRevisions } from './RunRevisionRepository.js';
