// src/components/Navigate/SoftwareInterface/SoftwareInterfaceWorkspace.jsx
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import useServerUserSoftwareStore from '../../../store/serverUserSoftwareStore';
import { formatRelativeTime } from '../SoftwareBase/utils/time';
import { RenameIcon, DeleteIcon } from '../../icons/ContextMenu';

const ACTIVATION_OPTIONS = [
    ['local', '无（默认）'],
    ['conda', 'Conda 环境'],
    ['python', 'Python 环境'],
    ['r', 'R 环境'],
    ['module', 'Environment Module'],
    ['apptainer', 'Apptainer / Singularity'],
    ['docker', 'Docker 镜像'],
    ['direct', '手动进入环境'],
];

const EMPTY_SOFT = {
    id: '', user_uuid: '', name: '', address: '', note: '',
    activation_type: 'local', activation_config: {},
    version: '', version_source: 'manual', check_mode: 'manual',
    check_method: 'command', check_config: {}, check_timeout_ms: 8000,
};
const EMPTY_DETECT = {
    id: '', name: '', description: '', activation_type: 'local',
    activation_config: {}, check_method: 'command', check_config: {}, check_timeout_ms: 8000,
};

// 修改前面的步骤后，后面的内容必须重新填写
function clearAfterStep(draft, step) {
    const next = { ...draft };
    if (step <= 1) {
        next.name = '';
        next.address = '';
        next.note = '';
        next.version = '';
    } else if (step === 2) {
        next.address = '';
        next.note = '';
        next.version = '';
    }
    return next;
}

export default function SoftwareInterfaceWorkspace({ connected = false }) {
    const userUuid = (() => {
        try { return localStorage.getItem('bioslurm_user_uuid') || ''; } catch { return ''; }
    })();
    const [tab, setTab] = useState('all');
    const [viewMode, setViewMode] = useState('card');
    const [keyword, setKeyword] = useState('');
    const [software, setSoftware] = useState([]);
    const [windows, setWindows] = useState([]);
    const [history, setHistory] = useState([]);
    const [dockerImages, setDockerImages] = useState([]);
    const [dockerLoading, setDockerLoading] = useState(false);
    const [dockerPathStatus, setDockerPathStatus] = useState({});
    const [condaPathStatus, setCondaPathStatus] = useState({});
    const [apptainerPathStatus, setApptainerPathStatus] = useState({});
    const [dockerNewPath, setDockerNewPath] = useState('');
    const [activeKey, setActiveKey] = useState('');
    const [ctxMenu, setCtxMenu] = useState(null);
    const [pendingDelete, setPendingDelete] = useState(null);
    const [loading, setLoading] = useState(false);
    const condaConfig = useServerUserSoftwareStore((s) => s.pathConfig?.conda);
    const condaData = useServerUserSoftwareStore((s) => s.data?.conda);
    const dockerConfig = useServerUserSoftwareStore((s) => s.pathConfig?.docker);
    const dockerData = useServerUserSoftwareStore((s) => s.data?.docker);
    const sifData = useServerUserSoftwareStore((s) => s.data?.sif);
    const apptainerConfig = useServerUserSoftwareStore((s) => s.pathConfig?.apptainer);
    const loadPathConfig = useServerUserSoftwareStore((s) => s.loadPathConfig);
    const addPath = useServerUserSoftwareStore((s) => s.addPath);
    const removePath = useServerUserSoftwareStore((s) => s.removePath);
    const scanConda = useServerUserSoftwareStore((s) => s.scan);
    const hasCondaWindow = windows.some((w) => w.draft?.activation_type === 'conda');
    const hasDockerWindow = windows.some((w) => w.draft?.activation_type === 'docker');
    const hasApptainerWindow = windows.some((w) => w.draft?.activation_type === 'apptainer');

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const s = connected
                ? await window.electronAPI.softwareInterfaceList(keyword, userUuid)
                : { success: true, records: [] };
            if (s?.success) setSoftware(s.records || []);
        } finally {
            setLoading(false);
        }
    }, [keyword, userUuid, connected]);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        load();
    }, [connected]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        loadPathConfig('conda');
    }, [loadPathConfig]);

    useEffect(() => {
        if (!hasCondaWindow) return undefined;
        let cancelled = false;
        (async () => {
            await loadPathConfig('conda');
            if (!cancelled) await scanConda('conda');
        })();
        return () => { cancelled = true; };
    }, [hasCondaWindow, loadPathConfig, scanConda]);

    const condaPaths = useMemo(() => {
        const defaults = condaConfig?.defaults || [];
        const extra = condaConfig?.extra || [];
        const scanned = (condaData?.items || [])
            .filter((it) => it.item_type === 'root' && it.source_root)
            .map((it) => it.source_root);
        const remainingDefaults = defaults.filter((d) => {
            const rel = String(d).replace(/^~/, '');
            return !scanned.some((s) => s === d || (rel && s.endsWith(rel)));
        });
        return Array.from(new Set([...scanned, ...remainingDefaults, ...extra].filter(Boolean)));
    }, [condaConfig, condaData]);

    const visibleCondaPaths = condaPaths.filter((path) => {
        if ((condaConfig?.extra || []).includes(path)) return true;
        const st = condaPathStatus[path];
        return !st || st.checking || st.found;
    });

    const apptainerPaths = Array.from(new Set([
        ...(apptainerConfig?.defaults?.length ? apptainerConfig.defaults : ['apptainer', 'singularity']),
        ...(apptainerConfig?.extra || []),
    ].filter(Boolean)));
    const visibleApptainerPaths = apptainerPaths.filter((path) => {
        if ((apptainerConfig?.extra || []).includes(path)) return true;
        const st = apptainerPathStatus[path];
        return !st || st.checking || st.found;
    });

    useEffect(() => {
        if (!hasDockerWindow) return undefined;
        let cancelled = false;
        (async () => {
            await loadPathConfig('docker');
            if (!cancelled) await scanConda('docker');
        })();
        return () => { cancelled = true; };
    }, [hasDockerWindow, loadPathConfig, scanConda]);

    const dockerPaths = useMemo(() => {
        const scanned = (dockerData?.items || [])
            .filter((it) => it.item_type === 'root' && it.source_root)
            .map((it) => it.source_root);
        return Array.from(new Set([
            ...scanned,
            ...(dockerConfig?.defaults || []),
            ...(dockerConfig?.extra || []),
        ].filter(Boolean)));
    }, [dockerData, dockerConfig]);

    const dockerWindow = windows.find((w) => w.draft?.activation_type === 'docker');
    const activeDockerRoot = dockerWindow?.draft?.activation_config?.docker_root || dockerPaths[0] || '';

    useEffect(() => {
        if (!hasDockerWindow || !activeDockerRoot) {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setDockerImages([]);
            return undefined;
        }
        let cancelled = false;
        setDockerLoading(true);
        window.electronAPI.scannerGetEnvPackages({ envPath: activeDockerRoot, type: 'docker' })
            .then((res) => {
                if (cancelled) return;
                setDockerImages(res?.success ? (res.packages || []) : []);
            })
            .catch(() => { if (!cancelled) setDockerImages([]); })
            .finally(() => { if (!cancelled) setDockerLoading(false); });
        return () => { cancelled = true; };
    }, [hasDockerWindow, activeDockerRoot]);

    const addCondaPath = async (win) => {
        const path = String(win.condaNewPath || '').trim();
        if (!path) return;
        const ok = await addPath('conda', path);
        if (!ok) {
            updateWindow(win.key, { message: '添加 Conda 地址失败' });
            return;
        }
        await scanConda('conda');
        patchAc(win.key, 'conda_root', path);
        patchAc(win.key, 'conda', `${path.replace(/\/$/, '')}/bin/conda`);
        updateWindow(win.key, { condaNewPath: '', condaAdding: false });
    };

    const dockerPathKey = dockerPaths.join('|');
    const condaPathKey = condaPaths.join('|');

    useEffect(() => {
        if (!hasCondaWindow) return undefined;
        let cancelled = false;
        condaPaths.forEach((path) => {
            if (condaPathStatus[path] && !condaPathStatus[path].checking) return;
            setCondaPathStatus((prev) => ({ ...prev, [path]: { checking: true } }));
            window.electronAPI.softwareInterfaceProbeTool({ path: `${path.replace(/\/$/, '')}/bin/conda`, args: '--version' })
                .then((res) => {
                    if (cancelled) return;
                    setCondaPathStatus((prev) => ({
                        ...prev,
                        [path]: {
                            checking: false,
                            found: !!res?.found,
                            message: res?.message || '',
                            checkedAt: res?.checkedAt || '',
                        },
                    }));
                })
                .catch((e) => {
                    if (cancelled) return;
                    setCondaPathStatus((prev) => ({ ...prev, [path]: { checking: false, found: false, message: e.message, checkedAt: '' } }));
                });
        });
        return () => { cancelled = true; };
    }, [hasCondaWindow, condaPathKey]);

    const apptainerPathKey = apptainerPaths.join('|');

    useEffect(() => {
        if (!hasApptainerWindow) return undefined;
        let cancelled = false;
        (async () => {
            await loadPathConfig('apptainer');
            await loadPathConfig('sif');
            if (!cancelled) await scanConda('sif');
        })();
        return () => { cancelled = true; };
    }, [hasApptainerWindow, loadPathConfig, scanConda]);

    useEffect(() => {
        if (!hasApptainerWindow) return undefined;
        let cancelled = false;
        apptainerPaths.forEach((path) => {
            if (apptainerPathStatus[path] && !apptainerPathStatus[path].checking) return;
            setApptainerPathStatus((prev) => ({ ...prev, [path]: { checking: true } }));
            window.electronAPI.softwareInterfaceProbeTool({ path, args: '--version' })
                .then((res) => {
                    if (cancelled) return;
                    setApptainerPathStatus((prev) => ({
                        ...prev,
                        [path]: {
                            checking: false,
                            found: !!res?.found,
                            message: res?.message || '',
                            checkedAt: res?.checkedAt || '',
                        },
                    }));
                })
                .catch((e) => {
                    if (cancelled) return;
                    setApptainerPathStatus((prev) => ({ ...prev, [path]: { checking: false, found: false, message: e.message, checkedAt: '' } }));
                });
        });
        return () => { cancelled = true; };
    }, [hasApptainerWindow, apptainerPathKey]);

    const recheckApptainer = async (path) => {
        if (!path) return;
        setApptainerPathStatus((prev) => ({ ...prev, [path]: { checking: true } }));
        const res = await window.electronAPI.softwareInterfaceProbeTool({ path, args: '--version' });
        setApptainerPathStatus((prev) => ({
            ...prev,
            [path]: {
                checking: false,
                found: !!res?.found,
                message: res?.message || '',
                checkedAt: res?.checkedAt || '',
            },
        }));
    };

    const addApptainerPath = async (win) => {
        const path = String(win.apptainerNewPath || '').trim();
        if (!path) return;
        const ok = await addPath('apptainer', path);
        if (!ok) {
            updateWindow(win.key, { message: '添加 Apptainer 地址失败' });
            return;
        }
        await loadPathConfig('apptainer');
        updateWindow(win.key, { apptainerNewPath: '', apptainerAdding: false });
    };

    const addSifDir = async (win) => {
        const path = String(win.sifNewPath || '').trim();
        if (!path) return;
        const ok = await addPath('sif', path);
        if (!ok) {
            updateWindow(win.key, { message: '添加 SIF 镜像目录失败' });
            return;
        }
        await scanConda('sif');
        updateWindow(win.key, { sifNewPath: '', sifAdding: false });
    };

    const recheckCondaPath = async (path) => {        if (!path) return;
        setCondaPathStatus((prev) => ({ ...prev, [path]: { checking: true } }));
        const res = await window.electronAPI.softwareInterfaceProbeTool({
            path: `${path.replace(/\/$/, '')}/bin/conda`,
            args: '--version',
        });
        setCondaPathStatus((prev) => ({
            ...prev,
            [path]: {
                checking: false,
                found: !!res?.found,
                message: res?.message || '',
                checkedAt: res?.checkedAt || '',
            },
        }));
    };

    useEffect(() => {
        if (!hasDockerWindow || dockerWindow?.editing) return undefined;
        let cancelled = false;
        dockerPaths.forEach((path) => {
            if (dockerPathStatus[path] && !dockerPathStatus[path].checking) return;
            setDockerPathStatus((prev) => ({ ...prev, [path]: { checking: true } }));
            window.electronAPI.softwareInterfaceProbeTool({ path, args: 'info' })
                .then((res) => {
                    if (cancelled) return;
                    setDockerPathStatus((prev) => ({
                        ...prev,
                        [path]: {
                            checking: false,
                            found: !!res?.found,
                            message: res?.message || '',
                            checkedAt: res?.checkedAt || '',
                        },
                    }));
                })
                .catch((e) => {
                    if (cancelled) return;
                    setDockerPathStatus((prev) => ({ ...prev, [path]: { checking: false, found: false, message: e.message, checkedAt: '' } }));
                });
        });
        return () => { cancelled = true; };
    }, [hasDockerWindow, dockerWindow?.editing, dockerPathKey]);

    const recheckDockerPath = async (path, win = null) => {
        if (!path) return;
        setDockerPathStatus((prev) => ({ ...prev, [path]: { checking: true } }));
        const res = await window.electronAPI.softwareInterfaceProbeTool({ path, args: 'info' });
        setDockerPathStatus((prev) => ({
            ...prev,
            [path]: {
                checking: false,
                found: !!res?.found,
                message: res?.message || '',
                checkedAt: res?.checkedAt || '',
            },
        }));

        // 重新检测镜像列表，并确认已选镜像仍然存在
        setDockerLoading(true);
        try {
            const imgRes = await window.electronAPI.scannerGetEnvPackages({ envPath: path, type: 'docker' });
            const list = imgRes?.success ? (imgRes.packages || []) : [];
            setDockerImages(list);
            const selected = win?.draft?.activation_config?.image || '';
            if (selected) {
                const exists = list.some((img) => `${img.name}:${img.version}` === selected);
                if (!exists) {
                    if (win) {
                        updateWindow(win.key, {
                            draft: {
                                ...win.draft,
                                activation_config: { ...(win.draft.activation_config || {}), image: '' },
                            },
                            dockerImageMessage: '之前选择的镜像已不存在，请重新选择',
                        });
                    }
                } else if (win) {
                    updateWindow(win.key, { dockerImageMessage: '' });
                }
            }
        } finally {
            setDockerLoading(false);
        }
    };

    const addDockerPath = async (win) => {
        const path = String(dockerNewPath || '').trim();
        if (!path) return;
        const ok = await addPath('docker', path);
        if (!ok) {
            updateWindow(win.key, { message: '添加 Docker 地址失败' });
            return;
        }
        await scanConda('docker');
        patchAc(win.key, 'docker_root', path);
        patchAc(win.key, 'docker', path);
        setDockerNewPath('');
        updateWindow(win.key, { dockerAdding: false });
    };

    const removeDockerPath = async (win, path) => {
        const ok = await removePath('docker', path);
        if (!ok) {
            updateWindow(win.key, { message: '删除 Docker 地址失败' });
            return;
        }
        if (win.draft.activation_config?.docker_root === path) {
            patchAc(win.key, 'docker_root', '');
            patchAc(win.key, 'docker', '');
            patchAc(win.key, 'image', '');
        }
    };

    const removeCondaPath = async (win, path) => {
        const ok = await removePath('conda', path);
        if (!ok) {
            updateWindow(win.key, { message: '删除 Conda 地址失败' });
            return;
        }
        if (win.draft.activation_config?.conda_root === path) {
            patchAc(win.key, 'conda_root', '');
            patchAc(win.key, 'conda', '');
        }
    };

    const addHistory = (entry) => setHistory((prev) => {
        if (!entry.id) return prev;
        const next = prev.filter((h) => h.id !== entry.id);
        return [{ ...entry, at: new Date().toISOString() }, ...next].slice(0, 10);
    });

    const openContextMenu = (e, record) => {
        e.preventDefault();
        e.stopPropagation();
        setCtxMenu({ x: e.clientX, y: e.clientY, record });
    };

    const deleteRecord = (record) => {
        if (!record?.id) return;
        setPendingDelete({ record });
    };

    const confirmDelete = async () => {
        const pending = pendingDelete;
        if (!pending?.record?.id) return;
        const res = await window.electronAPI.softwareInterfaceDelete(pending.record.id);
        if (!res?.success) {
            setPendingDelete({ ...pending, error: res?.error || '删除失败' });
            return;
        }
        if (pending.editorKey) closeWindow(pending.editorKey);
        else setWindows((prev) => prev.filter((w) => w.draft?.id !== pending.record.id));
        setPendingDelete(null);
        setCtxMenu(null);
        await load();
    };

    useEffect(() => {
        if (!ctxMenu) return undefined;
        const close = () => setCtxMenu(null);
        document.addEventListener('mousedown', close);
        return () => document.removeEventListener('mousedown', close, true);
    }, [ctxMenu]);

    const openEditor = (editorKind, record = null) => {
        if (editorKind === 'software' && !connected) return;
        const key = `${editorKind}:${record?.id || 'new'}`;
        const initialProbe = record?.last_checked_at
            ? {
                found: record.check_status === 'ok',
                message: record.check_message || '',
                target: record.check_target || (record.address
                    ? `${record.address.replace(/[\\/]+$/, '')}/${record.name}`
                    : record.name),
                checkedAt: new Date(record.last_checked_at).toLocaleString(),
            }
            : null;
        setWindows((prev) => {
            const exists = prev.find((w) => w.key === key);
            if (exists) return prev.map((w) => (w.key === key ? { ...w, minimized: false } : w));
            const idx = prev.length;
            return [...prev, {
                key,
                editorKind,
                draft: record
                    ? { ...(editorKind === 'software' ? EMPTY_SOFT : EMPTY_DETECT), ...record }
                    : { ...(editorKind === 'software' ? EMPTY_SOFT : EMPTY_DETECT), user_uuid: userUuid },
                x: 120 + (idx % 4) * 24,
                y: 70 + (idx % 4) * 20,
                w: 640,
                autoHeight: true,
                h: null,
                minimized: false,
                message: '',
                wizardStep: editorKind === 'software' ? (record ? 5 : 1) : 0,
                wizardMaxStep: record ? 5 : 1,
                editing: !!record,
                wizardAddressMode: 'default',
                wizardProbe: initialProbe,
                condaMenuOpen: false,
                condaAdding: false,
                sifAdding: false,
                sifNewPath: '',
                apptainerAdding: false,
                apptainerNewPath: '',
                condaNewPath: '',
                condaMenuPos: null,
                dockerAdding: false,
            }];
        });
        setActiveKey(key);
    };

    const openHistory = (h) => {
        if (!h.id) return;
        const list = software;
        const record = list.find((r) => r.id === h.id);
        if (record) openEditor(h.type, record);
    };

    const updateWindow = (key, patch) => setWindows((prev) => prev.map((w) => (w.key === key ? { ...w, ...patch } : w)));
    const closeWindow = (key) => {
        setWindows((prev) => prev.filter((w) => w.key !== key));
        if (activeKey === key) setActiveKey('');
    };

    const startDrag = (e, win) => {
        if (win.minimized || e.target.closest?.('button,input,select,textarea')) return;
        e.preventDefault();
        setActiveKey(win.key);
        const sx = e.clientX; const sy = e.clientY; const ox = win.x; const oy = win.y;
        const onMove = (ev) => setWindows((prev) => prev.map((w) => (w.key === win.key
            ? { ...w, x: Math.max(0, ox + ev.clientX - sx), y: Math.max(0, oy + ev.clientY - sy) }
            : w)));
        const onUp = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const startResize = (e, win) => {
        e.preventDefault();
        e.stopPropagation();
        setActiveKey(win.key);
        const box = e.currentTarget.closest('[data-siw-window]');
        const sx = e.clientX; const sy = e.clientY;
        const ow = win.w;
        const oh = win.autoHeight ? (box?.offsetHeight || 0) : win.h;
        setWindows((prev) => prev.map((w) => (w.key === win.key ? { ...w, autoHeight: false, h: oh } : w)));
        const onMove = (ev) => setWindows((prev) => prev.map((w) => (w.key === win.key
            ? { ...w, autoHeight: false, w: Math.max(520, ow + ev.clientX - sx), h: Math.max(180, oh + ev.clientY - sy) }
            : w)));
        const onUp = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const patchDraft = (key, patch) => setWindows((prev) => prev.map((w) => {
        if (w.key !== key) return w;
        const shouldClear = !!w.wizardStep;
        const base = shouldClear ? clearAfterStep(w.draft, w.wizardStep) : w.draft;
        return {
            ...w,
            draft: { ...base, ...patch },
            wizardProbe: shouldClear ? null : w.wizardProbe,
            wizardMaxStep: shouldClear ? w.wizardStep : w.wizardMaxStep,
        };
    }));
    const patchAc = (key, k, v) => setWindows((prev) => prev.map((w) => {
        if (w.key !== key) return w;
        const shouldClear = !!w.wizardStep;
        const base = shouldClear ? clearAfterStep(w.draft, w.wizardStep) : w.draft;
        return {
            ...w,
            draft: {
                ...base,
                activation_config: { ...(base.activation_config || {}), [k]: v },
            },
            wizardProbe: shouldClear ? null : w.wizardProbe,
            wizardMaxStep: shouldClear ? w.wizardStep : w.wizardMaxStep,
        };
    }));
    const patchCc = (key, k, v) => setWindows((prev) => prev.map((w) => (w.key === key
        ? { ...w, draft: { ...w.draft, check_config: { ...(w.draft.check_config || {}), [k]: v } } }
        : w)));

    const saveWindow = async (win) => {
        const isSoft = win.editorKind === 'software';
        if (isSoft && !win.draft.id && !connected) {
            updateWindow(win.key, { message: '请先连接远程服务器' });
            return;
        }
        if (isSoft && !win.draft.id && !userUuid) {
            updateWindow(win.key, { message: '正在识别当前服务器用户，请稍后再试' });
            return;
        }
        const ac = win.draft.activation_config || {};
        const imageName = String(ac.image || '').split('/').pop().split(':')[0];
        const finalName = String(win.draft.name || '').trim()
            || imageName
            || String(ac.env || '').trim()
            || String(ac.module || '').trim()
            || '未命名软件';
        updateWindow(win.key, { saveError: '' });
        try {
            const finalAc = { ...(win.draft.activation_config || {}) };
            if ((win.draft.activation_type === 'docker' || win.draft.activation_type === 'apptainer')
                && !(Array.isArray(finalAc.container_mounts) ? finalAc.container_mounts.length : finalAc.container_mounts)) {
                finalAc.container_mounts = ['/data'];
            }
            if (win.draft.activation_type === 'apptainer' && !finalAc.apptainer_bin) {
                finalAc.apptainer_bin = visibleApptainerPaths[0] || 'apptainer';
            }
            const res = await window.electronAPI.softwareInterfaceSave({
                ...win.draft,
                name: finalName,
                user_uuid: win.draft.user_uuid || userUuid,
                activation_config: finalAc,
                ...(win.wizardProbe ? {
                    check_status: win.wizardProbe.found ? 'ok' : 'missing',
                    check_message: win.wizardProbe.message || (win.wizardProbe.found ? '检测通过' : '未检测到'),
                    check_target: win.wizardProbe.target || '',
                    last_checked_at: win.wizardProbe.checkedAtISO || new Date().toISOString(),
                } : {}),
            });
            if (!res?.success) {
                updateWindow(win.key, { message: res?.error || '保存失败', saveError: res?.error || '保存失败' });
                return;
            }
            updateWindow(win.key, { draft: { ...win.draft, ...res.record }, message: '已保存' });
            addHistory({ type: win.editorKind, id: res.record.id, name: res.record.name, action: win.draft.id ? '编辑' : '新建' });
            await load();
            closeWindow(win.key);
        } catch (e) {
            updateWindow(win.key, { message: e.message, saveError: e.message });
        }
    };

    const deleteWindow = (win) => {
        if (!win.draft.id) { closeWindow(win.key); return; }
        setPendingDelete({ record: win.draft, editorKey: win.key });
    };

    const showSoftware = connected && (tab === 'all' || tab === 'software');
    const softwareUnavailable = !connected && tab === 'software';
    const totalCount = connected ? software.length : 0;
    const filteredSoftware = useMemo(() => software, [software]);

    const probeWizard = async (win) => {
        const d = win.draft;
        updateWindow(win.key, { message: '检测中...', wizardProbe: null, wizardProbing: true });
        try {
            const res = await window.electronAPI.softwareInterfaceProbeAddress({
                name: d.name,
                address: d.address || '',
                user_uuid: userUuid,
                software_interface_id: d.id || '',
                activation_type: d.activation_type,
                activation_config: d.activation_config || {},
                timeoutMs: d.check_timeout_ms || 8000,
            });
            const found = !!res?.found;
            updateWindow(win.key, {
                wizardProbe: {
                    found,
                    message: res?.message || '',
                    target: res?.target || '',
                    checkedAt: new Date().toLocaleString(),
                    checkedAtISO: new Date().toISOString(),
                },
                message: found ? '检测到软件' : (res?.message || '未检测到软件'),
                wizardProbing: false,
            });
            if (found) await load();
            return found;
        } catch (e) {
            updateWindow(win.key, {
                wizardProbe: { found: false, message: e.message },
                message: e.message,
                wizardProbing: false,
            });
            return false;
        }
    };

    return (
        <div className="relative h-full w-full flex min-h-0 bg-[#fafafa]">
            <style>{`
                .siw-input { height:24px; font-size:11px; border:1px solid #d8d8d8; border-radius:4px; padding:0 6px; background:#fff; color:#333; outline:none; min-width:0; }
                .siw-input:focus { border-color:#4a90d9; }
            `}</style>

            <div className="w-64 bg-[#f0f0f0] border-r border-[#d0d0d0] flex flex-col flex-shrink-0 min-h-0">
                <div className="p-2 pb-1 flex gap-1 flex-shrink-0">
                    <button
                        type="button"
                        onClick={() => openEditor('software', null)}
                        disabled={!connected}
                        className={`flex-1 py-1.5 rounded text-[12px] text-white transition-colors whitespace-nowrap shadow-sm ${connected ? 'bg-[#4a90d9] hover:bg-[#3a7bc8]' : 'bg-[#c8c8c8] cursor-not-allowed'}`}
                        title={connected ? '新建软件接口' : '请先连接远程服务器'}
                    >＋ 软件接口</button>
                </div>

                <div className="px-2 pb-2 flex-shrink-0">
                    <input
                        value={keyword}
                        onChange={(e) => setKeyword(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') load(); }}
                        placeholder="搜索软件..."
                        className="w-full bg-white border border-[#d0d0d0] rounded px-2 py-1 text-sm focus:outline-none focus:border-[#4a90d9]"
                    />
                </div>

                <div className="border-t border-[#d0d0d0] flex-1 min-h-0 flex flex-col">
                    <div className="px-2 py-1.5 flex items-center justify-between flex-shrink-0">
                        <span className="text-[11px] text-[#666] font-medium">历史编辑</span>
                        <div className="flex items-center gap-2">
                            <span className="text-[10px] text-[#999]">{history.length}/10</span>
                            {history.length > 0 && (
                                <button
                                    type="button"
                                    onClick={() => setHistory([])}
                                    className="text-[10px] text-[#888] hover:text-[#b03030]"
                                    title="清空历史编辑"
                                >清空</button>
                            )}
                        </div>
                    </div>
                    <div className="flex-1 overflow-y-auto thin-scrollbar px-1 pb-1">
                        {history.length === 0 && (
                            <div className="flex flex-col items-center justify-center h-full text-gray-400 select-none py-8">
                                <div className="text-[12px]">还没有编辑历史</div>
                                <div className="text-[11px] mt-1 text-center px-4">保存软件接口后会记录在这里</div>
                            </div>
                        )}
                        {history.map((h) => (
                            <div
                                key={h.id}
                                role="button"
                                tabIndex={0}
                                onClick={() => openHistory(h)}
                                className="group px-3 py-2 flex items-center gap-2 hover:bg-black/5 cursor-pointer transition-colors"
                                title={`软件接口 · ${h.action}`}
                            >
                                <span className="px-1.5 py-0.5 rounded border bg-[#e6f0fa] border-[#b3cde3] text-[11px] text-[#333] max-w-[150px] truncate">
                                    {h.name || '未命名'}
                                </span>
                                <span className="flex-1" />
                                <span className="text-[11px] text-gray-400 flex-shrink-0">
                                    {formatRelativeTime(h.at)}
                                </span>
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setHistory((prev) => prev.filter((x) => x.id !== h.id));
                                    }}
                                    className="flex-shrink-0 w-4 h-4 flex items-center justify-center rounded text-[10px] opacity-0 group-hover:opacity-100 bg-red-500/10 text-red-400 hover:bg-red-500 hover:text-white"
                                    title="删除此记录"
                                >✕</button>
                            </div>
                        ))}
                    </div>
                </div>
            </div>

            <div className="flex-1 min-w-0 flex flex-col min-h-0">
                <div className="h-10 px-3 flex items-center gap-2 border-b border-[#d0d0d0] bg-[#fafafa] flex-shrink-0">
                    <div className="flex items-center rounded border border-[#d0d0d0] overflow-hidden">
                        {[
                            ['all', '全部'],
                            ['software', '软件接口'],
                        ].map(([v, l]) => (
                            <button
                                key={v}
                                type="button"
                                onClick={() => setTab(v)}
                                className={`px-2 h-[24px] text-[11px] ${tab === v ? 'bg-[#4a90d9] text-white' : 'bg-white text-[#666] hover:bg-[#eee]'} ${v !== 'all' ? 'border-l border-[#d0d0d0]' : ''}`}
                            >{l}</button>
                        ))}
                    </div>
                    <span className="text-[11px] text-[#999]">{totalCount}</span>
                    <div className="ml-auto flex items-center gap-1">
                        <button
                            type="button"
                            onClick={() => setViewMode('card')}
                            className={`px-2 h-[24px] text-[11px] rounded border ${viewMode === 'card' ? 'bg-[#4a90d9] text-white border-[#4a90d9]' : 'bg-white text-[#666] border-[#d0d0d0]'}`}
                        >卡片</button>
                        <button
                            type="button"
                            onClick={() => setViewMode('list')}
                            className={`px-2 h-[24px] text-[11px] rounded border ${viewMode === 'list' ? 'bg-[#4a90d9] text-white border-[#4a90d9]' : 'bg-white text-[#666] border-[#d0d0d0]'}`}
                        >列表</button>
                    </div>
                </div>

                <div className="flex-1 overflow-y-auto thin-scrollbar p-3">
                    {loading && <div className="text-[11px] text-[#999]">加载中...</div>}
                    {softwareUnavailable ? (
                        <div className="h-full min-h-[180px] flex items-center justify-center">
                            <div className="text-center">
                                <div className="text-[13px] font-medium text-[#666]">没有连接远程服务器</div>
                                <div className="text-[11px] text-[#aaa] mt-1">连接后可查看软件接口；检测规则不受影响</div>
                            </div>
                        </div>
                    ) : (
                        <div className="flex flex-col gap-3">
                            {showSoftware && (
                                <section>
                                    <div className="text-[11px] text-[#777] mb-1.5">软件接口</div>
                                    {viewMode === 'card' ? (
                                        <div className="flex flex-wrap gap-2">
                                            {filteredSoftware.map((r) => (
                                                <button
                                                    key={r.id}
                                                    type="button"
                                                    onClick={() => openEditor('software', r)}
                                                    onContextMenu={(e) => openContextMenu(e, r)}
                                                    className="w-[220px] text-left bg-white border border-[#d8d8d8] rounded-lg p-2.5 hover:border-[#4a90d9] hover:shadow-sm"
                                                >
                                                    <div className="flex items-center gap-2">
                                                        <span className="text-[12px] font-semibold text-[#333] truncate flex-1">{r.name}</span>
                                                    </div>
                                                    <div className="text-[10px] text-[#888] truncate mt-1">{r.address || '未填写地址'}</div>
                                                    <div className="text-[10px] text-[#aaa] truncate mt-1">{r.note || ' '}</div>
                                                </button>
                                            ))}
                                            {filteredSoftware.length === 0 && <div className="text-[11px] text-[#999]">暂无软件接口</div>}
                                        </div>
                                    ) : (
                                        <div className="bg-white border border-[#d8d8d8] rounded-lg overflow-hidden">
                                            {filteredSoftware.map((r) => (
                                                <button
                                                    key={r.id}
                                                    type="button"
                                                    onClick={() => openEditor('software', r)}
                                                    onContextMenu={(e) => openContextMenu(e, r)}
                                                    className="w-full text-left px-3 py-2 border-b border-[#f0f0f0] last:border-0 hover:bg-[#f5f9ff] flex items-center gap-2"
                                                >
                                                    <span className="text-[12px] font-medium text-[#333] w-[140px] truncate">{r.name}</span>
                                                    <span className="text-[10px] text-[#888] flex-1 truncate">{r.address || '未填写地址'}</span>
                                                    <span className="text-[10px] text-[#aaa] w-[160px] truncate">{r.note || '无备注'}</span>
                                                </button>
                                            ))}
                                            {filteredSoftware.length === 0 && <div className="p-2 text-[11px] text-[#999]">暂无软件接口</div>}
                                        </div>
                                    )}
                                </section>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {windows.map((win, i) => (
                <div
                    key={win.key}
                    data-siw-window
                    className={`absolute bg-[#f7f7f7] border border-[#b8b8b8] rounded-lg shadow-2xl flex flex-col overflow-hidden ${win.minimized ? 'hidden' : ''}`}
                    style={{
                        left: win.x,
                        top: win.y,
                        width: win.w,
                        height: win.autoHeight ? 'auto' : win.h,
                        maxHeight: `calc(100% - ${win.y + 12}px)`,
                        zIndex: 1000 + i + (activeKey === win.key ? 100 : 0),
                    }}
                    onMouseDown={() => setActiveKey(win.key)}
                >
                    <div
                        className="h-8 px-3 flex items-center justify-between bg-[#efefef] border-b border-[#d8d8d8] rounded-t-lg cursor-move flex-shrink-0"
                        onMouseDown={(e) => startDrag(e, win)}
                    >
                        <span className="text-[12px] font-semibold text-[#555] truncate">
                            {win.editorKind === 'software' ? '软件接口' : '检测规则'} · {win.draft.name || '未命名'}
                        </span>
                        <div className="flex items-center gap-1" onMouseDown={(e) => e.stopPropagation()}>
                            <button type="button" onClick={() => updateWindow(win.key, { minimized: true })} className="w-5 h-5 flex items-center justify-center rounded text-[12px] text-[#777] hover:bg-[#ddd]" title="最小化">—</button>
                            <button type="button" onClick={() => closeWindow(win.key)} className="w-5 h-5 flex items-center justify-center rounded text-[12px] text-[#777] hover:bg-[#ddd]" title="关闭">✕</button>
                        </div>
                    </div>
                    <div className={`${win.autoHeight ? '' : 'flex-1'} min-h-0 overflow-y-auto thin-scrollbar p-3`}>
                        {win.editorKind === 'software' && win.wizardStep
                            ? renderSoftwareWizard(win)
                            : (win.editorKind === 'software' ? renderSoftwareForm(win) : renderDetectForm(win))}
                    </div>
                    <div
                        onMouseDown={(e) => startResize(e, win)}
                        className="absolute right-0 bottom-0 w-4 h-4 cursor-nwse-resize"
                        title="调整大小"
                    >
                        <div className="absolute right-1 bottom-1 w-2.5 h-2.5 border-r-2 border-b-2 border-[#999]" />
                    </div>
                </div>
            ))}

            {windows.some((w) => w.minimized) && (
                <div className="absolute left-2 bottom-2 flex gap-2 z-[3000]">
                    {windows.filter((w) => w.minimized).map((w) => (
                        <button
                            key={w.key}
                            type="button"
                            onClick={() => { updateWindow(w.key, { minimized: false }); setActiveKey(w.key); }}
                            className="px-2 py-1 text-[11px] bg-white border border-[#c8c8c8] rounded shadow hover:border-[#4a90d9]"
                        >
                            {w.editorKind === 'software' ? '软件接口' : '检测规则'} · {w.draft.name || '未命名'}
                        </button>
                    ))}
                </div>
            )}

            {ctxMenu && createPortal(
                <div
                    className="fixed z-[2000003] w-[140px] bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-2xl py-1 select-none"
                    style={{
                        left: Math.min(ctxMenu.x, window.innerWidth - 148),
                        top: Math.min(ctxMenu.y, window.innerHeight - 88),
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onContextMenu={(e) => e.preventDefault()}
                >
                    <button
                        type="button"
                        onClick={() => { const r = ctxMenu.record; setCtxMenu(null); openEditor('software', r); }}
                        className="w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white"
                    >
                        <span className="w-4 h-4 flex items-center justify-center"><RenameIcon className="w-3.5 h-3.5" /></span>
                        编辑
                    </button>
                    <button
                        type="button"
                        onClick={() => { const r = ctxMenu.record; setCtxMenu(null); deleteRecord(r); }}
                        className="w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white"
                    >
                        <span className="w-4 h-4 flex items-center justify-center"><DeleteIcon className="w-3.5 h-3.5" /></span>
                        删除
                    </button>
                </div>,
                document.body
            )}
            {pendingDelete && createPortal(
                <div
                    className="fixed inset-0 z-[2147483600] bg-black/40 flex items-center justify-center"
                    onMouseDown={() => setPendingDelete(null)}
                >
                    <div
                        className="w-[380px] max-w-[calc(100vw-40px)] bg-white rounded-lg shadow-2xl overflow-hidden"
                        onMouseDown={(e) => e.stopPropagation()}
                    >
                        <div className="px-4 py-3 border-b border-[#e0e0e0] text-[14px] font-semibold text-[#333]">
                            删除软件接口
                        </div>
                        <div className="px-4 py-4 text-[13px] text-[#555] leading-6">
                            确定删除「{pendingDelete.record?.name || '未命名'}」？
                            {pendingDelete.error && <div className="mt-2 text-[#b03030]">{pendingDelete.error}</div>}
                        </div>
                        <div className="px-4 py-2.5 border-t border-[#e0e0e0] bg-[#fafafa] flex justify-end gap-2">
                            <button onClick={() => setPendingDelete(null)} className="px-4 py-1.5 text-[13px] border border-[#c8c8c8] rounded bg-white">取消</button>
                            <button onClick={confirmDelete} className="px-4 py-1.5 text-[13px] rounded bg-[#d9534f] text-white">删除</button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );

    function renderSoftwareWizard(win) {
        const d = win.draft;
        const step = Number(win.wizardStep) || 1;
        const ac = d.activation_config || {};
        const stepDefs = [[1, '环境'], [2, '命令'], [5, '备注']];
        const inContainer = d.activation_type === 'docker' || d.activation_type === 'apptainer';
        const go = (next) => updateWindow(win.key, {
            wizardStep: next,
            wizardMaxStep: Math.max(Number(win.wizardMaxStep) || 1, next),
            message: '',
        });
        const condaRootForStep = (ac.conda_root && visibleCondaPaths.includes(ac.conda_root)) ? ac.conda_root : (visibleCondaPaths[0] || '');
        const condaEnvMissing = d.activation_type === 'conda' && (!String(ac.env || '').trim() || !condaRootForStep);
        const condaPathState = condaPathStatus[condaRootForStep];
        const condaInvalid = d.activation_type === 'conda' && !win.editing && !!condaPathState && !condaPathState.checking && !condaPathState.found;
        const dockerRootForStep = ac.docker_root || dockerPaths[0] || '';
        const dockerInvalid = d.activation_type === 'docker' && !win.editing && !dockerPathStatus[dockerRootForStep]?.found;
        const dockerImageMissing = d.activation_type === 'docker' && !win.editing && !String(ac.image || '').trim();
        const apptainerRootForStep = (ac.apptainer_bin && visibleApptainerPaths.includes(ac.apptainer_bin))
            ? ac.apptainer_bin
            : (visibleApptainerPaths[0] || '');
        const apptainerState = apptainerPathStatus[apptainerRootForStep];
        const apptainerInvalid = d.activation_type === 'apptainer' && !win.editing
            && (!apptainerRootForStep || (!!apptainerState && !apptainerState.checking && !apptainerState.found));
        const apptainerImageMissing = d.activation_type === 'apptainer' && !win.editing && !String(ac.image || '').trim();
        const effectiveMaxStep = (condaEnvMissing || condaInvalid || dockerInvalid || dockerImageMissing || apptainerInvalid || apptainerImageMissing)
            ? 1
            : (Number(win.wizardMaxStep) || 1);
        const finishStep2 = () => {
            const address = String(d.address || '').trim();
            if (!String(d.name || '').trim()) {
                updateWindow(win.key, { message: '请输入命令名' });
                return;
            }
            if (!win.editing && !win.wizardProbe?.found) {
                updateWindow(win.key, { message: '请先检测软件命令是否存在' });
                return;
            }
            updateWindow(win.key, {
                draft: { ...d, address },
                wizardStep: 5,
                wizardMaxStep: Math.max(Number(win.wizardMaxStep) || 1, 5),
                message: '',
            });
        };

        return (
            <div className="flex flex-col gap-3">
                <div className="flex items-center">
                    {stepDefs.map(([s, label], idx) => {
                        const done = step > s || s < effectiveMaxStep;
                        const current = step === s;
                        const reachable = s <= effectiveMaxStep;
                        return (
                            <div
                                key={s}
                                onClick={() => { if (!current && reachable) go(s); }}
                                title={reachable && !current ? `跳转到${label}` : ''}
                                className={`relative h-[32px] flex items-center pl-4 pr-4 text-[12px] font-medium -ml-1 first:ml-0 ${reachable && !current ? 'cursor-pointer' : ''}`}
                                style={{
                                    clipPath: 'polygon(0 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 0 100%, 10px 50%)',
                                    background: current ? '#4a90d9' : done ? '#d7e8fa' : '#ececec',
                                    color: current ? '#fff' : done ? '#2f6aa8' : '#999',
                                    minWidth: 72,
                                    zIndex: stepDefs.length - idx,
                                }}
                            >
                                <span className="ml-1">{done ? '✓ ' : ''}{label}</span>
                            </div>
                        );
                    })}
                </div>

                {step === 1 && (
                    <div className="flex flex-col gap-2">
                        <div className="text-[11px] text-[#666]">软件来自哪里</div>
                        {renderActivationFields(win, ac)}
                    </div>
                )}

                {step === 2 && (
                    <div className="flex flex-col gap-2">
                        <div className="grid grid-cols-[80px_minmax(0,1fr)] gap-x-2 gap-y-2 items-center">
                            <label className="text-[11px] text-[#666]">命令名</label>
                            <input
                                autoFocus
                                value={d.name}
                                onChange={(e) => patchDraft(win.key, { name: e.target.value })}
                                className="siw-input font-mono"
                                placeholder="如 blastp、mafft、bwa"
                            />
                            {d.activation_type === 'conda' && (
                                <>
                                    <label className="text-[11px] text-[#666]">命令来源</label>
                                    <select
                                        value={ac.command_source || 'auto'}
                                        onChange={(e) => patchAc(win.key, 'command_source', e.target.value)}
                                        className="siw-input"
                                    >
                                        <option value="auto">自动（Conda 优先，其次系统 PATH）</option>
                                        <option value="conda">仅 Conda 环境</option>
                                    </select>
                                </>
                            )}
                            <label className="text-[11px] text-[#666]">可执行目录</label>
                            <input
                                value={d.address}
                                onChange={(e) => patchDraft(win.key, { address: e.target.value })}
                                className="siw-input font-mono"
                                placeholder="可选，如 /opt/blast/bin；留空使用 PATH"
                            />
                        </div>
                        <div className="text-[10px] text-[#999]">
                            填实际命令名，不能包含空格或斜线；目录留空时从系统 PATH 查找。
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                disabled={win.wizardProbing}
                                onClick={() => probeWizard(win)}
                                className="px-2 py-1 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white hover:bg-[#eef5ff] disabled:opacity-60"
                            >{win.wizardProbing ? '检测中...' : (win.wizardProbe ? '重新检测' : '检测命令是否存在')}</button>
                            {win.wizardProbe && (
                                <span className={`text-[10px] ${win.wizardProbe.found ? 'text-[#2f7d4a]' : 'text-[#b03030]'}`}>
                                    {win.wizardProbe.found
                                        ? `检测通过：${win.wizardProbe.target || d.address || d.name}`
                                        : (win.wizardProbe.message || '地址不存在')}
                                    {win.wizardProbe.checkedAt ? ` · ${win.wizardProbe.checkedAt}` : ''}
                                </span>
                            )}
                        </div>
                    </div>
                )}

                {step === 5 && (
                    <div className="flex flex-col gap-2">
                        <div className="text-[11px] text-[#666]">确认并保存</div>
                        <div className="border border-[#e0e0e0] rounded bg-[#fafafa] px-2 py-1.5 text-[11px] text-[#444] flex flex-col gap-2">
                            <div className="flex flex-col gap-1">
                                <div className="text-[11px] font-semibold text-[#555]">环境</div>
                                <div className="flex gap-2">
                                    <span className="w-[72px] text-[#888] shrink-0">运行环境</span>
                                    <span className="flex-1 break-all">{ACTIVATION_OPTIONS.find(([v]) => v === d.activation_type)?.[1] || d.activation_type}</span>
                                </div>
                                {d.activation_type === 'docker' && (
                                    <>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">Docker 地址</span>
                                            <span className="flex-1 font-mono break-all">{ac.docker_root || ac.docker || dockerPaths[0] || '未选择'}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">镜像</span>
                                            <span className="flex-1 font-mono break-all">{ac.image || '未选择'}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">容器挂载</span>
                                            <span className="flex-1 font-mono break-all">
                                                {(Array.isArray(ac.container_mounts) && ac.container_mounts.length ? ac.container_mounts : ['/data']).join(', ')}
                                            </span>
                                        </div>
                                    </>
                                )}
                                {d.activation_type === 'conda' && (
                                    <>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">Conda 地址</span>
                                            <span className="flex-1 font-mono break-all">{ac.conda_root || '自动检测'}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">环境名</span>
                                            <span className="flex-1 font-mono break-all">{ac.env || '未选择'}</span>
                                        </div>
                                    </>
                                )}
                                {d.activation_type === 'module' && (
                                    <>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">Module</span>
                                            <span className="flex-1 font-mono break-all">{ac.module || '未填写'}</span>
                                        </div>
                                        {ac.module_init && (
                                            <div className="flex gap-2">
                                                <span className="w-[72px] text-[#888] shrink-0">初始化</span>
                                                <span className="flex-1 font-mono break-all">{ac.module_init}</span>
                                            </div>
                                        )}
                                    </>
                                )}
                                {(d.activation_type === 'apptainer') && (
                                    <>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">启动引擎</span>
                                            <span className="flex-1 font-mono break-all">{ac.apptainer_bin || visibleApptainerPaths[0] || 'apptainer'}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">镜像</span>
                                            <span className="flex-1 font-mono break-all">{ac.image || '未选择'}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">容器挂载</span>
                                            <span className="flex-1 font-mono break-all">
                                                {(Array.isArray(ac.container_mounts) && ac.container_mounts.length ? ac.container_mounts : ['/data']).join(', ')}
                                            </span>
                                        </div>
                                    </>
                                )}
                                {d.activation_type === 'python' && (
                                    <div className="flex gap-2">
                                        <span className="w-[72px] text-[#888] shrink-0">解释器</span>
                                        <span className="flex-1 font-mono break-all">{ac.python || 'python3'}</span>
                                    </div>
                                )}
                                {d.activation_type === 'r' && (
                                    <div className="flex gap-2">
                                        <span className="w-[72px] text-[#888] shrink-0">Rscript</span>
                                        <span className="flex-1 font-mono break-all">{ac.rscript || 'Rscript'}</span>
                                    </div>
                                )}
                                {d.activation_type === 'direct' && (
                                    <div className="flex gap-2">
                                        <span className="w-[72px] text-[#888] shrink-0">进入环境</span>
                                        <span className="flex-1 font-mono break-all">{ac.env_command || '未填写'}</span>
                                    </div>
                                )}
                            </div>

                            <div className="border-t border-[#e5e5e5] pt-1 flex flex-col gap-1">
                                <div className="text-[11px] font-semibold text-[#555]">命令</div>
                                <div className="flex gap-2">
                                    <span className="w-[72px] text-[#888] shrink-0">命令名</span>
                                    <span className="flex-1 font-mono break-all">{d.name || '未填写'}</span>
                                </div>
                                {d.activation_type === 'conda' && (
                                    <div className="flex gap-2">
                                        <span className="w-[72px] text-[#888] shrink-0">命令来源</span>
                                        <span className="flex-1 break-all">
                                            {ac.command_source === 'conda' ? '仅 Conda 环境' : '自动（Conda 优先）'}
                                        </span>
                                    </div>
                                )}
                                {!inContainer && d.address && (
                                    <div className="flex gap-2">
                                        <span className="w-[72px] text-[#888] shrink-0">可执行目录</span>
                                        <span className="flex-1 font-mono break-all">{d.address}</span>
                                    </div>
                                )}
                                <div className="flex gap-2">
                                    <span className="w-[72px] text-[#888] shrink-0">{inContainer ? '容器内路径' : '实际路径'}</span>
                                    <span className="flex-1 font-mono break-all">{win.wizardProbe?.target || (d.address ? `${d.address.replace(/[\\/]+$/, '')}/${d.name}` : d.name) || '未检测'}</span>
                                </div>
                                <div className="flex gap-2">
                                    <span className="w-[72px] text-[#888] shrink-0">检测</span>
                                    <span className={`flex-1 ${win.wizardProbe?.found ? 'text-[#2f7d4a]' : 'text-[#888]'}`}>
                                        {win.wizardProbe
                                            ? (win.wizardProbe.found ? '通过' : '未通过')
                                            : '未重新检测'}
                                        {win.wizardProbe?.checkedAt ? ` · ${win.wizardProbe.checkedAt}` : ''}
                                    </span>
                                </div>
                            </div>
                        </div>
                        <label className="text-[11px] text-[#666]">备注</label>
                        <textarea
                            value={d.note || ''}
                            onChange={(e) => patchDraft(win.key, { note: e.target.value })}
                            rows={2}
                            className="siw-input resize-none"
                            style={{ height: 'auto', padding: '4px 6px' }}
                            placeholder="可选备注"
                        />
                    </div>
                )}

                <div className="flex items-center gap-2 border-t border-[#ddd] pt-2">
                    {win.draft.id && (
                        <button
                            type="button"
                            onClick={() => deleteWindow(win)}
                            className="px-3 py-1.5 text-[12px] rounded border border-[#e6c8c8] text-[#b03030] bg-[#fff5f5]"
                        >删除</button>
                    )}
                    {win.saveError && (
                        <span className="min-w-0 max-w-[260px] truncate text-[10px] text-[#b03030]" title={win.saveError}>{win.saveError}</span>
                    )}
                    <div className="ml-auto flex items-center gap-2">
                    {step > 1 && (
                        <button
                            type="button"
                            onClick={() => {
                                if (step === 5) go(2);
                                else go(step - 1);
                            }}
                            className="px-3 py-1.5 text-[12px] rounded border bg-white"
                        >上一步</button>
                    )}
                    {step === 1 && (
                        <button
                            type="button"
                            disabled={condaEnvMissing || condaInvalid || dockerInvalid || dockerImageMissing || apptainerInvalid || apptainerImageMissing}
                            title={condaEnvMissing ? '请先选择 Conda 环境' : (condaInvalid ? 'Conda 地址无效' : (dockerInvalid ? '请先选择有效的 Docker 地址' : (dockerImageMissing ? '请先选择 Docker 镜像' : (apptainerInvalid ? 'Apptainer 不可用' : (apptainerImageMissing ? '请先选择 SIF 镜像' : '')))))}
                            onClick={() => {
                                if (condaEnvMissing) {
                                    updateWindow(win.key, { message: '请先选择 Conda 环境' });
                                    return;
                                }
                                if (condaInvalid) {
                                    updateWindow(win.key, { message: 'Conda 地址无效' });
                                    return;
                                }
                                if (apptainerInvalid) {
                                    updateWindow(win.key, { message: 'Apptainer 不可用' });
                                    return;
                                }
                                if (apptainerImageMissing) {
                                    updateWindow(win.key, { message: '请先选择 SIF 镜像' });
                                    return;
                                }
                                if (dockerInvalid) {
                                    updateWindow(win.key, { message: '请先选择有效的 Docker 地址' });
                                    return;
                                }
                                if (dockerImageMissing) {
                                    updateWindow(win.key, { message: '请先选择 Docker 镜像' });
                                    return;
                                }
                                go(2);
                            }}
                            className="px-3 py-1.5 text-[12px] rounded bg-[#4a90d9] text-white disabled:opacity-50"
                        >下一步</button>
                    )}
                    {step === 2 && (
                        <button
                            type="button"
                            disabled={!String(d.name || '').trim() || (!win.editing && !win.wizardProbe?.found)}
                            onClick={finishStep2}
                            title={!win.editing && !win.wizardProbe?.found ? '请先检测命令是否存在' : ''}
                            className="px-3 py-1.5 text-[12px] rounded bg-[#4a90d9] text-white disabled:opacity-50"
                        >下一步</button>
                    )}
                    {step === 5 && (
                        <button type="button" onClick={() => saveWindow(win)} className="px-3 py-1.5 text-[12px] rounded bg-[#4a90d9] text-white">完成并保存</button>
                    )}
                    {step !== 5 && (
                        <button type="button" onClick={() => saveWindow(win)} className="px-3 py-1.5 text-[12px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white">保存</button>
                    )}
                    <button type="button" onClick={() => closeWindow(win.key)} className="px-3 py-1.5 text-[12px] rounded border bg-white">取消</button>
                    </div>
                </div>
            </div>
        );
    }

    function renderSoftwareForm(win) {
        const d = win.draft;
        const ac = d.activation_config || {};
        return (
            <div className="flex flex-col gap-3">
                <div className="grid grid-cols-[100px_1fr] gap-x-3 gap-y-2 items-center">
                    <label className="text-[11px] text-[#666]">命令名</label>
                    <input value={d.name} onChange={(e) => patchDraft(win.key, { name: e.target.value })} className="siw-input font-mono" />
                    <label className="text-[11px] text-[#666]">可执行目录</label>
                    <input value={d.address} onChange={(e) => patchDraft(win.key, { address: e.target.value })} className="siw-input font-mono" placeholder="留空则使用 PATH" />
                    <label className="text-[11px] text-[#666]">备注</label>
                    <input value={d.note} onChange={(e) => patchDraft(win.key, { note: e.target.value })} className="siw-input" />
                </div>

                {renderActivationFields(win, ac)}

                <div className="flex items-center gap-2 border-t border-[#ddd] pt-2">
                    <button onClick={() => saveWindow(win)} className="px-3 py-1.5 text-[12px] rounded bg-[#4a90d9] text-white">保存</button>
                    <button onClick={() => deleteWindow(win)} className="px-3 py-1.5 text-[12px] rounded border border-[#e6c8c8] text-[#b03030] bg-[#fff5f5]">删除</button>
                    {win.message && <span className="text-[11px] text-[#666] ml-auto">{win.message}</span>}
                </div>
            </div>
        );
    }

    function renderDetectForm(win) {
        const d = win.draft;
        const cc = d.check_config || {};
        return (
            <div className="flex flex-col gap-3">
                <div className="grid grid-cols-[100px_1fr] gap-x-3 gap-y-2 items-center">
                    <label className="text-[11px] text-[#666]">名称</label>
                    <input value={d.name} onChange={(e) => patchDraft(win.key, { name: e.target.value })} className="siw-input" />
                    <label className="text-[11px] text-[#666]">描述</label>
                    <input value={d.description} onChange={(e) => patchDraft(win.key, { description: e.target.value })} className="siw-input" />
                </div>
                {renderCheckFields(win, cc)}
                <div className="flex items-center gap-2 border-t border-[#ddd] pt-2">
                    <button onClick={() => saveWindow(win)} className="px-3 py-1.5 text-[12px] rounded bg-[#7B61FF] text-white">保存</button>
                    <button onClick={() => deleteWindow(win)} className="px-3 py-1.5 text-[12px] rounded border border-[#e6c8c8] text-[#b03030] bg-[#fff5f5]">删除</button>
                    {win.message && <span className="text-[11px] text-[#666] ml-auto">{win.message}</span>}
                </div>
            </div>
        );
    }

    function renderActivationFields(win, ac) {
        const d = win.draft;
        const condaItems = condaData?.items || [];
        const condaDisplayRoot = (ac.conda_root && visibleCondaPaths.includes(ac.conda_root))
            ? ac.conda_root
            : (visibleCondaPaths[0] || '');
        const condaRootItem = condaItems.find((it) => it.item_type === 'root' && (
            it.source_root === condaDisplayRoot
            || (condaDisplayRoot.startsWith('~') && it.source_root.endsWith(condaDisplayRoot.slice(1)))
        ));
        const condaEnvs = condaItems.filter((it) => it.item_type === 'env' && (
            condaRootItem ? it.source_root === condaRootItem.source_root : it.source_root === condaDisplayRoot
        ));
        const dockerDisplayRoot = ac.docker_root || dockerPaths[0] || '';
        const apptainerImages = (sifData?.items || [])
            .filter((it) => it.item_type === 'root' && it.source_root)
            .map((it) => it.source_root);
        const apptainerDisplayRoot = (ac.apptainer_bin && visibleApptainerPaths.includes(ac.apptainer_bin))
            ? ac.apptainer_bin
            : (visibleApptainerPaths[0] || '');
        return (
            <div className="border border-[#ddd] rounded-lg p-1.5 bg-white">
                <div className="grid grid-cols-[82px_minmax(0,1fr)] gap-x-2 gap-y-1.5 items-center">
                    <label className="text-[11px] text-[#666]">运行环境</label>
                    <div className="flex gap-2">
                        <select
                            value={d.activation_type}
                            onChange={(e) => {
                                const nextType = e.target.value;
                                patchDraft(win.key, { activation_type: nextType });
                                if ((nextType === 'docker' || nextType === 'apptainer')
                                    && !(Array.isArray(ac.container_mounts) ? ac.container_mounts.length : ac.container_mounts)) {
                                    patchAc(win.key, 'container_mounts', ['/data']);
                                }
                            }}
                            className="siw-input w-full min-w-0"
                        >
                            {ACTIVATION_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                        {d.activation_type === 'module' && <input value={ac.module || ''} onChange={(e) => patchAc(win.key, 'module', e.target.value)} className="siw-input flex-1" placeholder="module 名" />}

                        {d.activation_type === 'python_module' && <input value={ac.module || ''} onChange={(e) => patchAc(win.key, 'module', e.target.value)} className="siw-input flex-1" placeholder="Python 模块名" />}
                        {d.activation_type === 'python' && <input value={ac.python || ''} onChange={(e) => patchAc(win.key, 'python', e.target.value)} className="siw-input flex-1" placeholder="Python 解释器，默认 python3" />}
                        {d.activation_type === 'r' && <input value={ac.rscript || ''} onChange={(e) => patchAc(win.key, 'rscript', e.target.value)} className="siw-input flex-1" placeholder="Rscript 路径，默认 Rscript" />}
                    </div>

                    {d.activation_type === 'direct' && (
                        <>
                            <label className="text-[11px] text-[#666]">进入环境命令</label>
                            <textarea
                                value={ac.env_command || ''}
                                onChange={(e) => patchAc(win.key, 'env_command', e.target.value)}
                                rows={3}
                                className="siw-input resize-none font-mono"
                                style={{ height: 'auto', padding: '4px 6px' }}
                                placeholder="如 source /etc/profile && conda activate bioinfo"
                            />
                        </>
                    )}

                    {d.activation_type === 'conda' && (
                        <div className="col-span-2 flex flex-col gap-1.5 min-w-0 border-t border-[#eee] pt-1.5">
                            <div className="flex items-start gap-2 min-w-0">
                                <span className="w-[82px] shrink-0 text-[11px] text-[#666] pt-1">Conda 地址</span>
                                <div className="flex-1 min-w-0 flex flex-col gap-1">
                                    <div className="flex flex-wrap items-center gap-1 min-w-0">
                                        {visibleCondaPaths.map((path) => {
                                            const selected = condaDisplayRoot === path;
                                            const st = condaPathStatus[path]
                                                || (selected && win.editing && d.check_status === 'ok' ? { found: true, checkedAt: d.last_checked_at } : undefined);
                                            const removable = (condaConfig?.extra || []).includes(path);
                                            return (
                                                <div
                                                    key={path}
                                                    role="button"
                                                    tabIndex={0}
                                                    onClick={() => {
                                                        if (condaDisplayRoot !== path) patchAc(win.key, 'env', '');
                                                        patchAc(win.key, 'conda_root', path);
                                                        patchAc(win.key, 'conda', `${path.replace(/\/$/, '')}/bin/conda`);
                                                    }}
                                                    title={`${path} · ${st?.checking ? '检测中' : st?.found ? '有效' : '无效'}${st?.checkedAt ? ` · ${new Date(st.checkedAt).toLocaleString()}` : ''}${!st?.found && st?.message ? ` · ${st.message}` : ''}`}
                                                    className={`group shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-mono cursor-pointer ${selected ? 'bg-[#eef5ff] border-[#4a90d9] text-[#4a90d9]' : 'bg-white border-[#d8d8d8] text-[#666] hover:border-[#4a90d9]'}`}
                                                >
                                                    <span className="max-w-[120px] truncate">{path.split('/').filter(Boolean).pop() || path}</span>
                                                    <span className={`px-1 rounded text-[9px] ${st?.found ? 'bg-[#e8f7ee] text-[#2f7d4a]' : st?.checking ? 'bg-[#f2f2f2] text-[#888]' : 'bg-[#fdecec] text-[#b03030]'}`}>
                                                        {st?.checking ? '检测中' : st?.found ? '有效' : '无效'}
                                                    </span>
                                                    {removable && (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => { e.stopPropagation(); removeCondaPath(win, path); }}
                                                            className="opacity-0 group-hover:opacity-100 text-[11px] text-[#b03030] shrink-0"
                                                            title="删除此地址"
                                                        >×</button>
                                                    )}
                                                </div>
                                            );
                                        })}
                                        {visibleCondaPaths.length === 0 && <span className="shrink-0 text-[10px] text-[#999] whitespace-nowrap">未配置地址</span>}
                                        <button
                                            type="button"
                                            onClick={() => updateWindow(win.key, { condaAdding: true })}
                                            className="shrink-0 px-1.5 py-0.5 text-[10px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap"
                                        >＋ 添加</button>
                                        <button
                                            type="button"
                                            onClick={() => recheckCondaPath(condaDisplayRoot)}
                                            className="shrink-0 px-1.5 py-0.5 text-[10px] rounded border border-[#d8d8d8] bg-white text-[#666] hover:border-[#4a90d9] whitespace-nowrap"
                                        >重新检测</button>
                                    </div>
                                    {win.condaAdding && (
                                        <div className="flex flex-wrap items-center gap-1">
                                            <input
                                                autoFocus
                                                value={win.condaNewPath || ''}
                                                onChange={(e) => updateWindow(win.key, { condaNewPath: e.target.value })}
                                                onKeyDown={(e) => { if (e.key === 'Enter') addCondaPath(win); }}
                                                className="siw-input w-[180px] shrink-0 font-mono"
                                                placeholder="添加 Conda 根目录"
                                            />
                                            <button type="button" onClick={() => addCondaPath(win)} className="shrink-0 px-1.5 py-0.5 text-[10px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap">确定</button>
                                            <button type="button" onClick={() => updateWindow(win.key, { condaAdding: false })} className="shrink-0 px-1.5 py-0.5 text-[10px] rounded border bg-white whitespace-nowrap">取消</button>
                                        </div>
                                    )}
                                </div>
                            </div>

                            <div className="flex items-center gap-2 min-w-0">
                                <span className="w-[82px] shrink-0 text-[11px] text-[#666]">环境</span>
                                <select
                                    value={ac.env || ''}
                                    onChange={(e) => {
                                        const envName = e.target.value;
                                        if (condaDisplayRoot && !ac.conda_root) {
                                            patchAc(win.key, 'conda_root', condaDisplayRoot);
                                            patchAc(win.key, 'conda', `${condaDisplayRoot.replace(/\/$/, '')}/bin/conda`);
                                        }
                                        patchAc(win.key, 'env', envName);
                                    }}
                                    className="siw-input flex-1 min-w-0 w-auto"
                                    disabled={!condaDisplayRoot || condaData?.loading}
                                >
                                    <option value="">{condaData?.loading ? '检测中...' : '选择 Conda 环境'}</option>
                                    {condaEnvs.map((env) => (
                                        <option key={env.env_path || env.id} value={env.name}>{env.name}</option>
                                    ))}
                                </select>
                                <span className="ml-auto shrink-0 text-[10px] text-[#999] whitespace-nowrap">
                                    {condaData?.loading ? '正在检测环境...' : (condaEnvs.length ? `${condaEnvs.length} 个环境` : '未检测到环境')}
                                </span>
                                <button
                                    type="button"
                                    onClick={() => scanConda('conda')}
                                    className="shrink-0 px-1.5 py-0.5 text-[10px] rounded border border-[#d8d8d8] bg-white text-[#666] hover:border-[#4a90d9] whitespace-nowrap"
                                >刷新</button>
                            </div>
                        </div>
                    )}
                    {d.activation_type === 'apptainer' && (
                        <div className="col-span-2 flex flex-col gap-1.5 min-w-0 border-t border-[#eee] pt-1.5">
                            <div className="flex items-start gap-2 min-w-0">
                                <span className="w-[82px] shrink-0 text-[11px] text-[#666] pt-1">Apptainer</span>
                                <div className="flex-1 min-w-0 flex flex-col gap-1">
                                    <div className="flex flex-wrap items-center gap-1 min-w-0">
                                        {visibleApptainerPaths.map((path) => {
                                            const selected = apptainerDisplayRoot === path;
                                            const st = apptainerPathStatus[path]
                                                || (selected && win.editing && d.check_status === 'ok' ? { found: true, checkedAt: d.last_checked_at } : undefined);
                                            const removable = (apptainerConfig?.extra || []).includes(path);
                                            return (
                                                <div
                                                    key={path}
                                                    role="button"
                                                    tabIndex={0}
                                                    onClick={() => patchAc(win.key, 'apptainer_bin', path)}
                                                    title={`${path} · ${st?.checking ? '检测中' : st?.found ? '有效' : '无效'}${st?.checkedAt ? ` · ${new Date(st.checkedAt).toLocaleString()}` : ''}${!st?.found && st?.message ? ` · ${st.message}` : ''}`}
                                                    className={`group shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-mono cursor-pointer ${selected ? 'bg-[#eef5ff] border-[#4a90d9] text-[#4a90d9]' : 'bg-white border-[#d8d8d8] text-[#666] hover:border-[#4a90d9]'}`}
                                                >
                                                    <span className="max-w-[120px] truncate">{path.split('/').filter(Boolean).pop() || path}</span>
                                                    <span className={`px-1 rounded text-[9px] ${st?.found ? 'bg-[#e8f7ee] text-[#2f7d4a]' : st?.checking ? 'bg-[#f2f2f2] text-[#888]' : 'bg-[#fdecec] text-[#b03030]'}`}>
                                                        {st?.checking ? '检测中' : st?.found ? '有效' : '无效'}
                                                    </span>
                                                    {removable && (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => { e.stopPropagation(); removePath('apptainer', path); }}
                                                            className="opacity-0 group-hover:opacity-100 text-[11px] text-[#b03030] shrink-0"
                                                            title="删除此地址"
                                                        >×</button>
                                                    )}
                                                </div>
                                            );
                                        })}
                                        {visibleApptainerPaths.length === 0 && <span className="shrink-0 text-[10px] text-[#999] whitespace-nowrap">未检测到 apptainer / singularity</span>}
                                        <button
                                            type="button"
                                            onClick={() => updateWindow(win.key, { apptainerAdding: true })}
                                            className="shrink-0 px-1.5 py-0.5 text-[10px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap"
                                        >＋ 添加</button>
                                        <button
                                            type="button"
                                            onClick={() => recheckApptainer(apptainerDisplayRoot)}
                                            className="shrink-0 px-1.5 py-0.5 text-[10px] rounded border border-[#d8d8d8] bg-white text-[#666] hover:border-[#4a90d9] whitespace-nowrap"
                                        >重新检测</button>
                                    </div>
                                    {win.apptainerAdding && (
                                        <div className="flex flex-wrap items-center gap-1">
                                            <input
                                                autoFocus
                                                value={win.apptainerNewPath || ''}
                                                onChange={(e) => updateWindow(win.key, { apptainerNewPath: e.target.value })}
                                                onKeyDown={(e) => { if (e.key === 'Enter') addApptainerPath(win); }}
                                                className="siw-input w-[200px] shrink-0 font-mono"
                                                placeholder="apptainer / singularity 或绝对路径"
                                            />
                                            <button type="button" onClick={() => addApptainerPath(win)} className="shrink-0 px-1.5 py-0.5 text-[10px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap">确定</button>
                                            <button type="button" onClick={() => updateWindow(win.key, { apptainerAdding: false })} className="shrink-0 px-1.5 py-0.5 text-[10px] rounded border bg-white whitespace-nowrap">取消</button>
                                        </div>
                                    )}
                                </div>
                            </div>

                            <div className="flex items-center gap-2 min-w-0">
                                <span className="w-[82px] shrink-0 text-[11px] text-[#666]">镜像</span>
                                <select
                                    value={ac.image || ''}
                                    onChange={(e) => patchAc(win.key, 'image', e.target.value)}
                                    className="siw-input flex-1 min-w-0 w-auto"
                                >
                                    <option value="">{sifData?.loading ? '读取镜像中...' : '选择 SIF 镜像'}</option>
                                    {ac.image && !apptainerImages.includes(ac.image) && (
                                        <option value={ac.image}>{ac.image.split('/').pop() || ac.image}</option>
                                    )}
                                    {apptainerImages.map((img) => (
                                        <option key={img} value={img}>{img.split('/').pop() || img}</option>
                                    ))}
                                </select>
                                <span className="ml-auto shrink-0 text-[10px] text-[#999] whitespace-nowrap">
                                    {apptainerImages.length ? `${apptainerImages.length} 个镜像` : '未检测到镜像'}
                                </span>
                                <button
                                    type="button"
                                    onClick={() => scanConda('sif')}
                                    className="shrink-0 px-1.5 py-0.5 text-[10px] rounded border border-[#d8d8d8] bg-white text-[#666] hover:border-[#4a90d9] whitespace-nowrap"
                                >刷新</button>
                                <button
                                    type="button"
                                    onClick={() => updateWindow(win.key, { sifAdding: true })}
                                    className="shrink-0 px-1.5 py-0.5 text-[10px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap"
                                >＋ 目录</button>
                            </div>
                            {win.sifAdding && (
                                <div className="flex flex-wrap items-center gap-1 pl-[90px]">
                                    <input
                                        autoFocus
                                        value={win.sifNewPath || ''}
                                        onChange={(e) => updateWindow(win.key, { sifNewPath: e.target.value })}
                                        onKeyDown={(e) => { if (e.key === 'Enter') addSifDir(win); }}
                                        className="siw-input w-[220px] shrink-0 font-mono"
                                        placeholder="SIF 镜像目录，如 /opt/images"
                                    />
                                    <button type="button" onClick={() => addSifDir(win)} className="shrink-0 px-1.5 py-0.5 text-[10px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap">确定</button>
                                    <button type="button" onClick={() => updateWindow(win.key, { sifAdding: false })} className="shrink-0 px-1.5 py-0.5 text-[10px] rounded border bg-white whitespace-nowrap">取消</button>
                                </div>
                            )}
                        </div>
                    )}
                    {d.activation_type === 'docker' && (
                        <div className="col-span-2 flex flex-col gap-1.5 min-w-0 border-t border-[#eee] pt-1.5">
                            <div className="flex items-start gap-2 min-w-0">
                                <span className="w-[82px] shrink-0 text-[11px] text-[#666] pt-1">Docker 地址</span>
                                <div className="flex-1 min-w-0 flex flex-col gap-1">
                                    <div className="flex flex-wrap items-center gap-1">
                                        {dockerPaths.map((path) => {
                                            const selected = dockerDisplayRoot === path;
                                            const st = dockerPathStatus[path]
                                                || (selected && win.editing && d.check_status === 'ok' ? { found: true, checkedAt: d.last_checked_at } : undefined);
                                            const removable = (dockerConfig?.extra || []).includes(path);
                                            return (
                                                <div
                                                    key={path}
                                                    role="button"
                                                    tabIndex={0}
                                                    onClick={() => {
                                                        patchAc(win.key, 'docker_root', path);
                                                        patchAc(win.key, 'docker', path);
                                                        patchAc(win.key, 'image', '');
                                                    }}
                                                    title={`${path} · ${st?.checking ? '检测中' : st?.found ? '有效' : '无效'}${st?.checkedAt ? ` · ${new Date(st.checkedAt).toLocaleString()}` : ''}${!st?.found && st?.message ? ` · ${st.message}` : ''}`}
                                                    className={`group shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-mono cursor-pointer ${selected ? 'bg-[#eef5ff] border-[#4a90d9] text-[#4a90d9]' : 'bg-white border-[#d8d8d8] text-[#666] hover:border-[#4a90d9]'}`}
                                                >
                                                    <span className="max-w-[120px] truncate">{path.split('/').filter(Boolean).pop() || path}</span>
                                                    <span className={`px-1 rounded text-[9px] ${st?.found ? 'bg-[#e8f7ee] text-[#2f7d4a]' : st?.checking ? 'bg-[#f2f2f2] text-[#888]' : 'bg-[#fdecec] text-[#b03030]'}`}>
                                                        {st?.checking ? '检测中' : st?.found ? '有效' : '无效'}
                                                    </span>
                                                    {removable && (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => { e.stopPropagation(); removeDockerPath(win, path); }}
                                                            className="opacity-0 group-hover:opacity-100 text-[11px] text-[#b03030] shrink-0"
                                                            title="删除此地址"
                                                        >×</button>
                                                    )}
                                                </div>
                                            );
                                        })}
                                        {dockerPaths.length === 0 && <span className="shrink-0 text-[10px] text-[#999] whitespace-nowrap">未检测到 docker</span>}
                                        <button
                                            type="button"
                                            onClick={() => updateWindow(win.key, { dockerAdding: true })}
                                            className="shrink-0 px-1.5 py-0.5 text-[10px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap"
                                        >＋ 添加</button>
                                        <button
                                            type="button"
                                            onClick={() => recheckDockerPath(dockerDisplayRoot, win)}
                                            className="shrink-0 px-1.5 py-0.5 text-[10px] rounded border border-[#d8d8d8] bg-white text-[#666] hover:border-[#4a90d9] whitespace-nowrap"
                                        >重新检测</button>
                                    </div>
                                    {win.dockerAdding && (
                                        <div className="flex flex-wrap items-center gap-1">
                                            <input
                                                autoFocus
                                                value={dockerNewPath}
                                                onChange={(e) => setDockerNewPath(e.target.value)}
                                                onKeyDown={(e) => { if (e.key === 'Enter') addDockerPath(win); }}
                                                className="siw-input w-[180px] shrink-0 font-mono"
                                                placeholder="添加 docker 路径"
                                            />
                                            <button type="button" onClick={() => addDockerPath(win)} className="shrink-0 px-1.5 py-0.5 text-[10px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap">确定</button>
                                            <button type="button" onClick={() => updateWindow(win.key, { dockerAdding: false })} className="shrink-0 px-1.5 py-0.5 text-[10px] rounded border bg-white whitespace-nowrap">取消</button>
                                        </div>
                                    )}
                                </div>
                            </div>

                            <div className="flex items-center gap-2 min-w-0">
                                <span className="w-[82px] shrink-0 text-[11px] text-[#666]">镜像</span>
                                <select
                                    value={ac.image || ''}
                                    onChange={(e) => {
                                        patchAc(win.key, 'image', e.target.value);
                                        updateWindow(win.key, { dockerImageMessage: '' });
                                    }}
                                    className="siw-input flex-1 min-w-0 w-auto"
                                    disabled={dockerLoading || !dockerPaths.length}
                                >
                                    <option value="">{dockerLoading ? '读取镜像中...' : '选择 Docker 镜像'}</option>
                                    {dockerImages.map((img) => (
                                        <option key={`${img.name}:${img.version}:${img.build || ''}`} value={`${img.name}:${img.version}`}>
                                            {img.name}:{img.version}
                                        </option>
                                    ))}
                                </select>
                                <span className="ml-auto shrink-0 text-[10px] text-[#999] whitespace-nowrap">
                                    {dockerLoading ? '检测中...' : (dockerImages.length ? `${dockerImages.length} 个镜像` : '未检测到镜像')}
                                </span>
                            </div>
                            {win.dockerImageMessage && (
                                <div className="text-[10px] text-[#b03030] break-all">{win.dockerImageMessage}</div>
                            )}
                        </div>
                    )}

                    {d.activation_type === 'module' && (
                        <>
                            <label className="text-[11px] text-[#666]">Module 初始化</label>
                            <input value={ac.module_init || ''} onChange={(e) => patchAc(win.key, 'module_init', e.target.value)} className="siw-input font-mono" placeholder="如 /etc/profile.d/modules.sh，留空则使用登录 shell 默认配置" />
                            <label className="text-[11px] text-[#666]">module use</label>
                            <input value={ac.module_use || ''} onChange={(e) => patchAc(win.key, 'module_use', e.target.value)} className="siw-input font-mono" placeholder="额外 modulefiles 路径，可留空" />
                        </>
                    )}

                    {(d.activation_type === 'docker' || d.activation_type === 'apptainer') && (
                        <>
                            <label className="text-[11px] text-[#666]">容器挂载路径</label>
                            <input
                                value={((Array.isArray(ac.container_mounts) ? ac.container_mounts : String(ac.container_mounts || '').split(',')).filter(Boolean).length
                                    ? (Array.isArray(ac.container_mounts) ? ac.container_mounts : String(ac.container_mounts || '').split(','))
                                    : ['/data']).filter(Boolean).join(', ')}
                                onChange={(e) => patchAc(win.key, 'container_mounts', e.target.value.split(',').map((s) => s.trim()).filter(Boolean))}
                                className="siw-input font-mono"
                                placeholder="/data, /work"
                            />
                        </>
                    )}
                </div>
            </div>
        );
    }

    function renderCheckFields(win, cc) {
        const d = win.draft;
        return (
            <div className="border border-[#ddd] rounded-lg p-1.5 bg-white">
                <div className="grid grid-cols-[82px_1fr] gap-x-2 gap-y-1.5 items-center">
                    <label className="text-[11px] text-[#666]">检测方式</label>
                    <div className="flex gap-2">
                        <select value={d.check_method} onChange={(e) => patchDraft(win.key, { check_method: e.target.value })} className="siw-input w-[170px] shrink-0">
                            <option value="command">执行命令</option>
                            <option value="python">Python 模块</option>
                        </select>
                        {d.check_method === 'python' && <input value={cc.python_module || ''} onChange={(e) => patchCc(win.key, 'python_module', e.target.value)} className="siw-input flex-1" placeholder="Python 模块名" />}
                    </div>

                    <label className="text-[11px] text-[#666]">帮助命令</label>
                    <input
                        value={cc.help_command || ''}
                        onChange={(e) => patchCc(win.key, 'help_command', e.target.value)}
                        className="siw-input font-mono"
                        placeholder="如 --help，后续可一键显示格式化帮助"
                        title="用于后续一键查看帮助信息"
                    />

                    <label className="text-[11px] text-[#666]">检测参数</label>
                    <input value={cc.args || ''} onChange={(e) => patchCc(win.key, 'args', e.target.value)} className="siw-input" placeholder="如 --version" />

                    <label className="text-[11px] text-[#666]">解析方式</label>
                    <div className="flex items-center gap-2">
                        <select value={cc.parse_mode || 'regex'} onChange={(e) => patchCc(win.key, 'parse_mode', e.target.value)} className="siw-input w-[90px]">
                            <option value="regex">正则</option>
                            <option value="rowcol">行列</option>
                        </select>
                        <span className="text-[10px] text-[#888]">超时</span>
                        <input type="number" value={d.check_timeout_ms || 8000} onChange={(e) => patchDraft(win.key, { check_timeout_ms: Number(e.target.value) })} className="siw-input w-[76px]" />
                        <span className="text-[10px] text-[#888]">ms</span>
                    </div>

                    {(cc.parse_mode || 'regex') === 'regex' ? (
                        <>
                            <label className="text-[11px] text-[#666]">版本正则</label>
                            <input value={cc.regex || ''} onChange={(e) => patchCc(win.key, 'regex', e.target.value)} className="siw-input font-mono" placeholder="如 version\\s+([0-9.]+)" />
                        </>
                    ) : (
                        <>
                            <label className="text-[11px] text-[#666]">分隔符</label>
                            <input value={cc.separator || ''} onChange={(e) => patchCc(win.key, 'separator', e.target.value)} className="siw-input" placeholder="留空=空格" />
                            <label className="text-[11px] text-[#666]">行 / 列</label>
                            <div className="flex gap-2">
                                <input value={cc.row || ''} onChange={(e) => patchCc(win.key, 'row', e.target.value)} className="siw-input w-16" placeholder="行" />
                                <input value={cc.column || ''} onChange={(e) => patchCc(win.key, 'column', e.target.value)} className="siw-input w-16" placeholder="列" />
                            </div>
                        </>
                    )}
                </div>
            </div>
        );
    }
}
