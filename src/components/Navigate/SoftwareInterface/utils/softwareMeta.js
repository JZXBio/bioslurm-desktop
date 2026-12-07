import i18n from '../../../../i18n';

const ACTIVATIONS = [
    ['local', 'actNone'],
    ['conda', 'actConda'],
    ['module', null],
    ['apptainer', 'apptainerImage'],
    ['docker', 'actDocker'],
    ['direct', 'actDirect'],
];

export const ACTIVATION_OPTIONS = ACTIVATIONS.map(([value, key]) => {
    const pair = [value];
    Object.defineProperty(pair, 1, { enumerable: true, get: () => (key ? i18n.t(`softwareInterfaceList.${key}`) : 'Environment Module') });
    return pair;
});

export const ACTIVATION_LABELS = {};
for (const [value, key] of ACTIVATIONS) {
    Object.defineProperty(ACTIVATION_LABELS, value, {
        enumerable: true,
        get: () => (key ? i18n.t(`softwareInterfaceList.${key}`) : 'Environment Module'),
    });
}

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

const column = (key, labelKey, width, minWidth) => ({
    key,
    get label() { return i18n.t(`softwareInterfaceList.${labelKey}`); },
    width,
    minWidth,
});

export const SOFTWARE_LIST_COLUMNS = [
    column('name', 'colCommand', 150, 90),
    column('env', 'colEnv', 110, 80),
    column('env_detail', 'colEnvDetail', 130, 90),
    column('version', 'colVersion', 118, 90),
    column('target', 'colPath', 260, 120),
    column('check', 'colCheck', 84, 70),
    column('time', 'colTime', 150, 120),
    column('note', 'colNote', 150, 80),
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
        case 'conda': return ac.env ? `Conda · ${ac.env}` : i18n.t('softwareInterfaceList.actConda');
        case 'python': return ac.python ? `Python · ${String(ac.python).split('/').filter(Boolean).pop()}` : i18n.t('softwareInterfaceList.pythonEnv');
        case 'r': return ac.rscript ? `R · ${String(ac.rscript).split('/').filter(Boolean).pop()}` : i18n.t('softwareInterfaceList.rEnv');
        case 'module': return ac.module ? `Module · ${ac.module}` : 'Environment Module';
        case 'docker': return ac.image ? `Docker · ${ac.image}` : i18n.t('softwareInterfaceList.actDocker');
        case 'apptainer': return ac.image ? `SIF · ${String(ac.image).split('/').filter(Boolean).pop()}` : i18n.t('softwareInterfaceList.apptainerImage');
        case 'direct': return ac.env_command ? i18n.t('softwareInterfaceList.actDirect') : i18n.t('softwareInterfaceList.directRun');
        default: return ACTIVATION_LABELS[record.activation_type] || i18n.t('softwareInterfaceList.local');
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
    if (record.check_status === 'ok') return { label: i18n.t('softwareInterfaceList.checkPassed'), cls: 'bg-[#e8f7ee] text-[#2f7d4a] border-[#c8e6d3]' };
    if (record.check_status === 'missing') return { label: i18n.t('softwareInterfaceList.checkFailed'), cls: 'bg-[#fdecec] text-[#b03030] border-[#f0c8c8]' };
    return { label: i18n.t('softwareInterfaceList.notChecked'), cls: 'bg-[#f2f2f2] text-[#888] border-[#e0e0e0]' };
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
