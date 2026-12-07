// src/components/Navigate/SoftwareInterface/hooks/useEnvironmentPaths.js
import { useEffect, useMemo, useState } from 'react';
import useServerUserSoftwareStore from '../../../../store/serverUserSoftwareStore';
import { dedupeEnginePaths, enginePathLabel } from '../utils/registerText';
import i18n from '../../../../i18n';

let apptainerProbeCache = null;
let pythonProbeCache = null;
let rProbeCache = null;

export default function useEnvironmentPaths({
    windows,
    setWindows,
    software,
    connected,
    registerOpen,
    registerSection,
    updateWindow,
    patchAc,
}) {
    const [condaPathStatus, setCondaPathStatus] = useState({});
    const [pythonPathStatus, setPythonPathStatus] = useState({});
    const [rPathStatus, setRPathStatus] = useState({});
    const [apptainerPathStatus, setApptainerPathStatus] = useState({});
    const [dockerPathStatus, setDockerPathStatus] = useState({});
    const [moduleEngineStatus, setModuleEngineStatus] = useState({ checking: true });
    const [modulePackages, setModulePackages] = useState([]);
    const [moduleLoading, setModuleLoading] = useState(false);
    const [modulePackageError, setModulePackageError] = useState('');
    const [dockerImages, setDockerImages] = useState([]);
    const [dockerLoading, setDockerLoading] = useState(false);
    const [dockerNewPath, setDockerNewPath] = useState('');

    const condaConfig = useServerUserSoftwareStore((s) => s.pathConfig?.conda);
    const condaData = useServerUserSoftwareStore((s) => s.data?.conda);
    const dockerConfig = useServerUserSoftwareStore((s) => s.pathConfig?.docker);
    const dockerData = useServerUserSoftwareStore((s) => s.data?.docker);
    const sifData = useServerUserSoftwareStore((s) => s.data?.sif);
    const apptainerConfig = useServerUserSoftwareStore((s) => s.pathConfig?.apptainer);
    const pythonConfig = useServerUserSoftwareStore((s) => s.pathConfig?.python);
    const pythonData = useServerUserSoftwareStore((s) => s.data?.python);
    const rConfig = useServerUserSoftwareStore((s) => s.pathConfig?.r);
    const rData = useServerUserSoftwareStore((s) => s.data?.r);
    const loadPathConfig = useServerUserSoftwareStore((s) => s.loadPathConfig);
    const addPath = useServerUserSoftwareStore((s) => s.addPath);
    const removePath = useServerUserSoftwareStore((s) => s.removePath);
    const moduleConfig = useServerUserSoftwareStore((s) => s.pathConfig?.module);
    const scanConda = useServerUserSoftwareStore((s) => s.scan);

    const hasCondaWindow = windows.some((w) => w.draft?.activation_type === 'conda');
    const hasDockerWindow = windows.some((w) => w.draft?.activation_type === 'docker');
    const hasApptainerWindow = windows.some((w) => w.draft?.activation_type === 'apptainer');
    const hasPythonWindow = windows.some((w) => w.draft?.activation_type === 'python');
    const hasRWindow = windows.some((w) => w.draft?.activation_type === 'r');
    const hasModuleWindow = windows.some((w) => w.draft?.activation_type === 'module');
    const newCondaWindow = windows.some((w) => w.draft?.activation_type === 'conda' && !w.editing);
    const newApptainerWindow = windows.some((w) => w.draft?.activation_type === 'apptainer' && !w.editing);
    const newPythonWindow = windows.some((w) => w.draft?.activation_type === 'python' && !w.editing);
    const newRWindow = windows.some((w) => w.draft?.activation_type === 'r' && !w.editing);
    const newModuleWindow = windows.some((w) => w.draft?.activation_type === 'module' && !w.editing);
    const editingPythonWindow = windows.find((w) => w.draft?.activation_type === 'python' && w.editing);
    const editingRWindow = windows.find((w) => w.draft?.activation_type === 'r' && w.editing);
    const editingModuleWindow = windows.find((w) => w.draft?.activation_type === 'module' && w.editing);
    const moduleWindow = windows.find((w) => w.draft?.activation_type === 'module');
    const moduleUsePathsSaved = moduleWindow?.draft?.activation_config?.module_use_paths;
    const moduleUsePathLegacy = moduleWindow?.draft?.activation_config?.module_use;
    const moduleUsePaths = useMemo(() => {
        const saved = Array.isArray(moduleUsePathsSaved)
            ? moduleUsePathsSaved
            : (moduleUsePathLegacy ? [moduleUsePathLegacy] : []);
        return Array.from(new Set([
            ...saved,
            ...(moduleConfig?.extra || []),
        ].map((p) => String(p).trim()).filter(Boolean)));
    }, [moduleUsePathsSaved, moduleUsePathLegacy, moduleConfig]);
    const apptainerNeedsAutoCheck = newApptainerWindow;

    useEffect(() => {
        if (!hasModuleWindow) return;
        const extra = moduleConfig?.extra || [];
        if (extra.length === 0) return;
        setWindows((prev) => {
            let changed = false;
            const next = prev.map((w) => {
                if (w.draft?.activation_type !== 'module') return w;
                const ac = w.draft.activation_config || {};
                const saved = Array.isArray(ac.module_use_paths) ? ac.module_use_paths : [];
                const merged = Array.from(new Set([...saved, ...extra].map((p) => String(p).trim()).filter(Boolean)));
                if (merged.length === saved.length && merged.every((p, i) => p === saved[i])) return w;
                changed = true;
                return {
                    ...w,
                    draft: {
                        ...w.draft,
                        activation_config: {
                            ...ac,
                            module_use_paths: merged,
                            module_use: merged.join('\n'),
                        },
                    },
                };
            });
            return changed ? next : prev;
        });
    }, [hasModuleWindow, moduleConfig, setWindows]);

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
    }, [hasCondaWindow, newCondaWindow, loadPathConfig, scanConda]);

    useEffect(() => {
        if (!hasPythonWindow) return undefined;
        let cancelled = false;
        (async () => {
            await loadPathConfig('python');
            if (!cancelled && newPythonWindow) await scanConda('python');
        })();
        return () => { cancelled = true; };
    }, [hasPythonWindow, newPythonWindow, loadPathConfig, scanConda]);

    useEffect(() => {
        if (!hasRWindow) return undefined;
        let cancelled = false;
        (async () => {
            await loadPathConfig('r');
            if (!cancelled && newRWindow) await scanConda('r');
        })();
        return () => { cancelled = true; };
    }, [hasRWindow, newRWindow, loadPathConfig, scanConda]);

    useEffect(() => {
        if (!hasModuleWindow) return undefined;
        loadPathConfig('module');
        return undefined;
    }, [hasModuleWindow, loadPathConfig]);

    useEffect(() => {
        if (!hasModuleWindow) return undefined;
        if (!newModuleWindow) return undefined;
        let cancelled = false;
        window.electronAPI.softwareInterfaceProbeTool({ path: 'module', args: '--version' })
            .then((res) => {
                if (!cancelled) setModuleEngineStatus({ checking: false, found: !!res?.found, message: res?.message || '' });
            })
            .catch((e) => {
                if (!cancelled) setModuleEngineStatus({ checking: false, found: false, message: e.message });
            });
        return () => { cancelled = true; };
    }, [hasModuleWindow, newModuleWindow]);

    useEffect(() => {
        if (!hasModuleWindow) return undefined;
        if (editingModuleWindow && !newModuleWindow) {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setModuleEngineStatus({
                checking: false,
                found: editingModuleWindow.draft.check_status === 'ok',
                message: editingModuleWindow.draft.check_message || '',
            });
            setModuleLoading(false);
            setModulePackages([]);
            setModulePackageError('');
            return undefined;
        }
        if (moduleEngineStatus.checking) {
            setModuleLoading(true);
            setModulePackageError('');
            return undefined;
        }
        if (!moduleEngineStatus.found) {
            setModulePackages([]);
            setModuleLoading(false);
            setModulePackageError(i18n.t('softwareInterfaceActions.noModuleEngine'));
            return undefined;
        }
        let cancelled = false;
        setModuleLoading(true);
        setModulePackageError('');
        const timer = setTimeout(() => {
            window.electronAPI.scannerGetEnvPackages({
                envPath: 'module',
                type: 'module',
                ...(moduleUsePaths.length ? { modulePaths: moduleUsePaths } : {}),
            })
                .then((res) => {
                    if (cancelled) return;
                    if (res?.success) setModulePackages(res.packages || []);
                    else setModulePackageError(res?.error || i18n.t('softwareInterfaceActions.fetchModulesFailed'));
                })
                .catch((e) => { if (!cancelled) setModulePackageError(e.message); })
                .finally(() => { if (!cancelled) setModuleLoading(false); });
        }, 300);
        return () => { cancelled = true; clearTimeout(timer); };
    }, [hasModuleWindow, newModuleWindow, editingModuleWindow, moduleUsePaths, moduleEngineStatus.checking, moduleEngineStatus.found]);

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
        return st?.checking || st?.found;
    });

    const apptainerPaths = Array.from(new Set([
        ...(apptainerConfig?.defaults?.length ? apptainerConfig.defaults : ['apptainer', 'singularity']),
        ...(apptainerConfig?.extra || []),
    ].filter(Boolean)));
    const visibleApptainerPaths = [];
    const seenApptainerLabels = new Set();
    for (const path of apptainerPaths) {
        const isExtra = (apptainerConfig?.extra || []).includes(path);
        const st = apptainerPathStatus[path];
        if (!isExtra && st && !st.checking && !st.found) continue;
        // apptainer 与 /usr/local/bin/apptainer 只保留一个
        const label = path.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).pop() || path;
        if (seenApptainerLabels.has(label)) continue;
        seenApptainerLabels.add(label);
        visibleApptainerPaths.push(path);
    }

    const pythonPaths = Array.from(new Set([
        ...(pythonConfig?.extra || []),
        ...(pythonConfig?.defaults?.length ? pythonConfig.defaults : ['python3', 'python']),
        ...((pythonData?.items || []).filter((it) => it.item_type === 'root' && it.source_root).map((it) => it.source_root)),
    ].filter(Boolean)));
    const pythonExtra = (pythonConfig?.extra || []);
    const pythonPathKey = pythonPaths.join('|');
    const visiblePythonPaths = dedupeEnginePaths(pythonPaths);
    const visiblePythonDefaults = visiblePythonPaths.filter((p) => !pythonExtra.includes(p));
    useEffect(() => {
        if (!hasPythonWindow) return undefined;
        if (!newPythonWindow) {
            const path = editingPythonWindow?.draft?.activation_config?.python;
            if (path) {
                // eslint-disable-next-line react-hooks/set-state-in-effect
                setPythonPathStatus({
                    [path]: {
                        checking: false,
                        found: editingPythonWindow.draft.check_status === 'ok',
                        message: editingPythonWindow.draft.check_message || '',
                        target: editingPythonWindow.draft.check_target || path,
                    },
                });
            }
            return undefined;
        }
        if (pythonProbeCache?.key === pythonPathKey) {
            setPythonPathStatus(pythonProbeCache.status);
            return undefined;
        }
        const pathsToCheck = pythonPaths.filter((path) => !pythonPathStatus[path]);
        if (pathsToCheck.length === 0) return undefined;
        const statusByLabel = new Map();
        Object.entries(pythonPathStatus).forEach(([path, status]) => {
            if (status && !status.checking) statusByLabel.set(enginePathLabel(path), status);
        });
        const inherited = {};
        const pendingPaths = [];
        pathsToCheck.forEach((path) => {
            const sameLabelStatus = statusByLabel.get(enginePathLabel(path));
            if (sameLabelStatus) inherited[path] = { ...sameLabelStatus, target: sameLabelStatus.target || path };
            else pendingPaths.push(path);
        });
        let cancelled = false;
        const checking = { ...pythonPathStatus, ...inherited };
        if (pendingPaths.length === 0) {
            setPythonPathStatus(checking);
            pythonProbeCache = { key: pythonPathKey, status: checking };
            return undefined;
        }
        pendingPaths.forEach((path) => { checking[path] = { checking: true }; });
        setPythonPathStatus(checking);
        Promise.all(pendingPaths.map(async (path) => {
            try {
                const res = await window.electronAPI.softwareInterfaceProbeTool({ path, args: '--version' });
                return [path, { checking: false, found: !!res?.found, message: res?.message || '', target: res?.target || '' }];
            } catch (e) {
                return [path, { checking: false, found: false, message: e.message, target: '' }];
            }
        })).then((entries) => {
            if (cancelled) return;
            setPythonPathStatus((prev) => {
                const status = { ...prev, ...Object.fromEntries(entries) };
                pythonProbeCache = { key: pythonPathKey, status };
                return status;
            });
        });
        return () => { cancelled = true; };
    }, [hasPythonWindow, newPythonWindow, editingPythonWindow, pythonPathKey]);

    const rPaths = Array.from(new Set([
        ...(rConfig?.extra || []),
        ...(rConfig?.defaults?.length ? rConfig.defaults : ['Rscript', 'R']),
        ...((rData?.items || []).filter((it) => it.item_type === 'root' && it.source_root).map((it) => it.source_root)),
    ].filter(Boolean)));
    const rExtra = (rConfig?.extra || []);
    const rPathKey = rPaths.join('|');
    const visibleRPaths = dedupeEnginePaths(rPaths);
    const visibleRDefaults = visibleRPaths.filter((p) => !rExtra.includes(p));
    useEffect(() => {
        if (!hasRWindow) return undefined;
        if (!newRWindow) {
            const path = editingRWindow?.draft?.activation_config?.rscript;
            if (path) {
                // eslint-disable-next-line react-hooks/set-state-in-effect
                setRPathStatus({
                    [path]: {
                        checking: false,
                        found: editingRWindow.draft.check_status === 'ok',
                        message: editingRWindow.draft.check_message || '',
                        target: editingRWindow.draft.check_target || path,
                    },
                });
            }
            return undefined;
        }
        if (rProbeCache?.key === rPathKey) {
            setRPathStatus(rProbeCache.status);
            return undefined;
        }
        const pathsToCheck = rPaths.filter((path) => !rPathStatus[path]);
        if (pathsToCheck.length === 0) return undefined;
        const statusByLabel = new Map();
        Object.entries(rPathStatus).forEach(([path, status]) => {
            if (status && !status.checking) statusByLabel.set(enginePathLabel(path), status);
        });
        const inherited = {};
        const pendingPaths = [];
        pathsToCheck.forEach((path) => {
            const sameLabelStatus = statusByLabel.get(enginePathLabel(path));
            if (sameLabelStatus) inherited[path] = { ...sameLabelStatus, target: sameLabelStatus.target || path };
            else pendingPaths.push(path);
        });
        let cancelled = false;
        const checking = { ...rPathStatus, ...inherited };
        if (pendingPaths.length === 0) {
            setRPathStatus(checking);
            rProbeCache = { key: rPathKey, status: checking };
            return undefined;
        }
        pendingPaths.forEach((path) => { checking[path] = { checking: true }; });
        setRPathStatus(checking);
        Promise.all(pendingPaths.map(async (path) => {
            try {
                const res = await window.electronAPI.softwareInterfaceProbeTool({ path, args: '--version' });
                return [path, { checking: false, found: !!res?.found, message: res?.message || '', target: res?.target || '' }];
            } catch (e) {
                return [path, { checking: false, found: false, message: e.message, target: '' }];
            }
        })).then((entries) => {
            if (cancelled) return;
            setRPathStatus((prev) => {
                const status = { ...prev, ...Object.fromEntries(entries) };
                rProbeCache = { key: rPathKey, status };
                return status;
            });
        });
        return () => { cancelled = true; };
    }, [hasRWindow, newRWindow, editingRWindow, rPathKey]);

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

    const savedDockerPath = useMemo(() => {
        const saved = software.find((record) => record.activation_type === 'docker' && record.activation_config?.docker);
        return saved?.activation_config?.docker || '';
    }, [software]);

    const deepDockerRoot = useMemo(() => {
        const found = dockerPaths.find((path) => dockerPathStatus[path]?.found);
        if (found) return found;
        if (savedDockerPath) return savedDockerPath;
        if (dockerPaths[0]) return dockerPaths[0];
        return '';
    }, [dockerPaths, dockerPathStatus, savedDockerPath]);

    const dockerWindow = windows.find((w) => w.draft?.activation_type === 'docker');
    const activeDockerRoot = dockerWindow?.draft?.activation_config?.docker_root || dockerPaths[0] || '';

    useEffect(() => {
        if (!hasDockerWindow || !activeDockerRoot) {
            if (!(registerOpen && registerSection === 'deep')) {
                // eslint-disable-next-line react-hooks/set-state-in-effect
                setDockerImages([]);
            }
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
    }, [hasDockerWindow, activeDockerRoot, registerOpen, registerSection]);

    const addModuleUseTag = async (win) => {
        const path = String(win.moduleUseNew || '').trim();
        if (!path) return;
        const ok = await addPath('module', path);
        if (!ok) return;
        await loadPathConfig('module');
        const next = Array.from(new Set([...moduleUsePaths, path]));
        patchAc(win.key, 'module_use_paths', next);
        patchAc(win.key, 'module_use', next.join('\n'));
        updateWindow(win.key, { moduleUseNew: '' });
    };

    const removeModuleUseTag = async (win, path) => {
        await removePath('module', path);
        await loadPathConfig('module');
        const next = moduleUsePaths.filter((p) => p !== path);
        patchAc(win.key, 'module_use_paths', next);
        patchAc(win.key, 'module_use', next.join('\n'));
    };

    const addCondaPath = async (win) => {
        const path = String(win.condaNewPath || '').trim();
        if (!path) return;
        const ok = await addPath('conda', path);
        if (!ok) {
            updateWindow(win.key, { message: i18n.t('softwareInterfaceActions.addCondaFailed') });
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
        if (!hasCondaWindow || !newCondaWindow) return undefined;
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
    }, [hasCondaWindow, newCondaWindow, condaPathKey]);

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
        if (!hasApptainerWindow || !apptainerNeedsAutoCheck) return undefined;
        if (apptainerProbeCache && apptainerProbeCache.key === apptainerPathKey) {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setApptainerPathStatus(apptainerProbeCache.status);
            return undefined;
        }
        let cancelled = false;
        const initial = {};
        apptainerPaths.forEach((path) => { initial[path] = { checking: true }; });
        setApptainerPathStatus(initial);
        Promise.all(apptainerPaths.map(async (path) => {
            try {
                const res = await window.electronAPI.softwareInterfaceProbeTool({ path, args: '--version' });
                return [path, {
                    checking: false,
                    found: !!res?.found,
                    message: res?.message || '',
                    checkedAt: res?.checkedAt || '',
                }];
            } catch (e) {
                return [path, { checking: false, found: false, message: e.message, checkedAt: '' }];
            }
        })).then((entries) => {
            if (cancelled) return;
            const status = Object.fromEntries(entries);
            setApptainerPathStatus(status);
            apptainerProbeCache = { key: apptainerPathKey, status };
        });
        return () => { cancelled = true; };
    }, [hasApptainerWindow, apptainerNeedsAutoCheck, apptainerPathKey]);

    // 断开连接后清空，重新登录的第一次操作重新检测
    useEffect(() => {
        if (!connected) {
            apptainerProbeCache = null;
            pythonProbeCache = null;
            rProbeCache = null;
        }
    }, [connected]);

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
            updateWindow(win.key, { message: i18n.t('softwareInterfaceActions.addApptainerFailed') });
            return;
        }
        await loadPathConfig('apptainer');
        updateWindow(win.key, { apptainerNewPath: '', apptainerAdding: false });
    };

    const recheckAllApptainer = async () => {
        apptainerProbeCache = null;
        const paths = apptainerPaths.length ? apptainerPaths : ['apptainer', 'singularity'];
        await Promise.all(paths.map((path) => recheckApptainer(path)));
    };

    const recheckEnginePaths = async (paths, setStatus) => {
        const checking = {};
        paths.forEach((path) => { checking[path] = { checking: true }; });
        setStatus(checking);
        const entries = await Promise.all(paths.map(async (path) => {
            try {
                const res = await window.electronAPI.softwareInterfaceProbeTool({ path, args: '--version' });
                return [path, { checking: false, found: !!res?.found, message: res?.message || '', target: res?.target || '' }];
            } catch (e) {
                return [path, { checking: false, found: false, message: e.message, target: '' }];
            }
        }));
        const status = Object.fromEntries(entries);
        setStatus(status);
        return status;
    };

    const recheckPythonEngines = async () => {
        const status = await recheckEnginePaths(visiblePythonPaths, setPythonPathStatus);
        pythonProbeCache = { key: pythonPathKey, status };
    };
    const recheckREngines = async () => {
        const status = await recheckEnginePaths(visibleRPaths, setRPathStatus);
        rProbeCache = { key: rPathKey, status };
    };

    const addSifDir = async (win) => {
        const path = String(win.sifNewPath || '').trim();
        if (!path) return;
        const ok = await addPath('sif', path);
        if (!ok) {
            updateWindow(win.key, { message: i18n.t('softwareInterfaceActions.addSifFailed') });
            return;
        }
        await scanConda('sif');
        updateWindow(win.key, { sifNewPath: '', sifAdding: false });
    };

    const recheckCondaPath = async (path) => {
        if (!path) return;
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
                            dockerImageMessage: i18n.t('softwareInterfaceActions.imageMissing'),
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
            updateWindow(win.key, { message: i18n.t('softwareInterfaceActions.addDockerFailed') });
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
            updateWindow(win.key, { message: i18n.t('softwareInterfaceActions.deleteDockerFailed') });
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
            updateWindow(win.key, { message: i18n.t('softwareInterfaceActions.deleteCondaFailed') });
            return;
        }
        if (win.draft.activation_config?.conda_root === path) {
            patchAc(win.key, 'conda_root', '');
            patchAc(win.key, 'conda', '');
        }
    };

    useEffect(() => {
        if (!registerOpen || registerSection !== 'deep') return undefined;
        loadPathConfig('docker');
        loadPathConfig('apptainer');
        loadPathConfig('sif').then(() => scanConda('sif')).catch(() => {});
        loadPathConfig('conda').then(() => scanConda('conda')).catch(() => {});
        (async () => {
            await loadPathConfig('module');
            const modulePaths = useServerUserSoftwareStore.getState().pathConfig?.module?.extra || [];
            setModuleEngineStatus((prev) => ({ ...prev, checking: true }));
            try {
                const res = await window.electronAPI.softwareInterfaceProbeTool({ path: 'module', args: '--version' });
                const found = !!res?.found;
                setModuleEngineStatus({ checking: false, found, message: res?.message || '' });
                if (found) {
                    const pkgRes = await window.electronAPI.scannerGetEnvPackages({
                        envPath: 'module',
                        type: 'module',
                        modulePaths,
                    });
                    if (pkgRes?.success) setModulePackages(pkgRes.packages || []);
                }
            } catch {
                setModuleEngineStatus({ checking: false, found: false, message: '' });
            }
        })();
        if (apptainerPaths.length > 0) recheckAllApptainer();
        if (condaPaths.length > 0) recheckEnginePaths(condaPaths, setCondaPathStatus);
        if (dockerPaths.length > 0) recheckEnginePaths(dockerPaths, setDockerPathStatus);
        return undefined;
    }, [registerOpen, registerSection, loadPathConfig]);

    useEffect(() => {
        if (!registerOpen || registerSection !== 'deep') return undefined;
        let cancelled = false;
        const candidates = Array.from(new Set([
            deepDockerRoot,
            savedDockerPath,
            dockerPaths[0],
            'docker',
            '/usr/bin/docker',
        ].filter(Boolean)));
        if (candidates.length === 0) return undefined;
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setDockerLoading(true);
        (async () => {
            let loaded = false;
            for (const candidate of candidates) {
                if (cancelled) return;
                try {
                    const res = await window.electronAPI.scannerGetEnvPackages({ envPath: candidate, type: 'docker' });
                    if (res?.success && (res.packages || []).length > 0) {
                        setDockerImages(res.packages || []);
                        loaded = true;
                        break;
                    }
                } catch { /* ignore */ }
            }
            if (!cancelled && !loaded) setDockerImages([]);
            if (!cancelled) setDockerLoading(false);
        })();
        return () => { cancelled = true; };
    }, [registerOpen, registerSection, deepDockerRoot, savedDockerPath, dockerPaths]);

    return {
        condaPathStatus,
        pythonPathStatus,
        rPathStatus,
        apptainerPathStatus,
        dockerPathStatus,
        moduleEngineStatus,
        modulePackages,
        moduleLoading,
        modulePackageError,
        dockerImages,
        dockerLoading,
        dockerNewPath,
        setDockerNewPath,
        condaConfig,
        condaData,
        apptainerConfig,
        dockerConfig,
        sifData,
        pythonData,
        rData,
        condaPaths,
        visibleCondaPaths,
        visibleApptainerPaths,
        dockerPaths,
        pythonExtra,
        visiblePythonDefaults,
        rExtra,
        visibleRDefaults,
        moduleUsePaths,
        deepDockerRoot,
        addCondaPath,
        removeCondaPath,
        recheckCondaPath,
        addApptainerPath,
        removePath,
        recheckAllApptainer,
        recheckPythonEngines,
        recheckREngines,
        recheckDockerPath,
        addDockerPath,
        removeDockerPath,
        addModuleUseTag,
        removeModuleUseTag,
        addSifDir,
        scanConda,
        addPath,
        loadPathConfig,
    };
}
