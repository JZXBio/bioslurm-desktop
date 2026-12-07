// electron/modules/scanner/ipc/scanner.js
import { ipcMain } from 'electron';
import { executeCommand } from '../../../services/ssh/SSHCommandExecutor.js';
import { getConnectedStatus } from '../../../services/ssh/SSHConnectionPool.js';
import { runScanSource, runScanAll } from '../scanners/scannerRegistry.js';
import { shellQuote } from '../common/shellQuote.js';

function shellPath(p) {
    const s = String(p || '');
    if (s === '~') return '"$HOME"';
    if (s.startsWith('~/')) {
        const rest = s.slice(2).replace(/(["\\$`])/g, '\\$1');
        return `"$HOME/${rest}"`;
    }
    return shellQuote(s);
}

const pathConfigStore = {    conda: { defaults: ['~/miniconda3', '~/anaconda3', '/opt/conda'], extra: [] },
    sif: { defaults: ['/opt/images', '~/images', '~/containers', '/shared/images'], extra: [] },
    module: { defaults: [], extra: [] },
    python: { defaults: ['python3', 'python'], extra: [] },
    r: { defaults: ['Rscript'], extra: [] },
    docker: { defaults: [], extra: [] },
    apptainer: { defaults: ['apptainer', '/usr/local/bin/apptainer', '/usr/bin/apptainer', 'singularity'], extra: [] },
};

function makeSshExec() {
    return async (command) => {
        if (!getConnectedStatus()) return { success: false, error: '未连接', stdout: '', stderr: '', code: -1 };        try {
            const res = await executeCommand(command, { background: false, timeout: 60000 });
            return {
                success: !!res.success, stdout: res.stdout || '', stderr: res.stderr || '',
                code: typeof res.code === 'number' ? res.code : (res.success ? 0 : -1),
            };
        } catch (e) {
            return { success: false, error: e.message, stdout: '', stderr: e.message, code: -1 };
        }
    };
}

const MODULE_ENGINE_CMDS = {
    conda: 'p="$CONDA_PREFIX"; [ -n "$p" ] || p=$(dirname "$(dirname "$(command -v conda)")"); printf "%s" "$p"',
    python: 'command -v python || command -v python3',
    r: 'command -v Rscript || command -v R',
    docker: 'command -v docker',
};

async function resolveModuleEntries(source, config, sshExec) {
    const cmd = MODULE_ENGINE_CMDS[source];
    if (!cmd) return config;
    const resolveOne = async (entry) => {
        if (!/^(?:module\s+load|ml)\s+/.test(String(entry || ''))) return entry;
        const res = await sshExec(`bash -lc ${shellQuote(`${entry} >/dev/null 2>&1 && ${cmd}`)}`);
        const out = String(res.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop();
        return out || entry;
    };
    const defaults = [];
    for (const entry of (config.defaults || [])) defaults.push(await resolveOne(entry));
    const extra = [];
    for (const entry of (config.extra || [])) extra.push(await resolveOne(entry));
    return { ...config, defaults, extra };
}

export function registerScannerIpc() {
    ipcMain.handle('scanner:scan', async (_e, { source, config }) => {
        const sshExec = makeSshExec();
        const resolved = await resolveModuleEntries(source, config || pathConfigStore[source] || {}, sshExec);
        return await runScanSource(sshExec, source, resolved);
    });

    ipcMain.handle('scanner:scan-all', async (_e, allConfig) => {
        return await runScanAll(makeSshExec(), allConfig || pathConfigStore);
    });

    ipcMain.handle('scanner:get-path-config', async (_e, source) => {
        return { success: true, config: pathConfigStore[source] || { defaults: [], extra: [] } };
    });

    ipcMain.handle('scanner:add-path', async (_e, { source, path }) => {
        const cfg = pathConfigStore[source];
        if (!cfg) return { success: false, error: '未知来源' };
        const p = (path || '').trim();
        if (p && !cfg.extra.includes(p)) cfg.extra.push(p);
        return { success: true, config: cfg };
    });

    ipcMain.handle('scanner:remove-path', async (_e, { source, path }) => {
        const cfg = pathConfigStore[source];
        if (!cfg) return { success: false, error: '未知来源' };
        cfg.extra = cfg.extra.filter((p) => p !== path);
        return { success: true, config: cfg };
    });

    ipcMain.handle('scanner:check-path', async (_e, { path }) => {
        try {
            const p = String(path || '').replace(/'/g, "'\\''");
            const res = await executeCommand(`test -e '${p}' && echo yes || echo no`);
            return { success: true, exists: (res.stdout || '').trim() === 'yes' };
        } catch (e) {
            return { success: false, error: e.message };
        }
    });

    ipcMain.handle('scanner:env-packages', async (_e, { envPath, type, modulePaths = [], moduleFilterPath = '', moduleLoad = '' }) => {
        if (!envPath) return { success: false, error: '缺少 envPath' };
        if (!getConnectedStatus()) return { success: false, error: '未连接到服务器' };

        try {
            if (type === 'conda') {
                const condaBin = envPath.endsWith('/') ? `${envPath}bin/conda` : `${envPath}/bin/conda`;
                const cmd = `${shellQuote(condaBin)} list -p ${shellQuote(envPath)} --json 2>/dev/null`;
                const res = await executeCommand(cmd, { background: false, timeout: 120000 });
                
                if (res.code === 0 && res.stdout) {
                    try {
                        const data = JSON.parse(res.stdout);
                        if (data.error || !Array.isArray(data)) throw new Error(data.error || '无效环境');
                        return { success: true, packages: data.map(p => ({ name: p.name, version: p.version, channel: p.channel || 'unknown' })).sort((a, b) => a.name.localeCompare(b.name)) };
                    } catch (e) { console.warn('conda list 解析失败，降级 pip'); }
                }
                const pipBin = envPath.endsWith('/') ? `${envPath}bin/pip` : `${envPath}/bin/pip`;
                const pipRes = await executeCommand(`${shellQuote(pipBin)} list --format=json 2>/dev/null`, { background: false });
                if (pipRes.code === 0 && pipRes.stdout) {
                    const pipData = JSON.parse(pipRes.stdout || '[]');
                    return { success: true, packages: pipData.map(p => ({ name: p.name, version: p.version, channel: 'pypi' })).sort((a, b) => a.name.localeCompare(b.name)) };
                }
                return { success: false, error: '该路径不是有效的 Conda 环境。' };
            }

            if (type === 'python') {
                const cmd = `${shellQuote(envPath)} -m pip list --format=json 2>/dev/null`;
                const res = await executeCommand(cmd, { background: false, timeout: 120000 });
                if (res.code === 0 && res.stdout) {
                    return { success: true, packages: JSON.parse(res.stdout || '[]').map(p => ({ name: p.name, version: p.version, channel: 'pypi' })) };
                }
                return { success: false, error: res.stderr || '获取失败' };
            }

            if (type === 'r') {
                const R_SCRIPT = `ip <- installed.packages()[, c("Package", "Version", "LibPath")]; cat(paste(ip[,1], ip[,2], ip[,3], sep="\\t"), sep="\\n")`.replace(/'/g, "'\\''");
                const execCmd = (envPath.startsWith('/') || envPath.startsWith('~')) ? shellQuote(envPath) : `bash -lc "${envPath}"`;
                const modulePrefix = moduleLoad ? `${moduleLoad} >/dev/null 2>&1; ` : '';
                const res = await executeCommand(
                    `bash -lc ${shellQuote(`${modulePrefix}${execCmd} -e ${shellQuote(R_SCRIPT)} 2>/dev/null`)}`,
                    { background: false, timeout: 120000 }
                );
                if (res.code === 0 && res.stdout) {
                    const packages = [];
                    for (const line of (res.stdout || '').split('\n')) {
                        const [name, version, libPath] = line.trim().split('\t');
                        if (name) packages.push({ name, version, channel: 'CRAN', libPath });
                    }
                    return { success: true, packages };
                }
                return { success: false, error: res.stderr || 'Rscript 执行失败' };
            }

            if (type === 'module') {
                const check = await executeCommand('bash -lc "command -v module"', { background: false });
                if (!check.stdout || check.stdout.includes('not found')) {
                    return { success: false, error: '未检测到 module 引擎' };
                }

                let selectedAbs = '';
                if (moduleFilterPath) {
                    try {
                        const absRes = await executeCommand(
                            `bash -lc ${shellQuote(`cd ${shellPath(moduleFilterPath)} >/dev/null 2>&1 && pwd -P`)}`,
                            { background: false, timeout: 10000 }
                        );
                        selectedAbs = (absRes.stdout || '').trim();
                    } catch (_) {}
                }
                if (moduleFilterPath && !selectedAbs) {
                    return { success: false, error: '模块路径不存在或无法访问' };
                }
                const usePrefix = (Array.isArray(modulePaths) ? modulePaths : [])
                    .filter(Boolean)
                    .map((p) => `module use ${shellPath(p)}`)
                    .join('; ');
                // 选中具体模块目录时直接扫描该目录，避免 module avail 混入系统 MODULEPATH
                if (selectedAbs) {
                    const findRes = await executeCommand(
                        `find ${shellQuote(selectedAbs)} -maxdepth 4 \\( -type f -o -type l \\) ! -name '.*' 2>/dev/null`,
                        { background: false, timeout: 30000 }
                    );
                    const packages = [];
                    for (const line of String(findRes.stdout || '').split('\n')) {
                        const full = line.trim();
                        if (!full) continue;
                        const rel = full.slice(selectedAbs.replace(/\/$/, '').length + 1);
                        if (!rel) continue;
                        if (rel.split('/').some((part) => part.startsWith('.'))) continue;
                        const parts = rel.split('/');
                        const clean = (value) => value.replace(/\.(lua|tcl)$/i, '');
                        const name = clean(parts[0]);
                        const version = clean(parts.slice(1).join('/')) || 'No version';
                        if (!name) continue;
                        packages.push({ name, version, channel: 'module' });
                    }
                    packages.sort((a, b) => `${a.name}/${a.version}`.localeCompare(`${b.name}/${b.version}`));
                    let version = '';
                    try {
                        const verRes = await executeCommand('bash -lc "module --version 2>&1 | head -n 1"', { background: false, timeout: 10000 });
                        version = String(verRes.stdout || '').trim();
                    } catch (_) {}
                    return {
                        success: true,
                        packages,
                        meta: { home: selectedAbs, modulePath: selectedAbs, version },
                    };
                }
                const modulePathPrefix = (usePrefix ? `${usePrefix}; ` : '');
                const availScript = `${modulePathPrefix}module avail 2>&1`;
                const res = await executeCommand(`bash -lc ${shellQuote(availScript)}`, { background: false, timeout: 120000 });
                const packages = [];
                let sectionPath = '';
                for (const raw of (res.stdout || '').split('\n')) {
                    const line = raw.trim();
                    const header = line.match(/^-{3,}\s*(.*?)\s*-{3,}$/);
                    if (header) {
                        sectionPath = header[1].trim();
                        continue;
                    }
                    if (!line || line.startsWith('/') || line.startsWith('-') || line.includes('command not found')) continue;
                    // 选中单个模块路径时，只保留该路径 section 下的模块
                    if (selectedAbs && sectionPath && !sectionPath.includes(selectedAbs)) continue;
                    for (const t of line.split(/\s+/).filter(Boolean)) {
                        if (/^[A-Za-z0-9_.+-]+(\/[A-Za-z0-9_.+-]+)?$/.test(t)) {
                            const [name, version] = t.split('/');
                            packages.push({ name, version: version || 'No version', channel: 'module' });
                        }
                    }
                }
                let meta = { version: '', home: '', modulePath: '' };
                try {
                    const metaScript = `${modulePathPrefix}echo "===MODULE_HOME==="; echo "$MODULESHOME"; echo "===MODULE_PATH==="; echo "$MODULEPATH"; echo "===MODULE_VERSION==="; module --version 2>&1 | head -n 2`;
                    const metaRes = await executeCommand(
                        `bash -lc ${shellQuote(metaScript)}`,
                        { background: false, timeout: 15000 }
                    );
                    const out = metaRes.stdout || '';
                    const section = (name) => {
                        const re = new RegExp(`===${name}===\\r?\\n([\\s\\S]*?)(?=\\r?\\n===|$)`);
                        const m = out.match(re);
                        return m ? m[1].trim() : '';
                    };
                    meta = {
                        home: section('MODULE_HOME'),
                        modulePath: section('MODULE_PATH'),
                        version: section('MODULE_VERSION').split(/\r?\n/)[0].trim(),
                    };
                } catch (_) {}
                return { success: true, packages, meta };
            }

            if (type === 'docker') {
                const dockerBin = envPath;
                const res = await executeCommand(`${shellQuote(dockerBin)} images --format "{{.Repository}}/{{.Tag}}|{{.ID}}|{{.Size}}|{{.CreatedAt}}" 2>&1`, { background: false, timeout: 120000 });
                
                const packages = [];
                for (const line of (res.stdout || '').split('\n')) {
                    const trimmed = line.trim();
                    if (trimmed.startsWith('Cannot') || trimmed.includes('permission')) continue;
                    const parts = trimmed.split('|');
                    if (parts.length >= 4) {
                        const [fullName, id, size, createdAt] = parts;
                        
                        let name = fullName;
                        let version = 'latest';
                        if (fullName.includes(':')) {
                            [name, version] = fullName.split(':');
                        } else if (fullName.endsWith('/latest')) {
                            name = fullName.replace('/latest', '');
                            version = 'latest';
                        }

                        // 🔥 先占位，稍后获取真实的工作目录
                        packages.push({ 
                            name, version, channel: 'docker', build: id, size, createdAt, 
                            workDir: '/', 
                            details: null 
                        });
                    }
                }

                // 🔥 顺便把工作目录拉出来，最多前 20 个，防止卡顿
                for (let i = 0; i < Math.min(packages.length, 20); i++) {
                    const pkg = packages[i];
                    try {
                        const inspectCmd = `${shellQuote(dockerBin)} inspect ${shellQuote(pkg.build)} --format '{{.Architecture}}|{{json .Config.WorkingDir}}|{{json .Config.Env}}|{{json .Config.Cmd}}|{{json .Config.Entrypoint}}|{{json .Config.ExposedPorts}}' 2>/dev/null`;
                        const inspectRes = await executeCommand(inspectCmd, { background: false, timeout: 5000 });
                        
                        if (inspectRes.code === 0 && inspectRes.stdout) {
                            const [arch, workDirStr, envStr, cmdStr, entrypointStr, portsStr] = inspectRes.stdout.trim().split('|');
                            
                            pkg.workDir = workDirStr ? JSON.parse(workDirStr) : '/';
                            
                            const details = {
                                arch: arch || '未知',
                                workDir: pkg.workDir,
                                cmd: cmdStr ? JSON.parse(cmdStr)?.join(' ') : '',
                                entrypoint: entrypointStr ? JSON.parse(entrypointStr)?.join(' ') : '',
                                ports: portsStr ? Object.keys(JSON.parse(portsStr) || {}).join(', ') : '',
                                envs: [],
                                history: []
                            };
                            
                            if (envStr) {
                                const envArr = JSON.parse(envStr) || [];
                                details.envs = envArr.filter(e => /VERSION|JAVA|PYTHON|PATH|HOME/i.test(e));
                            }

                            // 获取历史
                            const historyCmd = `${shellQuote(dockerBin)} history ${shellQuote(pkg.build)} --format "{{.CreatedBy}}" --no-trunc 2>/dev/null | head -n 15`;
                            const historyRes = await executeCommand(historyCmd, { background: false, timeout: 5000 });
                            if (historyRes.code === 0 && historyRes.stdout) {
                                details.history = historyRes.stdout.split('\n')
                                    .map(l => l.replace(/^\/bin\/sh -c #\(nop\)\s+/, '').trim())
                                    .filter(l => l && !l.includes('nop') && l.length > 3);
                            }
                            
                            pkg.details = details;
                        }
                    } catch (e) {}
                }
                
                return { success: true, packages };
            }
            
            return { success: false, error: '不支持的类型' };
        } catch (e) {
            return { success: false, error: e.message };
        }
    });
}