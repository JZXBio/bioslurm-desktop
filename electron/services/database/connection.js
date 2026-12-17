// electron/services/database/connection.js
import path from 'path';
import fs from 'fs';
import { app } from 'electron';
import sqlite3 from 'sqlite3';
import { getDbPathFromConfig, setDbPathInConfig } from '../config.js';

let db = null;

export function getDefaultDbPath() {
    if (app.isPackaged) {
        return path.join(process.resourcesPath, 'data', 'bioslurm.db');
    }
    return path.join(process.cwd(), 'data', 'bioslurm.db');
}

export function createTables(db) {
    // ============================================================
    // server_connect
    // ============================================================
    db.run(`
        CREATE TABLE IF NOT EXISTS server_connect (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            host TEXT NOT NULL,
            port INTEGER DEFAULT 22,
            username TEXT NOT NULL,
            password TEXT,
            authType TEXT DEFAULT 'password',
            privateKeyPath TEXT,
            jumpServerId TEXT DEFAULT '',
            connectionOptions TEXT DEFAULT '{}',
            passphrase TEXT,
            createdAt TEXT,
            updatedAt TEXT,
            lastConnectTime TEXT
        )
    `, (err) => {
        if (err) console.error('❌ 创建 server_connect 表失败:', err.message);
        else console.log('✅ server_connect 表已就绪');
    });
    // 1.2.0: optional one-hop jump host (references another saved server).
    db.run(`ALTER TABLE server_connect ADD COLUMN jumpServerId TEXT DEFAULT ''`, (err) => {
        if (err && !/duplicate column/i.test(String(err.message || ''))) {
            console.warn('添加 server_connect.jumpServerId 失败:', err.message);
        }
    });
    // 1.2.0: forward-compatible JSON column for proxy/agent/known_hosts/forwarding/login script options.
    db.run(`ALTER TABLE server_connect ADD COLUMN connectionOptions TEXT DEFAULT '{}'`, (err) => {
        if (err && !/duplicate column/i.test(String(err.message || ''))) {
            console.warn('添加 server_connect.connectionOptions 失败:', err.message);
        }
    });

    // ============================================================
    // server_user
    // ============================================================
    db.run(`
        CREATE TABLE IF NOT EXISTS server_user (
            id TEXT PRIMARY KEY,
            uuid TEXT UNIQUE NOT NULL,
            remote_username TEXT NOT NULL,
            machine_id TEXT NOT NULL,
            hostname TEXT,
            home_dir TEXT,
            last_connect_id TEXT,
            last_login_at TEXT,
            login_count INTEGER DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(remote_username, machine_id, home_dir)
        )
    `, (err) => {
        if (err) console.error('❌ 创建 server_user 表失败:', err.message);
        else console.log('✅ server_user 表已就绪');
    });

    // ============================================================
    // server_user_slurm_preference
    // ============================================================
    db.run(`
        CREATE TABLE IF NOT EXISTS server_user_slurm_preference (
            id                TEXT PRIMARY KEY,
            server_user_uuid  TEXT NOT NULL UNIQUE,
            preferred_nodes   TEXT DEFAULT '',
            gpu_nodes         TEXT DEFAULT '',
            use_gpu_nodes     INTEGER DEFAULT 1,
            created_at        TEXT NOT NULL,
            updated_at        TEXT NOT NULL,
            FOREIGN KEY(server_user_uuid) REFERENCES server_user(uuid) ON DELETE CASCADE
        )
    `, (err) => {
        if (err) console.error('❌ 创建 server_user_slurm_preference 表失败:', err.message);
        else console.log('✅ server_user_slurm_preference 表已就绪');
    });

    // ============================================================
    // server_user_slurm_resource
    // ============================================================
    db.run(`
        CREATE TABLE IF NOT EXISTS server_user_slurm_resource (
            id                TEXT PRIMARY KEY,
            server_user_uuid  TEXT NOT NULL,
            resource_type     TEXT NOT NULL,
            partition         TEXT NOT NULL,
            nodes             TEXT NOT NULL,
            gpus_per_node     INTEGER DEFAULT 0,
            sort_order        INTEGER DEFAULT 0,
            created_at        TEXT NOT NULL,
            updated_at        TEXT NOT NULL,
            UNIQUE(server_user_uuid, resource_type, partition, nodes),
            FOREIGN KEY(server_user_uuid) REFERENCES server_user(uuid) ON DELETE CASCADE
        )
    `, (err) => {
        if (err) console.error('❌ 创建 server_user_slurm_resource 表失败:', err.message);
        else console.log('✅ server_user_slurm_resource 表已就绪');
    });
    db.run(`CREATE INDEX IF NOT EXISTS idx_server_user_slurm_resource_user
            ON server_user_slurm_resource(server_user_uuid, resource_type, sort_order)`,
        (err) => { if (err) console.warn('⚠️ idx_server_user_slurm_resource_user:', err.message); });

    // ============================================================
    // server_user_session
    // ============================================================
    db.run(`
        CREATE TABLE IF NOT EXISTS server_user_session (
            id                TEXT PRIMARY KEY,
            server_user_uuid  TEXT,
            server_connect_id TEXT,
            boot_id           TEXT,
            host              TEXT,
            remote_username   TEXT,
            connected_at      TEXT NOT NULL,
            disconnected_at   TEXT,
            status            TEXT NOT NULL,
            error             TEXT,
            created_at        TEXT NOT NULL,
            updated_at        TEXT NOT NULL
        )
    `, (err) => {
        if (err) console.error('❌ 创建 server_user_session 表失败:', err.message);
        else console.log('✅ server_user_session 表已就绪');
    });

    db.run(`CREATE INDEX IF NOT EXISTS idx_server_user_session_user
            ON server_user_session(server_user_uuid)`,
        (err) => { if (err) console.warn('⚠️ idx_server_user_session_user:', err.message); });

    db.run(`CREATE INDEX IF NOT EXISTS idx_server_user_session_boot
            ON server_user_session(boot_id)`,
        (err) => { if (err) console.warn('⚠️ idx_server_user_session_boot:', err.message); });

    db.run(`CREATE INDEX IF NOT EXISTS idx_server_user_session_connect
            ON server_user_session(server_connect_id)`,
        (err) => { if (err) console.warn('⚠️ idx_server_user_session_connect:', err.message); });

    db.run(`CREATE INDEX IF NOT EXISTS idx_server_user_session_connected_at
            ON server_user_session(connected_at DESC)`,
        (err) => { if (err) console.warn('⚠️ idx_server_user_session_connected_at:', err.message); });

    // ============================================================
    // command_history
    // ============================================================
    db.run(`
        CREATE TABLE IF NOT EXISTS command_history (
            id             TEXT PRIMARY KEY,
            session_id     TEXT,
            operation_type TEXT NOT NULL,
            operation_name TEXT NOT NULL,
            source_path    TEXT,
            target_path    TEXT,
            file_count     INTEGER DEFAULT 0,
            total_size     INTEGER DEFAULT 0,
            status         TEXT NOT NULL,
            message        TEXT,
            error          TEXT,
            started_at     TEXT NOT NULL,
            completed_at   TEXT,
            duration_ms    INTEGER,
            pid            INTEGER,
            exec_id        TEXT,
            command        TEXT,
            created_at     TEXT NOT NULL,
            updated_at     TEXT NOT NULL
        )
    `, (err) => {
        if (err) console.error('❌ 创建 command_history 表失败:', err.message);
        else console.log('✅ command_history 表已就绪');
    });

    db.run(`CREATE INDEX IF NOT EXISTS idx_command_history_session
            ON command_history(session_id)`,
        (err) => { if (err) console.warn('⚠️ idx_command_history_session:', err.message); });

    db.run(`CREATE INDEX IF NOT EXISTS idx_command_history_status
            ON command_history(status)`,
        (err) => { if (err) console.warn('⚠️ idx_command_history_status:', err.message); });

    db.run(`CREATE INDEX IF NOT EXISTS idx_command_history_created_at
            ON command_history(created_at DESC)`,
        (err) => { if (err) console.warn('⚠️ idx_command_history_created_at:', err.message); });

    db.run(`CREATE INDEX IF NOT EXISTS idx_command_history_op_type
            ON command_history(operation_type)`,
        (err) => { if (err) console.warn('⚠️ idx_command_history_op_type:', err.message); });

    // ============================================================
    // command_history2
    // ============================================================
    db.run(`
        CREATE TABLE IF NOT EXISTS command_history2 (
            id              TEXT PRIMARY KEY,
            session_id      TEXT,
            terminal_id     TEXT,
            display_id      TEXT,
            command         TEXT NOT NULL,
            cwd             TEXT,
            exit_code       INTEGER,
            remote_username TEXT,
            hostname        TEXT,
            started_at      TEXT,
            finished_at     TEXT,
            duration_ms     INTEGER,
            created_at      TEXT NOT NULL
        )
    `, (err) => {
        if (err) console.error('❌ 创建 command_history2 表失败:', err.message);
        else console.log('✅ command_history2 表已就绪');
    });

    db.run(`CREATE INDEX IF NOT EXISTS idx_command_history2_session
            ON command_history2(session_id)`,
        (err) => { if (err) console.warn('⚠️ idx_command_history2_session:', err.message); });

    db.run(`CREATE INDEX IF NOT EXISTS idx_command_history2_terminal
            ON command_history2(terminal_id)`,
        (err) => { if (err) console.warn('⚠️ idx_command_history2_terminal:', err.message); });

    db.run(`CREATE INDEX IF NOT EXISTS idx_command_history2_display
            ON command_history2(display_id)`,
        (err) => { if (err) console.warn('⚠️ idx_command_history2_display:', err.message); });

    db.run(`CREATE INDEX IF NOT EXISTS idx_command_history2_created
            ON command_history2(created_at DESC)`,
        (err) => { if (err) console.warn('⚠️ idx_command_history2_created:', err.message); });

    // ============================================================
    // transfer_task
    // ============================================================
    db.run(`
        CREATE TABLE IF NOT EXISTS transfer_task (
            id TEXT PRIMARY KEY,
            direction TEXT NOT NULL,
            source_path TEXT,
            target_path TEXT,
            server_connect_id TEXT,
            server_user_uuid TEXT,
            status TEXT NOT NULL,
            total_files INTEGER DEFAULT 0,
            total_size INTEGER DEFAULT 0,
            transferred_size INTEGER DEFAULT 0,
            conflict_action TEXT DEFAULT 'overwrite',
            verify_hash INTEGER DEFAULT 1,
            error TEXT,
            started_at TEXT,
            completed_at TEXT,
            hidden INTEGER DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
    `, (err) => {
        if (err) console.error('❌ 创建 transfer_task 表失败:', err.message);
        else console.log('✅ transfer_task 表已就绪');
    });

    // ============================================================
    // transfer_file
    // ============================================================
    db.run(`
        CREATE TABLE IF NOT EXISTS transfer_file (
            id TEXT PRIMARY KEY,
            task_id TEXT NOT NULL,
            entry_id TEXT,
            entry_name TEXT,
            entry_is_dir INTEGER DEFAULT 0,
            name TEXT NOT NULL,
            rel_path TEXT NOT NULL,
            source_path TEXT,
            target_path TEXT,
            part_path TEXT,
            is_directory INTEGER DEFAULT 0,
            size INTEGER DEFAULT 0,
            transferred_size INTEGER DEFAULT 0,
            source_hash TEXT,
            target_hash TEXT,
            hash_verified INTEGER DEFAULT 0,
            status TEXT NOT NULL,
            retry_count INTEGER DEFAULT 0,
            error TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
    `, (err) => {
        if (err) console.error('❌ 创建 transfer_file 表失败:', err.message);
        else console.log('✅ transfer_file 表已就绪');
    });

    db.run(`CREATE INDEX IF NOT EXISTS idx_transfer_file_task ON transfer_file(task_id)`,
        (err) => { if (err) console.warn('⚠️ idx_transfer_file_task:', err.message); });

    db.run(`CREATE INDEX IF NOT EXISTS idx_transfer_file_entry ON transfer_file(task_id, entry_id)`,
        (err) => { if (err) console.warn('⚠️ idx_transfer_file_entry:', err.message); });

    db.run(`CREATE INDEX IF NOT EXISTS idx_transfer_file_status ON transfer_file(task_id, status)`,
        (err) => { if (err) console.warn('⚠️ idx_transfer_file_status:', err.message); });

    db.run(`CREATE INDEX IF NOT EXISTS idx_transfer_task_status ON transfer_task(status)`,
        (err) => { if (err) console.warn('⚠️ idx_transfer_task_status:', err.message); });

    db.run(`CREATE INDEX IF NOT EXISTS idx_transfer_task_server ON transfer_task(server_connect_id)`,
        (err) => { if (err) console.warn('⚠️ idx_transfer_task_server:', err.message); });

    db.run(`CREATE INDEX IF NOT EXISTS idx_transfer_task_hidden ON transfer_task(hidden)`,
        (err) => { if (err) console.warn('⚠️ idx_transfer_task_hidden:', err.message); });

    // ============================================================
    // server_user_favorite
    // ============================================================
    db.run(`
        CREATE TABLE IF NOT EXISTS server_user_favorite (
            id                TEXT PRIMARY KEY,
            server_user_uuid  TEXT NOT NULL,
            path              TEXT NOT NULL,
            name              TEXT NOT NULL,
            sort_order        INTEGER DEFAULT 0,
            created_at        TEXT NOT NULL,
            updated_at        TEXT NOT NULL,
            UNIQUE(server_user_uuid, path)
        )
    `, (err) => {
        if (err) console.error('❌ 创建 server_user_favorite 表失败:', err.message);
        else console.log('✅ server_user_favorite 表已就绪');
    });

    db.run(`CREATE INDEX IF NOT EXISTS idx_server_user_favorite_user
            ON server_user_favorite(server_user_uuid)`,
        (err) => { if (err) console.warn('⚠️ idx_server_user_favorite_user:', err.message); });

    db.run(`CREATE INDEX IF NOT EXISTS idx_server_user_favorite_user_order
            ON server_user_favorite(server_user_uuid, sort_order)`,
        (err) => { if (err) console.warn('⚠️ idx_server_user_favorite_user_order:', err.message); });

    // ============================================================
    // code_file_content
    // ============================================================
    db.run(`
        CREATE TABLE IF NOT EXISTS code_file_content (
            id          TEXT PRIMARY KEY,
            hash        TEXT UNIQUE NOT NULL,
            content     TEXT NOT NULL,
            size        INTEGER DEFAULT 0,
            created_at  TEXT NOT NULL
        )
    `, (err) => {
        if (err) console.error('❌ 创建 code_file_content 表失败:', err.message);
        else console.log('✅ code_file_content 表已就绪');
    });

    // ============================================================
    // code_file_event
    // ============================================================
    db.run(`
        CREATE TABLE IF NOT EXISTS code_file_event (
            id                TEXT PRIMARY KEY,
            server_user_uuid  TEXT NOT NULL,
            file_path         TEXT NOT NULL,
            content_id        TEXT NOT NULL,
            hash              TEXT NOT NULL,
            size              INTEGER DEFAULT 0,
            source            TEXT DEFAULT 'save',
            label             TEXT DEFAULT '',
            created_at        TEXT NOT NULL
        )
    `, (err) => {
        if (err) console.error('❌ 创建 code_file_event 表失败:', err.message);
        else console.log('✅ code_file_event 表已就绪');
    });

    db.run(`CREATE INDEX IF NOT EXISTS idx_cfe_user_path_time
            ON code_file_event(server_user_uuid, file_path, created_at DESC)`,
        (err) => { if (err) console.warn('⚠️ idx_cfe_user_path_time:', err.message); });

    db.run(`CREATE INDEX IF NOT EXISTS idx_cfe_content
            ON code_file_event(content_id)`,
        (err) => { if (err) console.warn('⚠️ idx_cfe_content:', err.message); });

    // ============================================================
    // code_localfile_content
    // ============================================================
    db.run(`
        CREATE TABLE IF NOT EXISTS code_localfile_content (
            id          TEXT PRIMARY KEY,
            hash        TEXT UNIQUE NOT NULL,
            content     TEXT NOT NULL,
            size        INTEGER DEFAULT 0,
            created_at  TEXT NOT NULL
        )
    `, (err) => {
        if (err) console.error('❌ 创建 code_localfile_content 表失败:', err.message);
        else console.log('✅ code_localfile_content 表已就绪');
    });

    // ============================================================
    // code_localfile_event
    // ============================================================
    db.run(`
        CREATE TABLE IF NOT EXISTS code_localfile_event (
            id          TEXT PRIMARY KEY,
            file_path   TEXT NOT NULL,
            content_id  TEXT NOT NULL,
            hash        TEXT NOT NULL,
            size        INTEGER DEFAULT 0,
            source      TEXT DEFAULT 'save',
            label       TEXT DEFAULT '',
            created_at  TEXT NOT NULL
        )
    `, (err) => {
        if (err) console.error('❌ 创建 code_localfile_event 表失败:', err.message);
        else console.log('✅ code_localfile_event 表已就绪');
    });

    db.run(`CREATE INDEX IF NOT EXISTS idx_clfe_path_time
            ON code_localfile_event(file_path, created_at DESC)`,
        (err) => { if (err) console.warn('⚠️ idx_clfe_path_time:', err.message); });

    db.run(`CREATE INDEX IF NOT EXISTS idx_clfe_content
            ON code_localfile_event(content_id)`,
        (err) => { if (err) console.warn('⚠️ idx_clfe_content:', err.message); });

    // ============================================================
    // software_command
    db.run(`
        CREATE TABLE IF NOT EXISTS software_command (
            id              TEXT PRIMARY KEY,
            name            TEXT NOT NULL,
            command_type    TEXT DEFAULT 'software',
            category        TEXT DEFAULT '',
    
            -- 🔥 来源链三元组
            --   id              : 唯一 id（本行自己的）
            --   source_id       : 直接来源 id（从谁复制来的）
            --   root_source_id  : 根源来源 id（复制链的源头）
            source_id       TEXT,
            root_source_id  TEXT,
    
            content_json_simpletree TEXT DEFAULT '{}',
            content_json    TEXT NOT NULL,
            content_size    INTEGER DEFAULT 0,
            created_at      TEXT NOT NULL,
            updated_at      TEXT NOT NULL,

            -- 数据来源：new=新建，copy=拷贝，后续可扩展 official 等；暂不展示
            data_source     TEXT DEFAULT 'new'
        )
    `, (err) => {
        if (err) console.error('❌ 创建 software_command 表失败:', err.message);
        else console.log('✅ software_command 表已就绪');
    });

    db.run(`CREATE INDEX IF NOT EXISTS idx_software_command_type
            ON software_command(command_type)`,
        (err) => { if (err) console.warn('⚠️ idx_software_command_type:', err.message); });
    
    db.run(`CREATE INDEX IF NOT EXISTS idx_software_command_source
            ON software_command(source_id)`,
        (err) => { if (err) console.warn('⚠️ idx_software_command_source:', err.message); });
    
    db.run(`CREATE INDEX IF NOT EXISTS idx_software_command_root_source
            ON software_command(root_source_id)`,
        (err) => { if (err) console.warn('⚠️ idx_software_command_root_source:', err.message); });
    db.run(`CREATE INDEX IF NOT EXISTS idx_sc_category ON software_command(category)`,
        (err) => { if (err) console.warn('⚠️ idx_sc_category:', err.message); });
    db.run(`CREATE INDEX IF NOT EXISTS idx_sc_updated  ON software_command(updated_at DESC)`,
        (err) => { if (err) console.warn('⚠️ idx_sc_updated:', err.message); });
    db.run(`CREATE INDEX IF NOT EXISTS idx_sc_root_src ON software_command(root_source_id)`,
        (err) => { if (err) console.warn('⚠️ idx_sc_root_src:', err.message); });
    db.run(`CREATE INDEX IF NOT EXISTS idx_sc_src      ON software_command(source_id)`,
        (err) => { if (err) console.warn('⚠️ idx_sc_src:', err.message); });

    // ============================================================
    // software_interface：本机软件接口
    // ============================================================
    db.run(`
        CREATE TABLE IF NOT EXISTS software_interface (
            id                  TEXT PRIMARY KEY,
            user_uuid           TEXT DEFAULT '',
            name                TEXT NOT NULL,
            address             TEXT DEFAULT '',
            note                TEXT DEFAULT '',
            activation_type     TEXT DEFAULT 'local',
            activation_config   TEXT DEFAULT '{}',
            version             TEXT DEFAULT '',
            version_source      TEXT DEFAULT 'manual',
            check_mode          TEXT DEFAULT 'manual',
            check_method        TEXT DEFAULT 'command',
            check_config        TEXT DEFAULT '{}',
            check_timeout_ms    INTEGER DEFAULT 8000,
            check_status        TEXT DEFAULT 'unknown',
            check_message       TEXT DEFAULT '',
            check_target        TEXT DEFAULT '',
            help_commands       TEXT DEFAULT '[]',
            help_contents       TEXT DEFAULT '{}',
            last_checked_at     TEXT,
            created_at          TEXT NOT NULL,
            updated_at          TEXT NOT NULL
        )
    `, (err) => {
        if (err) console.error('❌ 创建 software_interface 表失败:', err.message);
        else console.log('✅ software_interface 表已就绪');
    });

    db.run(`CREATE INDEX IF NOT EXISTS idx_software_interface_name
            ON software_interface(name)`,
        (err) => { if (err) console.warn('⚠️ idx_software_interface_name:', err.message); });

    db.run(`CREATE INDEX IF NOT EXISTS idx_software_interface_user
            ON software_interface(user_uuid)`,
        (err) => { if (err) console.warn('⚠️ idx_software_interface_user:', err.message); });

    db.run(`CREATE INDEX IF NOT EXISTS idx_software_interface_status
            ON software_interface(check_status)`,
        (err) => { if (err) console.warn('⚠️ idx_software_interface_status:', err.message); });

    // ============================================================
    // software_run：运行作业
    // ============================================================
    db.run(`
        CREATE TABLE IF NOT EXISTS software_run (
            id                  TEXT PRIMARY KEY,
            user_uuid           TEXT DEFAULT '',
            name                TEXT NOT NULL,
            status              TEXT DEFAULT 'pending',
            command_flow_id     TEXT DEFAULT '',
            command_flow_name   TEXT DEFAULT '',
            config              TEXT DEFAULT '{}',
            result              TEXT DEFAULT '',
            error_message       TEXT DEFAULT '',
            started_at          TEXT,
            finished_at         TEXT,
            created_at          TEXT NOT NULL,
            updated_at          TEXT NOT NULL
        )
    `, (err) => {
        if (err) console.error('❌ 创建 software_run 表失败:', err.message);
        else console.log('✅ software_run 表已就绪');
    });

    db.run(`CREATE INDEX IF NOT EXISTS idx_software_run_user
            ON software_run(user_uuid)`,
        (err) => { if (err) console.warn('⚠️ idx_software_run_user:', err.message); });

    db.run(`CREATE INDEX IF NOT EXISTS idx_software_run_status
            ON software_run(status)`,
        (err) => { if (err) console.warn('⚠️ idx_software_run_status:', err.message); });

    // ============================================================
    // software_envpath：用户追加的环境路径（conda/module/docker...）
    // ============================================================
    db.run(`
        CREATE TABLE IF NOT EXISTS software_envpath (
            id          TEXT PRIMARY KEY,
            user_uuid   TEXT NOT NULL,
            source      TEXT NOT NULL,
            path        TEXT NOT NULL,
            created_at  TEXT NOT NULL,
            updated_at  TEXT NOT NULL,
            UNIQUE(user_uuid, source, path)
        )
    `, (err) => {
        if (err) console.error('❌ 创建 software_envpath 表失败:', err.message);
        else console.log('✅ software_envpath 表已就绪');
    });

    db.run(`CREATE INDEX IF NOT EXISTS idx_software_envpath_user_source
            ON software_envpath(user_uuid, source)`,
        (err) => { if (err) console.warn('⚠️ idx_software_envpath_user_source:', err.message); });

    // ============================================================
    // software_engine_probe：按 用户 + 连接 + 引擎 缓存引擎探测结果
    // 只在首次打开或手动刷新时探测，其余时候读缓存。
    // ============================================================
    db.run(`
        CREATE TABLE IF NOT EXISTS software_engine_probe (
            id          TEXT PRIMARY KEY,
            user_uuid   TEXT NOT NULL,
            connect_id  TEXT NOT NULL DEFAULT '',
            engine      TEXT NOT NULL,
            found       INTEGER NOT NULL DEFAULT 0,
            target      TEXT DEFAULT '',
            message     TEXT DEFAULT '',
            checked_at  TEXT NOT NULL,
            updated_at  TEXT NOT NULL,
            UNIQUE(user_uuid, connect_id, engine)
        )
    `, (err) => {
        if (err) console.error('❌ 创建 software_engine_probe 表失败:', err.message);
        else console.log('✅ software_engine_probe 表已就绪');
    });

    db.run(`CREATE INDEX IF NOT EXISTS idx_software_engine_probe_user_conn
            ON software_engine_probe(user_uuid, connect_id)`,
        (err) => { if (err) console.warn('⚠️ idx_software_engine_probe_user_conn:', err.message); });

    // ============================================================
    // software_source_cache：按 用户 + 连接 + 来源 缓存软件扫描结果
    // 首次扫描后落库，后续打开直接读缓存；刷新时重新扫描并覆盖。
    // ============================================================
    db.run(`
        CREATE TABLE IF NOT EXISTS software_source_cache (
            id          TEXT PRIMARY KEY,
            user_uuid   TEXT NOT NULL,
            connect_id  TEXT NOT NULL DEFAULT '',
            source      TEXT NOT NULL,
            payload     TEXT NOT NULL,
            checked_at  TEXT NOT NULL,
            updated_at  TEXT NOT NULL,
            UNIQUE(user_uuid, connect_id, source)
        )
    `, (err) => {
        if (err) console.error('❌ 创建 software_source_cache 表失败:', err.message);
        else console.log('✅ software_source_cache 表已就绪');
    });

    db.run(`CREATE INDEX IF NOT EXISTS idx_software_source_cache_user_conn
            ON software_source_cache(user_uuid, connect_id)`,
        (err) => { if (err) console.warn('⚠️ idx_software_source_cache_user_conn:', err.message); });
}

export function getLastConnectTime(serverId) {
    return new Promise((resolve, reject) => {
        if (!db) {
            reject(new Error('数据库未初始化'));
            return;
        }
        db.get(
            'SELECT lastConnectTime FROM server_connect WHERE id = ?',
            [serverId],
            (err, row) => {
                if (err) reject(err);
                else resolve(row ? row.lastConnectTime : null);
            }
        );
    });
}

export function initDatabase() {
    const userDataPath = app.getPath('userData');
    const defaultDbPath = getDefaultDbPath();
    const userDbPath = path.join(userDataPath, 'bioslurm.db');

    if (!fs.existsSync(userDataPath)) {
        fs.mkdirSync(userDataPath, { recursive: true });
    }

    let actualDbPath = getDbPathFromConfig();

    if (!actualDbPath) {
        actualDbPath = userDbPath;
        console.log('📂 使用默认路径:', actualDbPath);

        if (!fs.existsSync(actualDbPath) && fs.existsSync(defaultDbPath)) {
            fs.copyFileSync(defaultDbPath, actualDbPath);
            console.log('📋 从默认数据库复制到:', actualDbPath);
        }

        setDbPathInConfig(actualDbPath);
    } else {
        console.log('📂 使用 config.json 记录的路径:', actualDbPath);
    }

    // 共享库 / 新 profile 第一次启动时，目录和文件可能都还不存在
    try {
        fs.mkdirSync(path.dirname(actualDbPath), { recursive: true });
    } catch (_) {}

    db = new sqlite3.Database(actualDbPath, (err) => {
        if (err) console.error('❌ 数据库打开失败:', err.message);
        else console.log('✅ 数据库连接成功:', actualDbPath);
    });

    // 多个实例共用一个 SQLite 文件：
    // - WAL 允许多读一写，写与写排队
    // - busy_timeout 让第二个写在锁上等一会儿，而不是立刻报 database is locked
    try {
        db.configure('busyTimeout', 5000);
        db.run('PRAGMA journal_mode = WAL');
        db.run('PRAGMA synchronous = NORMAL');
    } catch (e) {
        console.warn('⚠️ 设置 SQLite 多实例参数失败:', e.message);
    }

    createTables(db);
    return db;
}

export function getDb() {
    return db;
}

export function closeDb() {
    if (db) {
        db.close((err) => {
            if (err) console.error('关闭数据库失败:', err.message);
        });
        db = null;
    }
}

export function reopenDb(newPath) {
    closeDb();
    try {
        fs.mkdirSync(path.dirname(newPath), { recursive: true });
    } catch (_) {}
    db = new sqlite3.Database(newPath);
    try {
        db.configure('busyTimeout', 5000);
        db.run('PRAGMA journal_mode = WAL');
        db.run('PRAGMA synchronous = NORMAL');
    } catch (e) {
        console.warn('⚠️ 设置 SQLite 多实例参数失败:', e.message);
    }
    createTables(db);
    return db;
}
