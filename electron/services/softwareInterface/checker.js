// electron/services/softwareInterface/checker.js
import { executeCommand } from '../ssh/SSHCommandExecutor.js';
import { getSoftwareInterface, updateSoftwareInterfaceCheck } from '../database/repositories/SoftwareInterfaceRepository.js';

const LOCAL_SHELL_INIT = 'source ~/.bashrc >/dev/null 2>&1 || true; source ~/.bash_profile >/dev/null 2>&1 || true; ';

function splitArgs(text) {
    const out = [];
    const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
    let m;
    while ((m = re.exec(String(text || ''))) !== null) {
        out.push(m[1] ?? m[2] ?? m[3]);
    }
    return out;
}

function shellQuote(value) {
    return `'${String(value || '').replace(/'/g, `'\\''`)}'`;
}

function quoteRemotePath(value) {
    const text = String(value || '');
    // 单引号会阻止 ~ 展开；~/xxx 需要拼成 $HOME/'xxx'
    if (/^~\//.test(text)) return `$HOME/${shellQuote(text.slice(2))}`;
    return shellQuote(text);
}

function normalizeMounts(ac) {
    const raw = ac.mounts;
    if (Array.isArray(raw)) return raw.map((m) => String(m).trim()).filter(Boolean);
    if (typeof raw === 'string') return raw.split(/[,;]/).map((m) => m.trim()).filter(Boolean);
    return [];
}

function modulePrefix(ac) {
    const parts = [];
    const usePaths = Array.isArray(ac.module_use_paths)
        ? ac.module_use_paths
        : String(ac.module_use || '').split(/\n+/);
    Array.from(new Set(usePaths.map((p) => String(p).trim()).filter(Boolean)))
        .forEach((path) => parts.push(`module use ${quoteRemotePath(path)}`));
    if (ac.module) parts.push(`module load ${shellQuote(ac.module)}`);
    return parts.length ? `${parts.join(' && ')} && ` : '';
}

function buildPythonCommand(record, code) {
    const ac = record.activation_config || {};
    const activation = String(record.activation_type || 'local');
    const python = String(ac.python || 'python3');
    const py = `${shellQuote(python)} -c ${shellQuote(code)}`;
    if (activation === 'conda') {
        const env = String(ac.env || '').trim();
        const conda = String(ac.conda || 'conda');
        return `${quoteRemotePath(conda)} run${env ? ` -n ${shellQuote(env)}` : ''} ${py}`;
    }
    if (activation === 'module') return `${modulePrefix(ac)}${py}`;
    if (activation === 'docker') {
        const image = String(ac.image || '').trim();
        const dockerBin = String(ac.docker || 'docker');
        const mounts = normalizeMounts(ac).flatMap((m) => ['-v', shellQuote(m)]).join(' ');
        return `${quoteRemotePath(dockerBin)} run --rm${mounts ? ` ${mounts}` : ''} ${shellQuote(image)} ${py}`;
    }
    if (activation === 'apptainer' || activation === 'image') {
        const image = String(ac.image || record.address || '').trim();
        const mounts = normalizeMounts(ac).flatMap((m) => ['--bind', shellQuote(m)]).join(' ');
        const appBin = quoteRemotePath(String(ac.apptainer_bin || ac.apptainer || 'apptainer'));
        return `${appBin} exec${mounts ? ` ${mounts}` : ''} ${shellQuote(image)} ${py}`;
    }
    if (activation === 'local' || activation === 'direct') return `${LOCAL_SHELL_INIT}${py}`;
    return py;
}

function resolveCommand(record) {
    const name = String(record.name || '').trim();
    const address = String(record.address || '').trim();
    const checkTarget = String(record.check_target || '').trim();
    if (!name) return '';
    if (!address) {
        const activation = String(record.activation_type || 'local');
        const targetIsExecutable = /[\\/]/.test(checkTarget)
            && (checkTarget.endsWith(`/${name}`) || checkTarget.endsWith(`\\${name}`) || /[\\/][^\\/]+$/.test(checkTarget));
        if (targetIsExecutable && (activation === 'local' || activation === 'direct' || activation === 'conda')) {
            return checkTarget;
        }
        return name;
    }
    if (address.endsWith(`/${name}`) || address.endsWith(`\\${name}`)) return address;
    return `${address.replace(/[\\/]+$/, '')}/${name}`;
}

function buildCommand(record) {
    const ac = record.activation_config || {};
    const cc = record.check_config || {};
    const args = splitArgs(cc.args || '').map(shellQuote).join(' ');
    const activation = String(record.activation_type || 'local');
    const method = String(record.check_method || 'command');
    const envPrefix = String(ac.env_command || '').trim()
        ? `${String(ac.env_command).trim()} && `
        : ((activation === 'local' || activation === 'direct') ? LOCAL_SHELL_INIT : '');

    if (method === 'python') {
        const module = String(cc.python_module || ac.module || record.address || '').trim();
        if (!/^[A-Za-z_][\w.]*$/.test(module)) throw new Error('Python 模块名不合法');
        const dist = module.split('.')[0];
        const code = `import importlib, importlib.metadata as md; m = importlib.import_module(${JSON.stringify(module)}); v = getattr(m, "__version__", None) or md.version(${JSON.stringify(dist)}); print(v or "")`;
        return buildPythonCommand(record, code);
    }

    const exe = quoteRemotePath(resolveCommand(record));
    const base = `${exe}${args ? ` ${args}` : ''}`.trim();

    if (activation === 'conda') {
        const env = String(ac.env || '').trim();
        const conda = String(ac.conda || 'conda');
        return `${quoteRemotePath(conda)} run${env ? ` -n ${shellQuote(env)}` : ''} ${base}`;
    }
    if (activation === 'module') {
        return `${modulePrefix(ac)}${base}`;
    }
    if (activation === 'docker') {
        const image = String(ac.image || '').trim();
        const dockerBin = String(ac.docker || 'docker');
        const mounts = normalizeMounts(ac).flatMap((m) => ['-v', shellQuote(m)]).join(' ');
        return `${quoteRemotePath(dockerBin)} run --rm${mounts ? ` ${mounts}` : ''} ${shellQuote(image)} ${base}`;
    }
    if (activation === 'apptainer' || activation === 'image') {
        const image = String(ac.image || record.address || '').trim();
        const mounts = normalizeMounts(ac).flatMap((m) => ['--bind', shellQuote(m)]).join(' ');
        return `apptainer exec${mounts ? ` ${mounts}` : ''} ${shellQuote(image)} ${base}`;
    }
    return `${envPrefix}${base}`;
}

function buildExistenceCheck(record) {
    const address = String(record.address || '').trim();
    const name = String(record.name || '').trim();
    const ac = record.activation_config || {};
    const cc = record.check_config || {};
    const method = String(record.check_method || 'command');
    const activation = String(record.activation_type || 'local');
    if (method === 'python') {
        const module = String(cc.python_module || ac.module || name || record.address || '').trim();
        if (!/^[A-Za-z_][\w.]*$/.test(module)) throw new Error('Python 模块名不合法');
        return buildPythonCommand(record, `import importlib.util,sys; sys.exit(0 if importlib.util.find_spec(${JSON.stringify(module)}) else 1)`);
    }
    const target = resolveCommand(record);
    const addressCheck = address ? `test -x ${quoteRemotePath(target)}` : `command -v ${shellQuote(name)}`;
    const prefixedCheck = String(ac.env_command || '').trim()
        ? `${String(ac.env_command).trim()} && ${addressCheck}`
        : ((activation === 'local' || activation === 'direct') ? `${LOCAL_SHELL_INIT}${addressCheck}` : addressCheck);

    if (activation === 'conda') {
        const source = String(ac.command_source || 'auto');
        const env = String(ac.env || '').trim();
        const conda = String(ac.conda || 'conda');
        if (source === 'conda') {
            const script = address
                ? `case ${quoteRemotePath(target)} in "$CONDA_PREFIX"/*) test -x ${quoteRemotePath(target)} ;; *) echo BIOSLURM_CONDA_NOT_FOUND; exit 1 ;; esac`
                : `p=$(command -v ${shellQuote(name)}); case "$p" in "$CONDA_PREFIX"/*) exit 0 ;; *) echo BIOSLURM_CONDA_NOT_FOUND; exit 1 ;; esac`;
            return `${quoteRemotePath(conda)} run${env ? ` -n ${shellQuote(env)}` : ''} bash -c ${shellQuote(script)}`;
        }
        return `${quoteRemotePath(conda)} run${env ? ` -n ${shellQuote(env)}` : ''} bash -c ${shellQuote(prefixedCheck)}`;
    }
    if (activation === 'module') {
        return `${modulePrefix(ac)}${prefixedCheck}`;
    }
    if (activation === 'docker') {
        const image = String(ac.image || '').trim();
        const dockerBin = String(ac.docker || 'docker');
        const mounts = normalizeMounts(ac).flatMap((m) => ['-v', shellQuote(m)]).join(' ');
        return `${quoteRemotePath(dockerBin)} image inspect ${shellQuote(image)} >/dev/null 2>&1 && ${quoteRemotePath(dockerBin)} run --rm${mounts ? ` ${mounts}` : ''} ${shellQuote(image)} sh -lc ${shellQuote(prefixedCheck)}`;
    }
    if (activation === 'apptainer' || activation === 'image') {
        const image = String(ac.image || record.address || '').trim();
        const mounts = normalizeMounts(ac).flatMap((m) => ['--bind', shellQuote(m)]).join(' ');
        const appBin = quoteRemotePath(String(ac.apptainer_bin || ac.apptainer || 'apptainer'));
        return `${appBin} exec${mounts ? ` ${mounts}` : ''} ${shellQuote(image)} sh -lc ${shellQuote(prefixedCheck)}`;
    }
    return prefixedCheck;
}

function normalizeVersion(value) {
    return String(value || '')
        .trim()
        .replace(/^v(?=\d)/i, '')
        .replace(/[-_.](?:centos|rhel|ubuntu|debian|fedora|alpine|linux|darwin|macos|osx|windows?)\d*(?:[-_.].*)?$/i, '');
}

function parseVersion(output, config) {
    const text = String(output || '');
    const mode = String(config.parse_mode || 'regex');
    if (mode === 'rowcol') {
        const sep = String(config.separator || ' ');
        const row = Math.max(1, Number(config.row) || 1);
        const col = Math.max(1, Number(config.column) || 1);
        const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
        const cells = String(lines[row - 1] || '').trim().split(sep);
        return String(cells[col - 1] || '').trim();
    }
    const reText = String(config.regex || '').trim();
    if (!reText) return '';
    try {
        const re = new RegExp(reText, config.flags || '');
        const m = re.exec(text);
        if (!m) return '';
        return String(m[1] != null ? m[1] : m[0]).trim();
    } catch {
        return '';
    }
}

export async function probeContainerPaths({
    activation_type = 'docker',
    image = '',
    docker = 'docker',
    mounts = [],
    timeoutMs = 8000,
} = {}) {
    const img = String(image || '').trim();
    const list = (Array.isArray(mounts) ? mounts : String(mounts || '').split(','))
        .map((p) => String(p).trim()).filter(Boolean);
    if (!img) return { success: false, found: false, message: '请先选择镜像', checkedAt: new Date().toISOString() };
    if (!list.length) return { success: false, found: false, message: '未填写容器挂载路径', checkedAt: new Date().toISOString() };
    const checks = list.map((p) => `test -e ${shellQuote(p)}`).join(' && ');
    const command = activation_type === 'apptainer'
        ? `apptainer exec ${shellQuote(img)} sh -lc ${shellQuote(checks)}`
        : `${quoteRemotePath(docker)} run --rm ${shellQuote(img)} sh -lc ${shellQuote(checks)}`;
    const result = await executeCommand(`bash -lc ${shellQuote(command)}`, {
        background: false,
        timeout: Math.max(1000, Number(timeoutMs) || 8000),
    });
    const code = typeof result.code === 'number' ? result.code : (result.success ? 0 : -1);
    return {
        success: code === 0,
        found: code === 0,
        target: `${img} · ${list.join(', ')}`,
        message: code === 0 ? '容器路径有效' : ((result.stderr || result.stdout || '').trim().slice(0, 300) || '容器路径不存在'),
        checkedAt: new Date().toISOString(),
    };
}

export async function detectDefaultEngines({ timeoutMs = 8000 } = {}) {
    const groups = [
        { id: 'python', label: 'Python', candidates: ['python3', 'python', 'python2'] },
        { id: 'r', label: 'R', candidates: ['Rscript', 'R'] },
    ];
    const engines = [];
    for (const group of groups) {
        let groupFound = false;
        for (const command of group.candidates) {
            const script = `path=$(command -v '${command}' 2>/dev/null) || exit 1
version=$('${command}' --version 2>&1 | head -n 1)
printf '%s\\t%s\\n' "$path" "$version"`;
            try {
                const result = await executeCommand(`bash -lc ${shellQuote(script)}`, {
                    background: false,
                    timeout: Math.max(1000, Number(timeoutMs) || 8000),
                });
                const line = String(result.stdout || '').trim().split(/\r?\n/).filter(Boolean)[0] || '';
                const [path = '', rawVersion = ''] = line.split('\t');
                if (!path) continue;
                groupFound = true;
                const helpCommands = [];
                const helpContents = {};
                const seenHelpOutputs = new Set();
                for (const arg of ['--help', '-h']) {
                    try {
                        const helpResult = await executeCommand(`bash -lc ${shellQuote(`${command} ${arg}`)}`, {
                            background: false,
                            timeout: Math.max(1000, Number(timeoutMs) || 8000),
                        });
                        const helpOutput = `${helpResult.stdout || ''}\n${helpResult.stderr || ''}`.trim();
                        const helpKey = helpOutput.replace(/\s+/g, ' ').trim();
                        if (helpOutput && !seenHelpOutputs.has(helpKey)) {
                            seenHelpOutputs.add(helpKey);
                            helpCommands.push(arg);
                            helpContents[arg] = {
                                content: helpOutput,
                                format: 'text',
                                updated_at: new Date().toISOString(),
                            };
                        }
                    } catch (_) {}
                }
                const versionMatch = String(rawVersion || '').match(/\d+(?:\.\d+){1,3}/);
                engines.push({
                    id: `${group.id}:${command}`,
                    group: group.id,
                    label: group.label,
                    found: true,
                    command,
                    path,
                    version: versionMatch ? versionMatch[0] : String(rawVersion || '').trim(),
                    raw_version: String(rawVersion || '').trim(),
                    help_commands: helpCommands.length ? helpCommands : ['--help', '-h'],
                    help_contents: helpContents,
                    message: '已找到',
                });
            } catch (_) {}
        }
        if (!groupFound) {
            engines.push({
                id: group.id,
                group: group.id,
                label: group.label,
                found: false,
                command: '',
                path: '',
                version: '',
                raw_version: '',
                help_commands: [],
                message: '未在 PATH 中找到',
            });
        }
    }
    return { success: true, engines, checkedAt: new Date().toISOString() };
}

export async function probeToolAddress({ path, args = 'info', timeoutMs = 8000 } = {}) {
    const exe = String(path || '').trim();
    if (!exe) return { success: false, found: false, message: '未填写工具路径', checkedAt: new Date().toISOString() };
    const isModule = /^(?:module\s+load|ml)\s+/.test(exe);
    const isModuleCmd = exe === 'module' || exe === 'ml';
    const isCommand = !isModule && !isModuleCmd && !/[\\/~]/.test(exe);
    const command = isModuleCmd
        ? 'type module >/dev/null 2>&1 || command -v module >/dev/null 2>&1'
        : (isModule
            ? `${exe} >/dev/null 2>&1 && command -v apptainer 2>/dev/null || command -v singularity 2>/dev/null`
            : (isCommand
                ? `command -v ${shellQuote(exe)} >/dev/null 2>&1 && ${shellQuote(exe)} ${args} >/dev/null 2>&1`
                : `test -x ${quoteRemotePath(exe)} && ${quoteRemotePath(exe)} ${args} >/dev/null 2>&1`));
    const result = await executeCommand(isModule ? `bash -lc ${shellQuote(command)}` : `bash -lc ${shellQuote(command)}`, {
        background: false,
        timeout: Math.max(1000, Number(timeoutMs) || 8000),
    });
    const code = typeof result.code === 'number' ? result.code : (result.success ? 0 : -1);
    const resolved = isModule
        ? String(result.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop() || ''
        : '';
    if (isModule && !resolved) {
        return { success: false, found: false, message: '加载模块后未找到 apptainer / singularity', checkedAt: new Date().toISOString() };
    }
    return {
        success: code === 0 || !!resolved,
        found: code === 0 || !!resolved,
        target: resolved || exe,
        message: (code === 0 || resolved) ? '地址有效' : ((result.stderr || result.stdout || '').trim().slice(0, 300) || '地址无效或工具不可用'),
        checkedAt: new Date().toISOString(),
    };
}

export async function probeEnvironmentCommand({ command = '', timeoutMs = 8000 } = {}) {
    const text = String(command || '').trim();
    if (!text) return { success: false, found: false, message: '未填写进入环境命令', checkedAt: new Date().toISOString() };
    const result = await executeCommand(
        `bash -lc ${shellQuote(`${text} >/dev/null 2>&1 && echo __BIOSLURM_ENV_OK__`)}`,
        { background: false, timeout: Math.max(1000, Number(timeoutMs) || 8000) }
    );
    const code = typeof result.code === 'number' ? result.code : (result.success ? 0 : -1);
    const ok = code === 0 && String(result.stdout || '').includes('__BIOSLURM_ENV_OK__');
    return {
        success: ok,
        found: ok,
        target: text,
        message: ok ? '环境命令可用' : ((result.stderr || result.stdout || '').trim().slice(0, 300) || '环境命令执行失败'),
        checkedAt: new Date().toISOString(),
    };
}

export async function probeSoftwareAddress({
    address,
    name,
    activation_type = 'local',
    activation_config = {},
    timeoutMs = 8000,
} = {}) {
    const record = {
        name: String(name || '').trim(),
        address: String(address || '').trim(),
        activation_type,
        activation_config: activation_config || {},
        check_method: 'command',
        check_config: {},
    };
    if (!record.name) {
        return { success: false, found: false, message: '未配置软件命令' };
    }
    const expectedTarget = record.address ? resolveCommand(record) : record.name;
    const command = buildExistenceCheck(record);
    const result = await executeCommand(`bash -lc ${shellQuote(command)}`, {
        background: false,
        timeout: Math.max(1000, Number(timeoutMs) || 8000),
    });
    const code = typeof result.code === 'number' ? result.code : (result.success ? 0 : -1);
    const allOutput = `${result.stdout || ''}\n${result.stderr || ''}`;
    const condaMissing = code !== 0 && allOutput.includes('BIOSLURM_CONDA_NOT_FOUND');
    const detail = (result.stderr || result.stdout || result.error || '').trim().slice(0, 500);
    // command -v 会返回 PATH 中的真实路径；test -x / 直接命令没有路径输出时用预期路径
    const resolvedPath = code === 0 && !record.address
        ? (String(result.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean).pop() || '')
        : '';
    const target = resolvedPath || expectedTarget;
    return {
        success: code === 0,
        found: code === 0,
        message: code === 0 ? '命令存在' : (condaMissing ? `Conda 环境内未找到命令 ${record.name}` : (detail || '未找到软件命令或运行环境')),
        command,
        target,
    };
}

export async function probeSoftwareVersion({
    name,
    address,
    check_target,
    activation_type = 'local',
    activation_config = {},
    check_config = {},
    timeoutMs = 8000,
} = {}) {
    const record = {
        name: String(name || '').trim(),
        address: String(address || '').trim(),
        check_target: String(check_target || '').trim(),
        activation_type,
        activation_config: activation_config || {},
        check_method: 'command',
        check_config: check_config || {},
    };
    if (!record.name) return { success: false, found: false, version: '', message: '未配置软件命令' };
    const candidates = String(record.check_config.args || '').trim()
        ? [String(record.check_config.args).trim()]
        : ['--version', '-version', '-V', 'version'];
    const errors = [];
    for (const args of candidates) {
        const command = buildCommand({
            ...record,
            check_config: { ...record.check_config, args },
        });
        const result = await executeCommand(`bash -lc ${shellQuote(command)}`, {
            background: false,
            timeout: Math.max(1000, Number(timeoutMs) || 8000),
        });
        const output = `${result.stdout || ''}\n${result.stderr || ''}`.trim();
        const code = typeof result.code === 'number' ? result.code : (result.success ? 0 : -1);
        let version = code === 0 ? normalizeVersion(parseVersion(output, record.check_config)) : '';
        if (code === 0 && !version) {
            const matched = output.match(/\b(v?\d+\.\d+(?:\.\d+)?(?:[-+._][0-9A-Za-z]+)?)/i);
            version = matched ? normalizeVersion(matched[1]) : '';
        }
        if (code === 0 && version) {
            return {
                success: true,
                found: true,
                version,
                output: output.slice(0, 1000),
                message: `检测到版本：${version}`,
            };
        }
        errors.push(`${args}: ${output.slice(0, 160) || `退出码 ${code}`}`);
    }
    return {
        success: false,
        found: false,
        version: '',
        output: '',
        message: `尝试 ${candidates.join(' / ')} 均未获取到版本`,
        errors,
    };
}

export async function probeSoftwareHelp({
    name,
    address,
    check_target,
    activation_type = 'local',
    activation_config = {},
    check_config = {},
    timeoutMs = 8000,
} = {}) {
    const record = {
        name: String(name || '').trim(),
        address: String(address || '').trim(),
        check_target: String(check_target || '').trim(),
        activation_type,
        activation_config: activation_config || {},
        check_method: 'command',
        check_config: check_config || {},
    };
    const rawHelp = String(record.check_config.help_command || '').trim();
    if (!record.name) return { success: false, found: false, output: '', message: '未配置软件命令' };
    if (!rawHelp) return { success: false, found: false, output: '', message: '未填写帮助参数' };
    const help = rawHelp === '<空>' ? '' : rawHelp;
    const command = buildCommand({
        ...record,
        check_config: { ...record.check_config, args: help },
    });
    const result = await executeCommand(`bash -lc ${shellQuote(command)}`, {
        background: false,
        timeout: Math.max(1000, Number(timeoutMs) || 8000),
    });
    const output = `${result.stdout || ''}\n${result.stderr || ''}`.trim();
    const code = typeof result.code === 'number' ? result.code : (result.success ? 0 : -1);
    return {
        success: code === 0 || !!output,
        found: code === 0 || !!output,
        output: output.slice(0, 50000),
        command,
        message: output ? '' : (code === 0 ? '没有帮助输出' : `帮助命令退出码 ${code}`),
    };
}

export async function probeSoftwareBundle({
    name,
    address,
    check_target,
    activation_type = 'local',
    activation_config = {},
    check_config = {},
    timeoutMs = 8000,
} = {}) {
    const record = {
        name: String(name || '').trim(),
        address: String(address || '').trim(),
        check_target: String(check_target || '').trim(),
        activation_type,
        activation_config: activation_config || {},
        check_method: 'command',
        check_config: check_config || {},
    };
    if (!record.name) return { success: false, found: false, version: '', help_commands: [], help_contents: {}, message: '未配置软件命令' };

    const base = `__BSB_${Date.now()}_${Math.random().toString(36).slice(2, 8)}__`;
    const versionArgs = String(record.check_config.args || '').trim()
        ? [String(record.check_config.args).trim()]
        : ['--version', '-version', '-V', 'version'];
    const helpArgs = ['<空>', '--help', '-h', '-help', 'help'];
    const exe = quoteRemotePath(resolveCommand(record));
    const lines = [];
    const addSections = (kind, args) => {
        args.forEach((arg, index) => {
            lines.push(`printf '\\n${base}${kind}_${index}_S\\n'`);
            const suffix = arg === '<空>' ? '' : ` ${shellQuote(arg)}`;
            lines.push(`"$BIOSLURM_TARGET"${suffix} 2>&1`);
            lines.push(`printf '\\n${base}${kind}_${index}_E:%s\\n' "$?"`);
        });
    };
    lines.push(`BIOSLURM_TARGET=$(if [ -x ${exe} ]; then printf '%s' ${exe}; else command -v ${shellQuote(record.name)}; fi)`);
    lines.push(`printf '\\n${base}PATH_0_S\\n'`);
    lines.push(`printf '%s\\n' "$BIOSLURM_TARGET"`);
    lines.push(`printf '\\n${base}PATH_0_E:%s\\n' "$?"`);
    addSections('VER', versionArgs);
    addSections('HELP', helpArgs);
    const script = lines.join('\n');
    const command = buildHelpBatchCommand(record, script);
    const result = await executeCommand(`bash -lc ${shellQuote(command)}`, {
        background: false,
        timeout: Math.min(120000, Math.max(1000, Number(timeoutMs) || 8000) * 10),
    });
    const text = `${result.stdout || ''}\n${result.stderr || ''}`.replace(/\r\n/g, '\n');
    const escape = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const readSection = (kind, index) => {
        const start = `${base}${kind}_${index}_S`;
        const end = `${base}${kind}_${index}_E`;
        const match = text.match(new RegExp(`${escape(start)}\\n([\\s\\S]*?)${escape(end)}:(-?\\d+)`));
        if (!match) return null;
        return { output: String(match[1] || '').trim(), code: Number(match[2]) };
    };
    const pathResult = readSection('PATH', 0);
    const target = pathResult?.output || '';
    const found = !!target;
    let version = '';
    if (found) {
        for (let index = 0; index < versionArgs.length; index += 1) {
            const item = readSection('VER', index);
            if (!item || item.code !== 0 || !item.output) continue;
            const parsed = normalizeVersion(parseVersion(item.output, record.check_config));
            const matched = parsed ? '' : (item.output.match(/\b(v?\d+\.\d+(?:\.\d+)?(?:[-+._][0-9A-Za-z]+)?)/i)?.[1] || '');
            version = parsed || (matched ? normalizeVersion(matched) : '');
            if (version) break;
        }
    }
    const errorPattern = /(unrecognized option|invalid option|unknown option|illegal option|unrecognized command|unknown command|invalid command|command not found|no such file or directory|error:)/i;
    const helpPattern = /(^|\n)\s*(usage|用法|options?|帮助|help)\b/i;
    const helpCommands = [];
    const helpContents = {};
    const seen = new Set();
    if (found) {
        for (let index = 0; index < helpArgs.length; index += 1) {
            const item = readSection('HELP', index);
            if (!item || !item.output || errorPattern.test(item.output)) continue;
            const key = item.output.replace(/\s+/g, ' ').trim();
            if (seen.has(key)) continue;
            seen.add(key);
            const arg = helpArgs[index];
            helpCommands.push(arg);
            helpContents[arg] = {
                content: item.output,
                format: 'text',
                updated_at: new Date().toISOString(),
            };
        }
        if (helpCommands.length === 0) {
            const bare = readSection('HELP', 0);
            if (bare?.output && !errorPattern.test(bare.output) && (bare.code === 0 || helpPattern.test(bare.output))) {
                helpCommands.push('<空>');
                helpContents['<空>'] = {
                    content: bare.output,
                    format: 'text',
                    updated_at: new Date().toISOString(),
                };
            }
        }
    }
    return {
        success: found,
        found,
        target,
        version,
        help_commands: helpCommands,
        help_contents: helpContents,
        message: found ? '' : (pathResult?.output || '未找到命令'),
    };
}

function buildHelpBatchCommand(record, script) {
    const ac = record.activation_config || {};
    const activation = String(record.activation_type || 'local');
    const envPrefix = String(ac.env_command || '').trim()
        ? `${String(ac.env_command).trim()} && `
        : ((activation === 'local' || activation === 'direct') ? LOCAL_SHELL_INIT : '');
    const shell = `bash -lc ${shellQuote(script)}`;
    if (activation === 'conda') {
        const env = String(ac.env || '').trim();
        const conda = String(ac.conda || 'conda');
        // 不要加载 login/profile，否则 .bashrc 里的 conda activate base 会覆盖目标环境
        return `${quoteRemotePath(conda)} run${env ? ` -n ${shellQuote(env)}` : ''} bash --noprofile --norc -c ${shellQuote(script)}`;
    }
    if (activation === 'module') {
        return `${modulePrefix(ac)}${shell}`;
    }
    if (activation === 'docker') {
        const image = String(ac.image || '').trim();
        const dockerBin = String(ac.docker || 'docker');
        const mounts = normalizeMounts(ac).flatMap((m) => ['-v', shellQuote(m)]).join(' ');
        return `${quoteRemotePath(dockerBin)} run --rm${mounts ? ` ${mounts}` : ''} ${shellQuote(image)} sh -lc ${shellQuote(script)}`;
    }
    if (activation === 'apptainer' || activation === 'image') {
        const image = String(ac.image || record.address || '').trim();
        const mounts = normalizeMounts(ac).flatMap((m) => ['--bind', shellQuote(m)]).join(' ');
        const appBin = quoteRemotePath(String(ac.apptainer_bin || ac.apptainer || 'apptainer'));
        return `${appBin} exec${mounts ? ` ${mounts}` : ''} ${shellQuote(image)} sh -lc ${shellQuote(script)}`;
    }
    return `${envPrefix}${shell}`;
}

async function runHelpBatch(record, args, timeoutMs) {
    const exe = quoteRemotePath(resolveCommand(record));
    const script = args.map((arg, index) => {
        const suffix = arg === '<空>' ? '' : ` ${shellQuote(arg)}`;
        return `printf '\\n@@BSH_${index}_S@@\\n'; ${exe}${suffix} 2>&1; printf '\\n@@BSH_${index}_E@@%s\\n' "$?";`;
    }).join('\n');
    const command = buildHelpBatchCommand(record, script);
    const result = await executeCommand(`bash -lc ${shellQuote(command)}`, {
        background: false,
        timeout: Math.min(120000, Math.max(1000, Number(timeoutMs) || 8000) * args.length),
    });
    const text = `${result.stdout || ''}\n${result.stderr || ''}`;
    const parsed = {};
    const regex = /@@BSH_(\d+)_S@@\n([\s\S]*?)@@BSH_\1_E@@(-?\d+)/g;
    let match;
    while ((match = regex.exec(text)) !== null) {
        const index = Number(match[1]);
        const arg = args[index];
        if (!arg) continue;
        parsed[arg] = {
            output: String(match[2] || '').trim(),
            code: Number(match[3]),
        };
    }
    return Object.keys(parsed).length ? parsed : null;
}

export async function detectHelpParameters({
    name,
    address,
    check_target,
    activation_type = 'local',
    activation_config = {},
    check_config = {},
    timeoutMs = 8000,
} = {}) {
    const record = {
        name: String(name || '').trim(),
        address: String(address || '').trim(),
        check_target: String(check_target || '').trim(),
        activation_type,
        activation_config: activation_config || {},
        check_method: 'command',
        check_config: check_config || {},
    };
    if (!record.name) return { success: false, found: false, commands: [], message: '未配置软件命令' };

    const errorPattern = /(unrecognized option|invalid option|unknown option|illegal option|unrecognized command|unknown command|invalid command|command not found|no such file or directory|error:)/i;
    const helpPattern = /(^|\n)\s*(usage|用法|options?|帮助|help)\b/i;
    const isValidHelp = (output, code) => {
        if (!output || errorPattern.test(output)) return false;
        // 显式帮助参数只要产生了输出就视为有效；很多工具帮助输出后返回非 0
        return true;
    };

    const helpArgs = ['<空>', '--help', '-h', '-help', 'help'];
    let batchResults = null;
    if (record.check_method !== 'python') {
        try {
            batchResults = await runHelpBatch(record, helpArgs, timeoutMs);
        } catch (_) {}
    }

    const runOne = async (arg) => {
        if (batchResults && batchResults[arg]) return batchResults[arg];
        const command = buildCommand({
            ...record,
            check_config: { ...record.check_config, args: arg === '<空>' ? '' : arg },
        });
        const result = await executeCommand(`bash -lc ${shellQuote(command)}`, {
            background: false,
            timeout: Math.max(1000, Number(timeoutMs) || 8000),
        });
        return {
            output: `${result.stdout || ''}\n${result.stderr || ''}`.trim(),
            code: typeof result.code === 'number' ? result.code : (result.success ? 0 : -1),
        };
    };

    const commands = [];
    const contents = {};
    const seen = new Set();
    let bareResult = { output: '', code: -1 };
    try {
        bareResult = await runOne('<空>');
    } catch (_) {}
    for (const arg of ['--help', '-h', '-help', 'help']) {
        try {
            const result = await runOne(arg);
            const key = result.output.replace(/\s+/g, ' ').trim();
            if (isValidHelp(result.output, result.code)
                && !seen.has(key)) {
                seen.add(key);
                commands.push(arg);
                contents[arg] = {
                    content: result.output,
                    format: 'text',
                    updated_at: new Date().toISOString(),
                };
            }
        } catch (_) {}
    }
    if (commands.length === 0
        && bareResult.output
        && !errorPattern.test(bareResult.output)
        && (bareResult.code === 0 || helpPattern.test(bareResult.output))) {
        commands.push('<空>');
        contents['<空>'] = {
            content: bareResult.output,
            format: 'text',
            updated_at: new Date().toISOString(),
        };
    }
    return {
        success: commands.length > 0,
        found: commands.length > 0,
        commands,
        contents,
        message: commands.length > 0 ? '' : '未找到可用的帮助参数',
    };
}

export async function checkSoftwareInterface(id) {
    const saved = await getSoftwareInterface(id);
    if (!saved) throw new Error('软件接口不存在');
    const record = saved;
    if (record.check_method === 'python') {
        const module = String(record.check_config?.python_module || record.activation_config?.module || record.address || '').trim();
        if (!module) throw new Error('未配置 Python 模块名');
    } else if (!String(record.name || '').trim()) {
        throw new Error('未配置软件命令，无法执行存在性检测');
    }

    const timeout = Math.max(1000, Number(record.check_timeout_ms) || 8000);

    // 第一步：严格检查命令 / 模块 / 镜像是否存在
    const existsCommand = buildExistenceCheck(record);
    const existsResult = await executeCommand(`bash -lc ${shellQuote(existsCommand)}`, { background: false, timeout });
    const existsCode = typeof existsResult.code === 'number'
        ? existsResult.code
        : (existsResult.success ? 0 : -1);
    if (existsCode !== 0) {
        const detail = (existsResult.stderr || existsResult.stdout || existsResult.error || '').trim().slice(0, 400);
        return updateSoftwareInterfaceCheck(id, {
            check_status: 'missing',
            check_message: detail ? `未找到软件：${detail}` : '未找到软件命令或运行环境',
            last_checked_at: new Date().toISOString(),
        });
    }

    // 第二步：执行版本命令
    const command = buildCommand(record);
    const result = await executeCommand(`bash -lc ${shellQuote(command)}`, { background: false, timeout });
    const output = `${result.stdout || ''}\n${result.stderr || ''}`.trim();
    const code = typeof result.code === 'number' ? result.code : (result.success ? 0 : -1);
    let version = code === 0 ? normalizeVersion(parseVersion(output, record.check_config)) : '';
    if (code === 0 && !version && record.check_method === 'python') {
        version = String(result.stdout || '').split(/\r?\n/).map((s) => s.trim()).find(Boolean) || '';
    }
    let status = 'ok';
    let message = version ? `版本：${version}` : '已找到软件，但未能从输出解析版本';
    if (code !== 0) {
        status = 'error';
        message = (result.stderr || result.stdout || result.error || `退出码 ${code}`).trim().slice(0, 500);
    } else if (!version) {
        status = 'error';
    }

    const patch = {
        check_status: status,
        check_message: message,
        last_checked_at: new Date().toISOString(),
    };
    if (version && record.version_source !== 'manual') patch.version = version;
    return updateSoftwareInterfaceCheck(id, patch);
}
