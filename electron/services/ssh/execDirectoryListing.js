// Helpers for listing a remote directory over SSH exec when SFTP is unavailable.
// The SFTP path stays the primary implementation; these helpers only provide a
// fallback so degraded (EXEC) connections can still browse directories.

export const EXEC_LIST_TIMEOUT_MS = 30000;

export function quoteShellPath(value) {
    return `'${String(value ?? '').replace(/'/g, `'\\''`)}'`;
}

// Python is available on most cluster login nodes and gives us reliable
// NUL-safe handling of arbitrary filenames, symlinks, owner/group names and
// permission bits. The script prints a single JSON object on stdout.
export const PYTHON_LIST_SCRIPT = [
    'import os',
    'import sys',
    'import json',
    'import stat',
    'import time',
    '',
    'try:',
    '    import pwd',
    'except Exception:',
    '    pwd = None',
    '',
    'try:',
    '    import grp',
    'except Exception:',
    '    grp = None',
    '',
    'def user_name(uid):',
    '    if pwd is not None:',
    '        try:',
    '            return pwd.getpwuid(uid).pw_name',
    '        except Exception:',
    '            pass',
    '    return str(uid)',
    '',
    'def group_name(gid):',
    '    if grp is not None:',
    '        try:',
    '            return grp.getgrgid(gid).gr_name',
    '        except Exception:',
    '            pass',
    '    return str(gid)',
    '',
    'def main():',
    '    if len(sys.argv) < 2:',
    '        sys.stdout.write(json.dumps({"ok": False, "error": "missing path"}))',
    '        return',
    '    path = sys.argv[1]',
    '    try:',
    '        entries = list(os.scandir(path))',
    '    except Exception as exc:',
    '        sys.stdout.write(json.dumps({"ok": False, "error": str(exc)}))',
    '        return',
    '    files = []',
    '    for entry in entries:',
    '        try:',
    '            st = entry.stat(follow_symlinks=False)',
    '            is_link = stat.S_ISLNK(st.st_mode)',
    '            is_dir = stat.S_ISDIR(st.st_mode)',
    '            is_file = stat.S_ISREG(st.st_mode)',
    '            is_char = stat.S_ISCHR(st.st_mode)',
    '            is_block = stat.S_ISBLK(st.st_mode)',
    '            link_target = ""',
    '            link_broken = False',
    '            link_target_is_dir = False',
    '            link_target_size = 0',
    '            real_target_path = ""',
    '            if is_link:',
    '                try:',
    '                    link_target = os.readlink(entry.path)',
    '                except Exception:',
    '                    pass',
    '                try:',
    '                    target_stat = os.stat(entry.path)',
    '                    link_target_is_dir = stat.S_ISDIR(target_stat.st_mode)',
    '                    link_target_size = int(target_stat.st_size or 0)',
    '                    real_target_path = os.path.realpath(entry.path)',
    '                except Exception:',
    '                    link_broken = True',
    '            files.append({',
    '                "name": entry.name,',
    '                "isDirectory": bool(is_dir or link_target_is_dir),',
    '                "isFile": bool(is_file),',
    '                "isLink": bool(is_link),',
    '                "isSymlinkToDirectory": bool(is_link and link_target_is_dir),',
    '                "linkTarget": link_target,',
    '                "linkBroken": bool(link_broken),',
    '                "linkTargetIsDirectory": bool(link_target_is_dir),',
    '                "linkTargetSize": int(link_target_size or 0),',
    '                "realTargetPath": real_target_path,',
    '                "nlink": int(getattr(st, "st_nlink", 1) or 1),',
    '                "isCharDevice": bool(is_char),',
    '                "isBlockDevice": bool(is_block),',
    '                "size": int(link_target_size if link_target_is_dir else (link_target_size or st.st_size or 0)),',
    '                "permissions": stat.filemode(st.st_mode),',
    '                "owner": user_name(st.st_uid),',
    '                "group": group_name(st.st_gid),',
    '                "modifyTime": time.strftime("%Y/%m/%d %H:%M:%S", time.localtime(st.st_mtime)),',
    '            })',
    '        except Exception:',
    '            continue',
    '    sys.stdout.write(json.dumps({"ok": True, "files": files}))',
    '',
    'main()',
].join('\n');

export function buildPythonListCommand(path) {
    return `python3 - ${quoteShellPath(path)}`;
}

export function buildFindListCommand(path) {
    // GNU find -printf: type, target type, mode, owner, group, size, mtime,
    // symlink target, basename. Every field is NUL terminated so arbitrary
    // characters (spaces, tabs, newlines) in names and targets are preserved.
    return `LC_ALL=C find ${quoteShellPath(path)} -mindepth 1 -maxdepth 1 -printf '%y\\0%Y\\0%m\\0%u\\0%g\\0%s\\0%T@\\0%l\\0%f\\0'`;
}

export function parsePythonListOutput(stdout) {
    const text = String(stdout || '').trim();
    if (!text) return { ok: false, error: 'python3 未返回内容' };
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end < start) return { ok: false, error: 'python3 返回内容不是 JSON' };
    try {
        const data = JSON.parse(text.slice(start, end + 1));
        if (!data || data.ok !== true) {
            return { ok: false, error: data?.error || 'python3 列目录失败' };
        }
        if (!Array.isArray(data.files)) return { ok: false, error: 'python3 返回的文件列表无效' };
        return { ok: true, files: data.files };
    } catch (error) {
        return { ok: false, error: `python3 输出解析失败: ${error.message}` };
    }
}

function permissionsFromMode(modeText, type) {
    const typeChar = type === 'd' ? 'd'
        : type === 'l' ? 'l'
            : type === 'c' ? 'c'
                : type === 'b' ? 'b'
                    : type === 'p' ? 'p'
                        : type === 's' ? 's'
                            : '-';
    const mode = parseInt(String(modeText || ''), 8) & 0o777;
    const r = (mode & 0o400) ? 'r' : '-';
    const w = (mode & 0o200) ? 'w' : '-';
    const x = (mode & 0o100) ? 'x' : '-';
    const r2 = (mode & 0o040) ? 'r' : '-';
    const w2 = (mode & 0o020) ? 'w' : '-';
    const x2 = (mode & 0o010) ? 'x' : '-';
    const r3 = (mode & 0o004) ? 'r' : '-';
    const w3 = (mode & 0o002) ? 'w' : '-';
    const x3 = (mode & 0o001) ? 'x' : '-';
    return `${typeChar}${r}${w}${x}${r2}${w2}${x2}${r3}${w3}${x3}`;
}

export function parseFindListOutput(stdout) {
    const fields = String(stdout || '').split('\0');
    if (fields.length > 0 && fields[fields.length - 1] === '') fields.pop();

    const files = [];
    // Each entry emits exactly 9 NUL-terminated fields.
    for (let i = 0; i + 8 < fields.length; i += 9) {
        const [type, targetType, modeText, owner, group, sizeText, mtimeText, linkTarget, name] = fields.slice(i, i + 9);
        if (!name) continue;
        const isLink = type === 'l';
        const linkTargetIsDirectory = isLink && targetType === 'd';
        const isDirectory = type === 'd' || linkTargetIsDirectory;
        const isFile = type === 'f';
        const size = Number.parseInt(sizeText, 10) || 0;
        const mtimeSeconds = Number.parseFloat(mtimeText);
        let modifyTime = '';
        if (Number.isFinite(mtimeSeconds)) {
            try {
                modifyTime = new Date(mtimeSeconds * 1000).toLocaleString('zh-CN');
            } catch (_) { /* ignore */ }
        }

        files.push({
            name,
            isDirectory,
            isFile,
            isLink,
            isSymlinkToDirectory: targetType === 'd' && isLink,
            linkTarget: isLink ? (linkTarget || '') : '',
            linkBroken: isLink && (targetType === 'N' || targetType === 'l'),
            linkTargetIsDirectory,
            linkTargetSize: 0,
            realTargetPath: '',
            nlink: 1,
            isCharDevice: type === 'c',
            isBlockDevice: type === 'b',
            size: linkTargetIsDirectory ? 0 : size,
            permissions: permissionsFromMode(modeText, type),
            owner: owner || '',
            group: group || '',
            modifyTime,
        });
    }
    return files;
}

// ============================================================
// Agent fs.readdir 条目规范化
//
// 远端 agent 的 fs.readdir 直接返回带完整元数据的条目；这里把它们映射成
// FileManager 现有形状（与 listFilesViaSftp / listFilesViaExec 对齐）。
// 纯函数，无 Electron/SSH 依赖，方便单测；对旧版 agent 缺失的字段做兜底。
// ============================================================
const S_IFMT = 0o170000;
const S_IFDIR = 0o040000;
const S_IFREG = 0o100000;
const S_IFLNK = 0o120000;
const S_IFCHR = 0o020000;
const S_IFBLK = 0o060000;
const S_IFIFO = 0o010000;
const S_IFSOCK = 0o140000;

function fileTypeCharFromMode(mode) {
    switch (Number(mode) & S_IFMT) {
        case S_IFDIR: return 'd';
        case S_IFLNK: return 'l';
        case S_IFCHR: return 'c';
        case S_IFBLK: return 'b';
        case S_IFIFO: return 'p';
        case S_IFSOCK: return 's';
        default: return '-';
    }
}

// 与 Python stat.filemode 对齐：10 位权限串，含 setuid/setgid/sticky。
export function formatPermissionsFromMode(mode, typeChar) {
    const value = Number(mode) || 0;
    const type = typeChar || fileTypeCharFromMode(value);
    const m = value & 0o7777;
    const user = `${(m & 0o400) ? 'r' : '-'}${(m & 0o200) ? 'w' : '-'}${(m & 0o100)
        ? ((m & 0o4000) ? 's' : 'x')
        : ((m & 0o4000) ? 'S' : '-')}`;
    const group = `${(m & 0o040) ? 'r' : '-'}${(m & 0o020) ? 'w' : '-'}${(m & 0o010)
        ? ((m & 0o2000) ? 's' : 'x')
        : ((m & 0o2000) ? 'S' : '-')}`;
    const other = `${(m & 0o004) ? 'r' : '-'}${(m & 0o002) ? 'w' : '-'}${(m & 0o001)
        ? ((m & 0o1000) ? 't' : 'x')
        : ((m & 0o1000) ? 'T' : '-')}`;
    return `${type}${user}${group}${other}`;
}

// 与 EXEC python 回退的 time.strftime("%Y/%m/%d %H:%M:%S", localtime) 对齐，
// 保证 Agent 与 EXEC 两种降级路径显示的时间格式一致。
export function formatRemoteModifyTime(value) {
    if (value === undefined || value === null || value === '') return '';
    let date;
    if (value instanceof Date) {
        date = value;
    } else if (typeof value === 'number') {
        date = new Date(value);
    } else {
        const text = String(value).trim();
        if (!text) return '';
        const numeric = Number(text);
        date = Number.isFinite(numeric) ? new Date(numeric) : new Date(text);
    }
    if (Number.isNaN(date.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} `
        + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function toBooleanOrUndefined(value) {
    return typeof value === 'boolean' ? value : undefined;
}

export function normalizeAgentDirectoryEntries(entries, dirPath) {
    if (!Array.isArray(entries)) return [];
    const base = String(dirPath || '').replace(/\/+$/, '') || '/';
    const files = [];

    for (const entry of entries) {
        if (!entry || typeof entry !== 'object') continue;
        const name = String(entry.name ?? '');
        if (!name || name === '.' || name === '..') continue;

        const mode = Number(entry.mode) || 0;
        const hasMode = mode > 0;
        const modeType = hasMode ? (mode & S_IFMT) : 0;

        const isLinkHint = toBooleanOrUndefined(entry.isLink);
        const isLink = isLinkHint !== undefined
            ? isLinkHint
            : (toBooleanOrUndefined(entry.isSymbolicLink)
                ?? (hasMode && modeType === S_IFLNK));
        const isDirectoryHint = toBooleanOrUndefined(entry.isDirectory);
        const isDirectory = isDirectoryHint !== undefined
            ? isDirectoryHint
            : (hasMode && modeType === S_IFDIR);
        const isFileHint = toBooleanOrUndefined(entry.isFile);
        const isFile = isFileHint !== undefined
            ? isFileHint
            : (hasMode && modeType === S_IFREG);
        const isCharDevice = toBooleanOrUndefined(entry.isCharDevice)
            ?? (hasMode && modeType === S_IFCHR);
        const isBlockDevice = toBooleanOrUndefined(entry.isBlockDevice)
            ?? (hasMode && modeType === S_IFBLK);

        const linkTarget = typeof entry.linkTarget === 'string' ? entry.linkTarget : '';
        const linkTargetIsDirectory = entry.linkTargetIsDirectory === true;
        const linkBroken = entry.linkBroken === true;
        const linkTargetSize = Number(entry.linkTargetSize) || 0;
        const realTargetPath = typeof entry.realTargetPath === 'string' ? entry.realTargetPath : '';
        const isSymlinkToDirectory = toBooleanOrUndefined(entry.isSymlinkToDirectory)
            ?? (isLink && linkTargetIsDirectory);

        // 与 SFTP / Python 路径一致：指向目录的软链在文件管理器里按目录展示
        const directory = isDirectory || linkTargetIsDirectory;
        const rawSize = Number(entry.size) || 0;
        const size = linkTargetIsDirectory ? 0 : (linkTargetSize || rawSize);

        const permissions = (typeof entry.permissions === 'string' && entry.permissions)
            ? entry.permissions
            : (hasMode ? formatPermissionsFromMode(mode) : '');

        const uid = (entry.uid === undefined || entry.uid === null) ? NaN : Number(entry.uid);
        const gid = (entry.gid === undefined || entry.gid === null) ? NaN : Number(entry.gid);
        const owner = (typeof entry.owner === 'string' && entry.owner)
            ? entry.owner
            : (Number.isFinite(uid) && uid >= 0 ? String(uid) : '');
        const group = (typeof entry.group === 'string' && entry.group)
            ? entry.group
            : (Number.isFinite(gid) && gid >= 0 ? String(gid) : '');

        let modifyTime = typeof entry.modifyTime === 'string' ? entry.modifyTime : '';
        if (!modifyTime) modifyTime = formatRemoteModifyTime(entry.mtime);

        const entryPath = (typeof entry.path === 'string' && entry.path)
            ? entry.path
            : (base === '/' ? `/${name}` : `${base}/${name}`);

        files.push({
            name,
            path: entryPath,
            isDirectory: directory,
            isFile: isFile && !directory && !isLink,
            isLink,
            isSymlinkToDirectory,
            linkTarget,
            linkBroken,
            linkTargetIsDirectory,
            linkTargetSize,
            realTargetPath,
            nlink: Number(entry.nlink) || 1,
            isCharDevice,
            isBlockDevice,
            size,
            permissions,
            owner,
            group,
            modifyTime,
        });
    }

    return files;
}
