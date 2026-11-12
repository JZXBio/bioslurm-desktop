// electron/services/softwareInterface/checker.js
import { executeCommand } from '../ssh/SSHCommandExecutor.js';
import { getSoftwareInterface, updateSoftwareInterfaceCheck } from '../database/repositories/SoftwareInterfaceRepository.js';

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
    if (ac.module_init) {
        const init = String(ac.module_init).trim();
        parts.push(/^source\s/.test(init) ? init : `source ${shellQuote(init)}`);
    }
    if (ac.module_use) parts.push(`module use ${shellQuote(ac.module_use)}`);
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
    return py;
}

function resolveCommand(record) {
    const name = String(record.name || '').trim();
    const address = String(record.address || '').trim();
    if (!name) return '';
    if (!address) return name;
    if (address.endsWith(`/${name}`) || address.endsWith(`\\${name}`)) return address;
    return `${address.replace(/[\\/]+$/, '')}/${name}`;
}

function buildCommand(record) {
    const ac = record.activation_config || {};
    const cc = record.check_config || {};
    const args = splitArgs(cc.args || '').map(shellQuote).join(' ');
    const activation = String(record.activation_type || 'local');
    const method = String(record.check_method || 'command');
    const envPrefix = String(ac.env_command || '').trim() ? `${String(ac.env_command).trim()} && ` : '';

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
        : addressCheck;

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

export async function probeToolAddress({ path, args = 'info', timeoutMs = 8000 } = {}) {
    const exe = String(path || '').trim();
    if (!exe) return { success: false, found: false, message: '未填写工具路径', checkedAt: new Date().toISOString() };
    const isModule = /^module\s+load\s+/.test(exe);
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
    let version = code === 0 ? parseVersion(output, record.check_config || {}) : '';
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
