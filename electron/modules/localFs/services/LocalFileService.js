// electron/modules/localFs/services/LocalFileService.js
import fs from 'fs';
import path from 'path';
import os from 'os';
import { shell } from 'electron';

/**
 * 列出本地目录
 */
export async function listDirectory(dirPath) {
    const target = dirPath || os.homedir();

    if (!fs.existsSync(target)) {
        return { success: false, error: `目录不存在: ${target}` };
    }

    const stat = fs.statSync(target);
    if (!stat.isDirectory()) {
        return { success: false, error: `不是目录: ${target}` };
    }

    const entries = fs.readdirSync(target, { withFileTypes: true });

    const files = entries.map((entry) => {
        const fullPath = path.join(target, entry.name);
        let fileStat = null;
        try {
            fileStat = fs.statSync(fullPath);
        } catch (e) {
            fileStat = null;
        }

        return {
            id: fullPath,
            name: entry.name,
            path: fullPath,
            isDirectory: entry.isDirectory(),
            isFile: entry.isFile(),
            isLink: entry.isSymbolicLink(),
            size: fileStat?.size || 0,
            modifyTime: fileStat?.mtime?.toISOString() || '',
            permissions: null,
            owner: null,
            group: null,
        };
    });

    files.sort((a, b) => {
        if (a.isDirectory && !b.isDirectory) return -1;
        if (!a.isDirectory && b.isDirectory) return 1;
        return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    });

    return {
        success: true,
        files,
        currentPath: target,
    };
}

/**
 * 获取快捷路径（保留，兼容旧调用）
 */
export function getSpecialPaths() {
    const home = os.homedir();

    const result = {
        home,
        desktop: path.join(home, 'Desktop'),
        documents: path.join(home, 'Documents'),
        downloads: path.join(home, 'Downloads'),
        pictures: path.join(home, 'Pictures'),
        music: path.join(home, 'Music'),
        videos: path.join(home, 'Videos'),
    };

    const valid = {};
    for (const [key, value] of Object.entries(result)) {
        if (fs.existsSync(value)) {
            valid[key] = value;
        }
    }
    return valid;
}

/**
 * 此电脑视图：磁盘 + 系统快捷路径
 */
export function getDrivesAndShortcuts() {
    const home = os.homedir();
    const result = {
        drives: [],
        shortcuts: [],
    };

    if (process.platform === 'win32') {
        for (let i = 65; i <= 90; i++) {
            const drive = String.fromCharCode(i) + ':';
            try {
                if (fs.existsSync(drive + '\\')) {
                    result.drives.push({
                        name: drive,
                        path: drive + '\\',
                        type: 'drive',
                    });
                }
            } catch (e) {
                // 忽略无效盘符
            }
        }
    } else {
        result.drives.push({
            name: '/',
            path: '/',
            type: 'drive',
        });
    }

    const shortcutDefs = [
        { key: 'home', name: '家', icon: '🏠' },
        { key: 'desktop', name: '桌面', icon: '🖥️' },
        { key: 'documents', name: '文档', icon: '📄' },
        { key: 'downloads', name: '下载', icon: '⬇️' },
        { key: 'pictures', name: '图片', icon: '🖼️' },
        { key: 'music', name: '音乐', icon: '🎵' },
        { key: 'videos', name: '视频', icon: '🎬' },
    ];

    for (const def of shortcutDefs) {
        let p;
        if (def.key === 'home') {
            p = home;
        } else if (process.platform === 'win32') {
            const map = {
                desktop: 'Desktop',
                documents: 'Documents',
                downloads: 'Downloads',
                pictures: 'Pictures',
                music: 'Music',
                videos: 'Videos',
            };
            p = path.join(home, map[def.key]);
        } else if (process.platform === 'darwin') {
            const map = {
                desktop: 'Desktop',
                documents: 'Documents',
                downloads: 'Downloads',
                pictures: 'Pictures',
                music: 'Music',
                videos: 'Movies',
            };
            p = path.join(home, map[def.key]);
        } else {
            const map = {
                desktop: 'Desktop',
                documents: 'Documents',
                downloads: 'Downloads',
                pictures: 'Pictures',
                music: 'Music',
                videos: 'Videos',
            };
            p = path.join(home, map[def.key]);
        }

        if (p && fs.existsSync(p)) {
            result.shortcuts.push({
                key: def.key,
                name: def.name,
                icon: def.icon,
                path: p,
                type: 'shortcut',
            });
        }
    }

    return result;
}

/**
 * 删除路径（优先回收站）
 */
export async function deletePaths(paths) {
    const results = [];

    for (const p of paths) {
        try {
            if (!fs.existsSync(p)) {
                results.push({ path: p, success: false, error: '路径不存在' });
                continue;
            }

            try {
                await shell.trashItem(p);
                results.push({ path: p, success: true, method: 'trash' });
            } catch (trashError) {
                console.warn('移入回收站失败，降级为永久删除:', trashError.message);
                fs.rmSync(p, { recursive: true, force: true });
                results.push({ path: p, success: true, method: 'permanent' });
            }
        } catch (error) {
            results.push({ path: p, success: false, error: error.message });
        }
    }

    return {
        success: results.every((r) => r.success),
        results,
    };
}

/**
 * 新建目录
 */
export async function createDirectory(dirPath) {
    if (!dirPath || !dirPath.trim()) {
        return { success: false, error: '路径不能为空' };
    }

    try {
        fs.mkdirSync(dirPath, { recursive: true });
        return { success: true, path: dirPath };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * 在资源管理器中打开
 */
export function openInExplorer(p) {
    if (!p || !fs.existsSync(p)) {
        throw new Error('路径不存在');
    }

    const stat = fs.statSync(p);
    if (stat.isDirectory()) {
        shell.openPath(p);
    } else {
        shell.showItemInFolder(p);
    }
}

/**
 * 重命名（同目录下改名）
 */
export async function renamePath(oldPath, newPath) {
    if (!oldPath || !newPath) {
        return { success: false, error: '路径不能为空' };
    }
    try {
        if (!fs.existsSync(oldPath)) {
            return { success: false, error: `源路径不存在: ${oldPath}` };
        }
        if (fs.existsSync(newPath)) {
            return { success: false, error: `目标已存在: ${newPath}` };
        }
        fs.renameSync(oldPath, newPath);
        return { success: true, oldPath, newPath };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * 读文件内容（UTF-8 文本）
 */
export async function readFile(filePath) {
    if (!filePath) return { success: false, error: '路径不能为空' };
    try {
        if (!fs.existsSync(filePath)) {
            return { success: false, error: `文件不存在: ${filePath}` };
        }
        const stat = fs.statSync(filePath);
        if (stat.isDirectory()) {
            return { success: false, error: '这是一个目录' };
        }
        if (stat.size > 5 * 1024 * 1024) {
            return {
                success: false,
                error: `文件过大 (${(stat.size / 1024 / 1024).toFixed(1)} MB)，超过 5MB 上限`,
            };
        }
        const content = fs.readFileSync(filePath, 'utf8');
        return { success: true, content, size: stat.size };
    } catch (e) {
        return { success: false, error: e.message };
    }
}

/**
 * 写文件内容（UTF-8 文本）
 */
export async function writeFile(filePath, content) {
    if (!filePath) return { success: false, error: '路径不能为空' };
    if (typeof content !== 'string') return { success: false, error: 'content 必须是字符串' };
    try {
        const dir = path.dirname(filePath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        fs.writeFileSync(filePath, content, 'utf8');
        const size = Buffer.byteLength(content, 'utf8');
        return { success: true, size };
    } catch (e) {
        return { success: false, error: e.message };
    }
}

/**
 * 新建空文件
 */
export async function createFile(filePath) {
    if (!filePath) return { success: false, error: '路径不能为空' };
    try {
        if (fs.existsSync(filePath)) {
            return { success: false, error: `文件已存在: ${filePath}` };
        }
        const dir = path.dirname(filePath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        fs.writeFileSync(filePath, '', 'utf8');
        return { success: true, path: filePath };
    } catch (e) {
        return { success: false, error: e.message };
    }
}

/**
 * 单文件 stat
 */
export async function statPath(filePath) {
    if (!filePath) return { success: false, error: '路径不能为空' };
    try {
        if (!fs.existsSync(filePath)) {
            return { success: false, error: `路径不存在: ${filePath}` };
        }
        const s = fs.statSync(filePath);
        return {
            success: true,
            stat: {
                size: s.size,
                isDirectory: s.isDirectory(),
                isFile: s.isFile(),
                isLink: fs.lstatSync(filePath).isSymbolicLink(),
                modifyTime: s.mtime.toISOString(),
            },
        };
    } catch (e) {
        return { success: false, error: e.message };
    }
}