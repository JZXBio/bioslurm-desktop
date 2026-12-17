// electron/services/database/repositories/ServerConnectRepository.js
import { getDb } from '../connection.js';
import {
    decryptSecret,
    encryptSecret,
    isEncryptionAvailable,
} from '../../security/credentialStore.js';
import {
    parseStoredConnectionOptions,
    prepareStoredConnectionOptions,
    sanitizeStoredConnectionOptions,
} from '../../ssh/connection/connectionOptions.js';

function getNowUTC() {
    return new Date().toISOString();
}

function all(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => err ? reject(new Error(err.message)) : resolve(rows));
    });
}

function run(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) reject(new Error(err.message));
            else resolve(this.changes || 0);
        });
    });
}

// Never send stored secrets to the renderer. The UI only needs to know
// whether a credential exists so it can show "已保存密码".
const PUBLIC_SELECT = `
    SELECT
        id, name, host, port, username, authType, privateKeyPath, jumpServerId, connectionOptions,
        createdAt, updatedAt, lastConnectTime,
        CASE WHEN password IS NOT NULL AND password <> '' THEN 1 ELSE 0 END AS hasPassword,
        CASE WHEN passphrase IS NOT NULL AND passphrase <> '' THEN 1 ELSE 0 END AS hasPassphrase
    FROM server_connect
`;

export function getAllServers() {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        db.all(`${PUBLIC_SELECT} ORDER BY name`, (err, rows) => {
            if (err) return reject(new Error(err.message));
            resolve((rows || []).map((row) => {
                const { options, hasProxyPassword } = sanitizeStoredConnectionOptions(row.connectionOptions);
                return {
                    ...row,
                    connectionOptions: options,
                    hasProxyPassword,
                    hasPassword: Boolean(row.hasPassword),
                    hasPassphrase: Boolean(row.hasPassphrase),
                };
            }));
        });
    });
}

// Main-process only: used by SSH connection and credential migration.
export function getServerWithSecrets(id) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        db.get('SELECT * FROM server_connect WHERE id = ?', [id], (err, row) => {
            if (err) return reject(new Error(err.message));
            resolve(row || null);
        });
    });
}

export function addServer(server) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        let password;
        let passphrase;
        let connectionOptions;
        try {
            password = encryptSecret(server.password || '');
            passphrase = encryptSecret(server.passphrase || '');
            connectionOptions = JSON.stringify(prepareStoredConnectionOptions({
                incoming: server.connectionOptions || {},
                existingStored: null,
                encryptSecret,
            }));
        } catch (error) {
            return reject(error);
        }

        const id = `connect_${Date.now()}`;
        const now = getNowUTC();
        db.run(`
            INSERT INTO server_connect
            (id, name, host, port, username, password, authType, privateKeyPath, jumpServerId, connectionOptions, passphrase, createdAt, updatedAt)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            id,
            server.name || '新站点',
            server.host || '',
            server.port || 22,
            server.username || '',
            password,
            server.authType || 'password',
            server.privateKeyPath || '',
            server.jumpServerId || '',
            connectionOptions,
            passphrase,
            now,
            now,
        ], (err) => {
            if (err) reject(new Error(err.message));
            else resolve(id);
        });
    });
}

export async function updateServer(id, updates) {
    const db = getDb();
    if (!db) throw new Error('数据库未初始化');

    const fields = [];
    const values = [];
    const add = (column, value) => {
        fields.push(`${column} = ?`);
        values.push(value);
    };

    // Never accept arbitrary column names from the renderer.
    const allowed = ['name', 'host', 'port', 'username', 'authType', 'privateKeyPath', 'jumpServerId'];
    for (const key of allowed) {
        if (Object.prototype.hasOwnProperty.call(updates, key)) {
            add(key, updates[key]);
        }
    }

    const hasOwn = (key) => Object.prototype.hasOwnProperty.call(updates, key);
    const touchesOptions = hasOwn('connectionOptions') || Boolean(updates.clearProxyPassword);
    let existingRow = null;
    if (touchesOptions) {
        existingRow = await getServerWithSecrets(id);
        if (!existingRow) throw new Error('服务器不存在');
    }

    if (updates.clearPassword) {
        add('password', '');
    } else if (updates.password) {
        // An empty password means "keep the saved one"; only an
        // explicit clearPassword request removes it.
        add('password', encryptSecret(updates.password));
    }

    if (updates.clearPassphrase) {
        add('passphrase', '');
    } else if (updates.passphrase) {
        add('passphrase', encryptSecret(updates.passphrase));
    }

    if (touchesOptions) {
        const existingStored = existingRow?.connectionOptions ?? '{}';
        const incoming = hasOwn('connectionOptions')
            ? updates.connectionOptions
            : parseStoredConnectionOptions(existingStored);
        const stored = prepareStoredConnectionOptions({
            incoming,
            existingStored,
            encryptSecret,
            clearProxyPassword: Boolean(updates.clearProxyPassword),
        });
        add('connectionOptions', JSON.stringify(stored));
    }

    if (fields.length === 0) return 0;

    values.push(getNowUTC());
    values.push(id);
    await run(db, `UPDATE server_connect SET ${fields.join(', ')}, updatedAt = ? WHERE id = ?`, values);
    return undefined;
}

export function duplicateServer(id, overrides = {}) {
    return new Promise((resolve, reject) => {
        getServerWithSecrets(id).then((row) => {
            if (!row) return reject(new Error('服务器不存在'));
            const db = getDb();
            if (!db) return reject(new Error('数据库未初始化'));
            const newId = `connect_${Date.now()}`;
            const now = getNowUTC();
            db.run(`
                INSERT INTO server_connect
                (id, name, host, port, username, password, authType, privateKeyPath, jumpServerId, connectionOptions, passphrase, createdAt, updatedAt)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
                newId,
                overrides.name || `${row.name || '新站点'} - 副本`,
                row.host || '',
                row.port || 22,
                row.username || '',
                row.password || '',
                row.authType || 'password',
                row.privateKeyPath || '',
                row.jumpServerId || '',
                row.connectionOptions || '{}',
                row.passphrase || '',
                now,
                now,
            ], (err) => {
                if (err) reject(new Error(err.message));
                else resolve(newId);
            });
        }).catch(reject);
    });
}

export function deleteServer(id) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        db.run('DELETE FROM server_connect WHERE id = ?', [id], (err) => {
            if (err) reject(new Error(err.message));
            else resolve();
        });
    });
}

// Encrypt legacy plaintext rows once, in place. SafeStorage is available after
// app.whenReady(), so call this from the main process after database init.
export async function migrateServerCredentials() {
    const db = getDb();
    if (!db) return { migrated: 0, reason: 'db-not-ready' };
    if (!isEncryptionAvailable()) {
        console.warn('[credentials] safeStorage 不可用，跳过旧密码迁移；已保存的旧密码暂按明文读取');
        return { migrated: 0, reason: 'encryption-unavailable' };
    }

    const rows = await all(db, 'SELECT id, password, passphrase FROM server_connect');
    let migrated = 0;
    for (const row of rows || []) {
        const fields = [];
        const values = [];

        for (const [column, label] of [['password', 'SSH 密码'], ['passphrase', '私钥密码']]) {
            const stored = row[column];
            if (!stored || String(stored).startsWith('enc:v2:')) continue;
            if (process.platform !== 'win32' && String(stored).startsWith('enc:v1:')) continue;
            try {
                // Converts both legacy plaintext and profile-bound enc:v1 rows
                // to the shared DPAPI+AES format. A v1 row written by another
                // profile cannot be read here; leave it for re-entry.
                const plain = decryptSecret(stored, label);
                fields.push(`${column} = ?`);
                values.push(encryptSecret(plain));
            } catch (error) {
                console.warn(`[credentials] 无法迁移 ${row.id}.${column}: ${error.message}`);
            }
        }

        if (!fields.length) continue;
        values.push(row.id);
        try {
            await run(db, `UPDATE server_connect SET ${fields.join(', ')} WHERE id = ?`, values);
            migrated += 1;
        } catch (error) {
            console.warn(`[credentials] 迁移 ${row.id} 失败:`, error.message);
        }
    }
    if (migrated) console.log(`[credentials] 已加密 ${migrated} 条服务器凭据`);
    return { migrated };
}
