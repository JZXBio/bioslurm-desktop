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
