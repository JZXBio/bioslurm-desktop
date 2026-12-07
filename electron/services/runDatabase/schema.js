// electron/services/runDatabase/schema.js
// 独立的运行库 schema。运行状态写频繁，和主数据分开，便于恢复与清理。

export const SCHEMA_VERSION = 7;

export const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS run_session (
    id TEXT PRIMARY KEY,
    user_uuid TEXT,
    server_connect_id TEXT,
    server_name TEXT,
    root_flow_id TEXT,
    source_run_id TEXT,
    name TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'direct',
    status TEXT NOT NULL DEFAULT 'queued',
    config_json TEXT,
    snapshot_json TEXT,
    plan_json TEXT,
    signature TEXT,
    input_fingerprint TEXT,
    total_samples INTEGER NOT NULL DEFAULT 0,
    completed_samples INTEGER NOT NULL DEFAULT 0,
    failed_samples INTEGER NOT NULL DEFAULT 0,
    max_parallel_samples INTEGER NOT NULL DEFAULT 1,
    output_root TEXT,
    remote_root TEXT,
    controller_pid INTEGER,
    controller_instance TEXT,
    controller_version TEXT,
    last_heartbeat_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    started_at INTEGER,
    finished_at INTEGER,
    error TEXT
);

CREATE TABLE IF NOT EXISTS run_sample (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    sample_index INTEGER NOT NULL,
    sample_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    workdir TEXT,
    input_json TEXT,
    snapshot_revision INTEGER NOT NULL DEFAULT 1,
    started_at INTEGER,
    finished_at INTEGER,
    error TEXT,
    UNIQUE(run_id, sample_index),
    FOREIGN KEY(run_id) REFERENCES run_session(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS run_task (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    sample_id TEXT NOT NULL,
    task_key TEXT NOT NULL,
    seq INTEGER NOT NULL DEFAULT 0,
    node_id TEXT,
    logical_path TEXT,
    workdir TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    attempt INTEGER NOT NULL DEFAULT 0,
    exit_code INTEGER,
    command_hash TEXT,
    branch_no INTEGER,
    branch_value TEXT,
    stdout_path TEXT,
    stderr_path TEXT,
    started_at INTEGER,
    finished_at INTEGER,
    error TEXT,
    UNIQUE(run_id, task_key),
    FOREIGN KEY(run_id) REFERENCES run_session(id) ON DELETE CASCADE,
    FOREIGN KEY(sample_id) REFERENCES run_sample(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS run_slurm_job (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    sample_id TEXT NOT NULL,
    sample_key TEXT NOT NULL,
    slurm_job_id TEXT NOT NULL,
    state_file TEXT,
    heartbeat_file TEXT,
    plan_file TEXT,
    script_file TEXT,
    partition TEXT,
    cpus INTEGER,
    memory TEXT,
    time_limit TEXT,
    status TEXT NOT NULL DEFAULT 'submitted',
    submitted_at INTEGER,
    started_at INTEGER,
    finished_at INTEGER,
    exit_code INTEGER,
    error TEXT,
    raw_json TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(run_id, sample_id),
    FOREIGN KEY(run_id) REFERENCES run_session(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_run_slurm_job_run
    ON run_slurm_job(run_id, created_at);

CREATE TABLE IF NOT EXISTS run_job_attempt (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    sample_id TEXT,
    task_id TEXT,
    backend TEXT NOT NULL DEFAULT 'direct',
    attempt INTEGER NOT NULL DEFAULT 1,
    external_job_id TEXT,
    remote_root TEXT,
    command_hash TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    submitted_at INTEGER,
    started_at INTEGER,
    finished_at INTEGER,
    exit_code INTEGER,
    error TEXT,
    raw_json TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(task_id, attempt),
    FOREIGN KEY(run_id) REFERENCES run_session(id) ON DELETE CASCADE,
    FOREIGN KEY(task_id) REFERENCES run_task(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_run_job_attempt_run
    ON run_job_attempt(run_id, created_at);

CREATE TABLE IF NOT EXISTS run_task_dep (    task_id TEXT NOT NULL,
    depends_on_task_id TEXT NOT NULL,
    PRIMARY KEY(task_id, depends_on_task_id),
    FOREIGN KEY(task_id) REFERENCES run_task(id) ON DELETE CASCADE,
    FOREIGN KEY(depends_on_task_id) REFERENCES run_task(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS run_event (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    sample_id TEXT,
    task_id TEXT,
    type TEXT NOT NULL,
    payload_json TEXT,
    created_at INTEGER NOT NULL,
    FOREIGN KEY(run_id) REFERENCES run_session(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS run_revision (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    snapshot_json TEXT,
    note TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE(run_id, revision),
    FOREIGN KEY(run_id) REFERENCES run_session(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS run_schema (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_run_session_status
    ON run_session(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_run_session_user
    ON run_session(user_uuid, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_run_sample_run
    ON run_sample(run_id, sample_index);
CREATE INDEX IF NOT EXISTS idx_run_task_sample
    ON run_task(sample_id, seq);
CREATE INDEX IF NOT EXISTS idx_run_task_run_status
    ON run_task(run_id, status);
CREATE INDEX IF NOT EXISTS idx_run_event_run
    ON run_event(run_id, created_at);
`;
