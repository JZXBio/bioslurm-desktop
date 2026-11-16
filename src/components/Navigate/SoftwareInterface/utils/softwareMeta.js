export const ACTIVATION_OPTIONS = [
    ['local', '无（默认）'],
    ['conda', 'Conda 环境'],
    ['module', 'Environment Module'],
    ['apptainer', 'Apptainer / Singularity'],
    ['docker', 'Docker 镜像'],
    ['direct', '手动进入环境'],
];

export const ACTIVATION_LABELS = Object.fromEntries(ACTIVATION_OPTIONS);

export const EMPTY_SOFT = {
    id: '', user_uuid: '', name: '', address: '', note: '',
    activation_type: 'local', activation_config: {},
    version: '', version_source: 'manual', check_mode: 'manual',
    check_method: 'command', check_config: {}, check_timeout_ms: 8000,
};

export const EMPTY_DETECT = {
    id: '', name: '', description: '', activation_type: 'local',
    activation_config: {}, check_method: 'command', check_config: {}, check_timeout_ms: 8000,
};

export const SOFTWARE_LIST_COLUMNS = [
    { key: 'name', label: '命令', width: 150, minWidth: 90 },
    { key: 'env', label: '运行环境', width: 110, minWidth: 80 },
    { key: 'env_detail', label: '具体环境', width: 130, minWidth: 90 },
    { key: 'version', label: '版本', width: 118, minWidth: 90 },
    { key: 'target', label: '路径', width: 260, minWidth: 120 },
    { key: 'check', label: '检测', width: 84, minWidth: 70 },
    { key: 'time', label: '检测时间', width: 150, minWidth: 120 },
    { key: 'note', label: '备注', width: 150, minWidth: 80 },
];

export function normalizeLegacyActivation(record) {
    if (!record || (record.activation_type !== 'python' && record.activation_type !== 'r')) return record;
    const ac = record.activation_config || {};
    const fallbackPath = record.activation_type === 'python'
        ? (ac.python || '')
        : (ac.rscript || '');
    return {
        ...record,
        activation_type: 'local',
        address: record.address || fallbackPath,
    };
}

export function activationDetail(record) {
    const ac = record.activation_config || {};
    switch (record.activation_type) {
        case 'conda': return ac.env ? `Conda · ${ac.env}` : 'Conda 环境';
        case 'python': return ac.python ? `Python · ${String(ac.python).split('/').filter(Boolean).pop()}` : 'Python 环境';
        case 'r': return ac.rscript ? `R · ${String(ac.rscript).split('/').filter(Boolean).pop()}` : 'R 环境';
        case 'module': return ac.module ? `Module · ${ac.module}` : 'Environment Module';
        case 'docker': return ac.image ? `Docker · ${ac.image}` : 'Docker 镜像';
        case 'apptainer': return ac.image ? `SIF · ${String(ac.image).split('/').filter(Boolean).pop()}` : 'Apptainer 镜像';
        case 'direct': return ac.env_command ? '手动进入环境' : '直接运行';
        default: return ACTIVATION_LABELS[record.activation_type] || '本地';
    }
}

export function activationSubDetail(record) {
    const ac = record.activation_config || {};
    switch (record.activation_type) {
        case 'conda': return String(ac.env || '').trim();
        case 'module': return String(ac.module || '').trim();
        case 'docker': return String(ac.image || '').trim();
        case 'apptainer': return String(ac.image || '').split('/').filter(Boolean).pop() || '';
        default: return '';
    }
}

export function checkBadge(record) {
    if (record.check_status === 'ok') return { label: '检测通过', cls: 'bg-[#e8f7ee] text-[#2f7d4a] border-[#c8e6d3]' };
    if (record.check_status === 'missing') return { label: '检测失败', cls: 'bg-[#fdecec] text-[#b03030] border-[#f0c8c8]' };
    return { label: '未检测', cls: 'bg-[#f2f2f2] text-[#888] border-[#e0e0e0]' };
}

export function getHelpCommands(record) {
    const direct = Array.isArray(record?.help_commands) ? record.help_commands.filter(Boolean) : [];
    if (direct.length) return direct;
    const cc = record?.check_config || {};
    const list = Array.isArray(cc.help_commands) ? cc.help_commands.filter(Boolean) : [];
    if (list.length) return list;
    const single = String(cc.help_command || '').trim();
    return single ? [single] : [];
}
