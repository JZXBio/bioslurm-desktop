// electron/services/runDatabase/connection.js
import path from 'path';
import fs from 'fs';
import { app } from 'electron';
import sqlite3 from 'sqlite3';
import { SCHEMA_SQL, SCHEMA_VERSION } from './schema.js';

let db = null;
let initPromise = null;

export function getRunDbPath() {
    return path.join(app.getPath('userData'), 'runs.db');
}

function openDatabase(filePath) {
    return new Promise((resolve, reject) => {
        const instance = new sqlite3.Database(filePath, (err) => {
            if (err) reject(err);
            else resolve(instance);
        });
    });
}

export function initRunDatabase() {
    if (db) return Promise.resolve(db);
    if (initPromise) return initPromise;
    initPromise = (async () => {
        const filePath = getRunDbPath();
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        const instance = await openDatabase(filePath);
        instance.configure('busyTimeout', 5000);
        await exec(instance, 'PRAGMA journal_mode = WAL');
        await exec(instance, 'PRAGMA synchronous = NORMAL');
        await exec(instance, 'PRAGMA foreign_keys = ON');
        await exec(instance, SCHEMA_SQL);
        const columns = await new Promise((resolve, reject) => {
            instance.all('PRAGMA table_info(run_session)', (err, rows) => (err ? reject(err) : resolve(rows || [])));
        });
        if (!columns.some((column) => column.name === 'source_run_id')) {
            await executeOn(instance, 'ALTER TABLE run_session ADD COLUMN source_run_id TEXT');
        }
        if (!columns.some((column) => column.name === 'signature')) {
            await executeOn(instance, 'ALTER TABLE run_session ADD COLUMN signature TEXT');
        }
        const slurmColumns = await new Promise((resolve, reject) => {
            instance.all('PRAGMA table_info(run_slurm_job)', (err, rows) => (err ? reject(err) : resolve(rows || [])));
        });
        if (!slurmColumns.some((column) => column.name === 'heartbeat_file')) {
            await executeOn(instance, 'ALTER TABLE run_slurm_job ADD COLUMN heartbeat_file TEXT');
        }
        const taskColumns = await new Promise((resolve, reject) => {
            instance.all('PRAGMA table_info(run_task)', (err, rows) => (err ? reject(err) : resolve(rows || [])));
        });
        if (!taskColumns.some((column) => column.name === 'branch_no')) {
            await executeOn(instance, 'ALTER TABLE run_task ADD COLUMN branch_no INTEGER');
        }
        if (!taskColumns.some((column) => column.name === 'branch_value')) {
            await executeOn(instance, 'ALTER TABLE run_task ADD COLUMN branch_value TEXT');
        }
        await executeOn(instance, 'INSERT OR REPLACE INTO run_schema(key, value) VALUES (?, ?)', ['version', String(SCHEMA_VERSION)]);
        db = instance;
        return db;
    })().catch((err) => {
        initPromise = null;
        throw err;
    });
    return initPromise;
}

export function getRunDb() {
    if (!db) throw new Error('runs.db 尚未初始化');
    return db;
}

export function closeRunDatabase() {
    const current = db;
    db = null;
    initPromise = null;
    if (!current) return Promise.resolve();
    return new Promise((resolve) => current.close(() => resolve()));
}

function exec(instance, sql) {
    return new Promise((resolve, reject) => {
        instance.exec(sql, (err) => (err ? reject(err) : resolve()));
    });
}

function executeOn(instance, sql, params = []) {
    return new Promise((resolve, reject) => {
        instance.run(sql, params, function onRun(err) {
            if (err) reject(err);
            else resolve({ lastID: this.lastID, changes: this.changes });
        });
    });
}

export function execute(sql, params = []) {
    return initRunDatabase().then((instance) => new Promise((resolve, reject) => {
        instance.run(sql, params, function onRun(err) {
            if (err) reject(err);
            else resolve({ lastID: this.lastID, changes: this.changes });
        });
    }));
}

export function queryAll(sql, params = []) {
    return initRunDatabase().then((instance) => new Promise((resolve, reject) => {
        instance.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
    }));
}

export function queryOne(sql, params = []) {
    return initRunDatabase().then((instance) => new Promise((resolve, reject) => {
        instance.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
    }));
}

export function transaction(fn) {
    return initRunDatabase().then((instance) => new Promise((resolve, reject) => {
        instance.serialize(() => {
            instance.run('BEGIN IMMEDIATE');
            Promise.resolve()
                .then(() => fn(instance))
                .then((value) => {
                    instance.run('COMMIT', (err) => (err ? reject(err) : resolve(value)));
                })
                .catch((err) => {
                    instance.run('ROLLBACK', () => reject(err));
                });
        });
    }));
}
