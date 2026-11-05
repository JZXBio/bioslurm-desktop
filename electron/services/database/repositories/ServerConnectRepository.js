// electron/services/database/repositories/ServerConnectRepository.js
import { getDb } from '../connection.js';

function getNowUTC() {
    return new Date().toISOString();
}

export function getAllServers() {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) {
            reject(new Error('数据库未初始化'));
            return;
        }
        db.all('SELECT * FROM server_connect ORDER BY name', (err, rows) => {
            if (err) {
                reject(new Error(err.message));
            } else {
                resolve(rows);
            }
        });
    });
}

export function addServer(server) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) {
            reject(new Error('数据库未初始化'));
            return;
        }
        // 🔥 修改这里：添加 connect_ 前缀
        const id = `connect_${Date.now()}`;
        const now = getNowUTC();
        db.run(`
            INSERT INTO server_connect 
            (id, name, host, port, username, password, authType, privateKeyPath, passphrase, createdAt, updatedAt)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            id,
            server.name || '新站点',
            server.host || '',
            server.port || 22,
            server.username || '',
            server.password || '',
            server.authType || 'password',
            server.privateKeyPath || '',
            server.passphrase || '',
            now,
            now,
        ], (err) => {
            if (err) {
                reject(new Error(err.message));
            } else {
                resolve(id);
            }
        });
    });
}

export function updateServer(id, updates) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) {
            reject(new Error('数据库未初始化'));
            return;
        }
        const fields = [];
        const values = [];
        for (const [key, value] of Object.entries(updates)) {
            fields.push(`${key} = ?`);
            values.push(value);
        }
        values.push(getNowUTC());
        values.push(id);

        db.run(`
            UPDATE server_connect SET ${fields.join(', ')}, updatedAt = ? WHERE id = ?
        `, values, (err) => {
            if (err) {
                reject(new Error(err.message));
            } else {
                resolve();
            }
        });
    });
}

export function deleteServer(id) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) {
            reject(new Error('数据库未初始化'));
            return;
        }
        db.run('DELETE FROM server_connect WHERE id = ?', [id], (err) => {
            if (err) {
                reject(new Error(err.message));
            } else {
                resolve();
            }
        });
    });
}