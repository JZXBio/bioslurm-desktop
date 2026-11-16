// electron/services/database/repositories/SoftwareInterfaceRepository.js
import { getDb } from '../connection.js';

function now() { return new Date().toISOString(); }
function genId() { return `swif_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`; }

function safeJson(text, fallback) {
    try { return text ? JSON.parse(text) : fallback; } catch { return fallback; }
}

function normalizeHelpCommands(value) {
    const list = Array.isArray(value) ? value : [];
    return Array.from(new Set(list.map((item) => String(item ?? '').trim()).filter(Boolean)));
}

function normalizeHelpContents(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const result = {};
    for (const [key, entry] of Object.entries(value)) {
        const command = String(key || '').trim();
        if (!command) continue;
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
            result[command] = {
                content: String(entry.content ?? ''),
                format: String(entry.format || 'text'),
                updated_at: entry.updated_at || '',
            };
        } else {
            result[command] = { content: String(entry ?? ''), format: 'text', updated_at: '' };
        }
    }
    return result;
}

function rowToRecord(row) {
    if (!row) return null;
    const checkConfig = safeJson(row.check_config, {});
    const directHelp = normalizeHelpCommands(safeJson(row.help_commands, []));
    const helpCommands = directHelp.length
        ? directHelp
        : normalizeHelpCommands(checkConfig.help_commands || []);
    return {
        ...row,
        activation_config: safeJson(row.activation_config, {}),
        check_config: checkConfig,
        help_commands: helpCommands,
        help_contents: normalizeHelpContents(safeJson(row.help_contents, {})),
    };
}

function run(sql, params = []) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) { reject(new Error('数据库未初始化')); return; }
        db.run(sql, params, function onDone(err) {
            if (err) reject(err);
            else resolve({ changes: this.changes, lastID: this.lastID });
        });
    });
}

function all(sql, params = []) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) { reject(new Error('数据库未初始化')); return; }
        db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
    });
}

function get(sql, params = []) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) { reject(new Error('数据库未初始化')); return; }
        db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
    });
}

export async function listSoftwareInterfaces(search = '', userUuid = '') {
    const kw = String(search || '').trim();
    const rows = kw
        ? await all(
            `SELECT * FROM software_interface
             WHERE user_uuid = ? AND (name LIKE ? OR address LIKE ? OR note LIKE ?)
             ORDER BY updated_at DESC`,
            [userUuid, `%${kw}%`, `%${kw}%`, `%${kw}%`]
        )
        : await all(
            'SELECT * FROM software_interface WHERE user_uuid = ? ORDER BY updated_at DESC',
            [userUuid]
        );
    return rows.map(rowToRecord);
}

export async function getSoftwareInterface(id) {
    return rowToRecord(await get('SELECT * FROM software_interface WHERE id = ?', [id]));
}

export async function saveSoftwareInterface(data = {}) {
    const id = data.id || genId();
    const existing = await getSoftwareInterface(id);
    const ts = now();
    const checkConfig = {
        ...(existing?.check_config || {}),
        ...(data.check_config && typeof data.check_config === 'object' ? data.check_config : {}),
    };
    const helpCommands = normalizeHelpCommands(
        (data.check_config && Object.prototype.hasOwnProperty.call(data.check_config, 'help_commands'))
            ? data.check_config.help_commands
            : (data.help_commands !== undefined ? data.help_commands : existing?.help_commands || [])
    );
    checkConfig.help_commands = helpCommands;
    const helpContents = normalizeHelpContents(
        data.help_contents !== undefined ? data.help_contents : existing?.help_contents || {}
    );
    for (const key of Object.keys(helpContents)) {
        if (!helpCommands.includes(key)) delete helpContents[key];
    }
    const record = {
        id,
        user_uuid: String(data.user_uuid ?? existing?.user_uuid ?? ''),
        name: String(data.name || '').trim(),
        address: String(data.address || '').trim(),
        note: String(data.note || ''),
        activation_type: String(data.activation_type || 'local'),
        activation_config: JSON.stringify(data.activation_config || {}),
        version: String(data.version || ''),
        version_source: String(data.version_source || 'manual'),
        check_mode: String(data.check_mode || 'manual'),
        check_method: String(data.check_method || 'command'),
        check_config: JSON.stringify(checkConfig),
        check_timeout_ms: Number.isFinite(Number(data.check_timeout_ms)) ? Number(data.check_timeout_ms) : 8000,
        check_status: data.check_status ?? existing?.check_status ?? 'unknown',
        check_message: data.check_message ?? existing?.check_message ?? '',
        check_target: data.check_target ?? existing?.check_target ?? '',
        help_commands: JSON.stringify(helpCommands),
        help_contents: JSON.stringify(helpContents),
        last_checked_at: data.last_checked_at ?? existing?.last_checked_at ?? null,
        created_at: existing?.created_at || ts,
        updated_at: ts,
    };
    if (!record.name) throw new Error('软件名称不能为空');

    if (existing) {
        await run(
            `UPDATE software_interface SET
                user_uuid=?, name=?, address=?, note=?, activation_type=?, activation_config=?,
                version=?, version_source=?, check_mode=?, check_method=?, check_config=?,
                check_timeout_ms=?, check_status=?, check_message=?, check_target=?,
                help_commands=?, help_contents=?, last_checked_at=?, updated_at=?
             WHERE id=?`,
            [record.user_uuid, record.name, record.address, record.note, record.activation_type,
                record.activation_config, record.version, record.version_source,
                record.check_mode, record.check_method, record.check_config,
                record.check_timeout_ms, record.check_status, record.check_message,
                record.check_target, record.help_commands, record.help_contents,
                record.last_checked_at, record.updated_at, id]
        );
    } else {
        await run(
            `INSERT INTO software_interface
                (id,user_uuid,name,address,note,activation_type,activation_config,version,version_source,
                 check_mode,check_method,check_config,check_timeout_ms,check_status,check_message,check_target,
                 help_commands,help_contents,last_checked_at,created_at,updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            [record.id, record.user_uuid, record.name, record.address, record.note, record.activation_type,
                record.activation_config, record.version, record.version_source,
                record.check_mode, record.check_method, record.check_config,
                record.check_timeout_ms, record.check_status, record.check_message,
                record.check_target, record.help_commands, record.help_contents,
                record.last_checked_at, record.created_at, record.updated_at]
        );
    }
    return getSoftwareInterface(id);
}

export async function deleteSoftwareInterface(id) {
    await run('DELETE FROM software_interface WHERE id = ?', [id]);
    return { success: true };
}

export async function updateSoftwareInterfaceHelpCommands(id, commands = []) {
    const existing = await getSoftwareInterface(id);
    if (!existing) throw new Error('软件接口不存在');
    const helpCommands = normalizeHelpCommands(commands);
    const previous = normalizeHelpContents(existing.help_contents || {});
    const helpContents = {};
    for (const command of helpCommands) {
        helpContents[command] = previous[command] || { content: '', format: 'text', updated_at: '' };
    }
    const checkConfig = { ...(existing.check_config || {}), help_commands: helpCommands };
    await run(
        `UPDATE software_interface SET help_commands=?, help_contents=?, check_config=?, updated_at=? WHERE id=?`,
        [JSON.stringify(helpCommands), JSON.stringify(helpContents), JSON.stringify(checkConfig), now(), id]
    );
    return getSoftwareInterface(id);
}

export async function getSoftwareInterfaceHelpContent(id, command) {
    const existing = await getSoftwareInterface(id);
    if (!existing) return null;
    const entry = existing.help_contents?.[String(command ?? '')];
    if (!entry) return null;
    return {
        help_command: String(command ?? ''),
        help_content: String(entry.content ?? ''),
        format: String(entry.format || 'text'),
        updated_at: entry.updated_at || '',
    };
}

export async function saveSoftwareInterfaceHelpContent(id, command, content, format = 'text') {
    const existing = await getSoftwareInterface(id);
    if (!existing) throw new Error('软件接口不存在');
    const key = String(command ?? '');
    const helpContents = { ...(existing.help_contents || {}) };
    helpContents[key] = {
        content: String(content ?? ''),
        format: String(format || 'text'),
        updated_at: now(),
    };
    const helpCommands = normalizeHelpCommands([...(existing.help_commands || []), key]);
    const checkConfig = { ...(existing.check_config || {}), help_commands: helpCommands };
    await run(
        `UPDATE software_interface SET help_commands=?, help_contents=?, check_config=?, updated_at=? WHERE id=?`,
        [JSON.stringify(helpCommands), JSON.stringify(helpContents), JSON.stringify(checkConfig), now(), id]
    );
    return getSoftwareInterface(id);
}

export async function updateSoftwareInterfaceCheck(id, patch = {}) {
    const existing = await getSoftwareInterface(id);
    if (!existing) throw new Error('软件接口不存在');
    await run(
        `UPDATE software_interface SET
            version=?, check_status=?, check_message=?, check_target=?, last_checked_at=?, updated_at=?
         WHERE id=?`,
        [
            patch.version != null ? String(patch.version) : existing.version,
            patch.check_status || existing.check_status || 'unknown',
            patch.check_message != null ? String(patch.check_message) : existing.check_message,
            patch.check_target != null ? String(patch.check_target) : existing.check_target,
            patch.last_checked_at || now(),
            now(),
            id,
        ]
    );
    return getSoftwareInterface(id);
}
