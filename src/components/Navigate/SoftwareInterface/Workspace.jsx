// src/components/Navigate/SoftwareInterface/Workspace.jsx
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useVirtualizer } from '@tanstack/react-virtual';
import { createPortal } from 'react-dom';
import { formatRelativeTime } from '../SoftwareBase/utils/time';
import { formatContentSize } from '../SoftwareBase/utils/size';
import InlineClearButton from '../SoftwareBase/shared/InlineClearButton';
import SoftwareCard from './components/SoftwareCard';
import SoftwareList from './components/SoftwareList';
import SoftwareContextMenu from './components/SoftwareContextMenu';
import FlowPicker from './components/FlowPicker';
import AutoDetectModal from './components/AutoDetectModal';
import HelpWindow from './components/HelpWindow';
import EditorWindow from './components/EditorWindow';
import ActivationFields from './components/ActivationFields';
import useEnvironmentPaths from './hooks/useEnvironmentPaths';
import { normalizeVersionLabel } from './utils/version';
import {
    ACTIVATION_OPTIONS,
    EMPTY_SOFT,
    EMPTY_DETECT,
    SOFTWARE_LIST_COLUMNS,
    normalizeLegacyActivation,
    activationDetail,
    activationSubDetail,
    getHelpCommands,
} from './utils/softwareMeta';
import { collectFlowMainCommands, stripAnsi, detectHelpHeadings } from './utils/helpText';

// 修改前面的步骤后，后面的内容必须重新填写
function clearAfterStep(draft, step) {
    const next = { ...draft };
    if (step <= 1) {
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

const INTERFACE_HISTORY_LS_KEY = 'bioslurm_software_interface_history';
const INTERFACE_HISTORY_LS_VERSION = 1;
const INTERFACE_HISTORY_MAX = 10;

function loadInterfaceHistory() {
    try {
        const raw = localStorage.getItem(INTERFACE_HISTORY_LS_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!parsed || parsed._v !== INTERFACE_HISTORY_LS_VERSION) return [];
        if (!Array.isArray(parsed.items)) return [];
        return parsed.items
            .filter((item) => item && item.id)
            .slice(0, INTERFACE_HISTORY_MAX);
    } catch {
        return [];
    }
}

function saveInterfaceHistory(items) {
    try {
        localStorage.setItem(INTERFACE_HISTORY_LS_KEY, JSON.stringify({
            _v: INTERFACE_HISTORY_LS_VERSION,
            items: (items || []).slice(0, INTERFACE_HISTORY_MAX),
        }));
    } catch {
        /* ignore */
    }
}

export default function SoftwareInterfaceWorkspace({ connected = false }) {
    const { t } = useTranslation();
    const userUuid = (() => {
        try { return localStorage.getItem('bioslurm_user_uuid') || ''; } catch { return ''; }
    })();
    const [tab, setTab] = useState('all');
    const [viewMode, setViewMode] = useState('card');
    const [listColWidths, setListColWidths] = useState(() => (
        Object.fromEntries(SOFTWARE_LIST_COLUMNS.map((col) => [col.key, col.width]))
    ));
    const listResizeRef = useRef(null);
    const softwareViewRef = useRef(null);
    const softwareSelectionRef = useRef([]);
    const softwareDragRef = useRef({ down: false, startX: 0, startY: 0, base: [], dragged: false });
    const [selectedSoftware, setSelectedSoftware] = useState([]);
    const [lastSelectedSoftware, setLastSelectedSoftware] = useState(null);
    const [softwareSelectionBox, setSoftwareSelectionBox] = useState(null);
    const [blankContextMenu, setBlankContextMenu] = useState(null);
    const [keyword, setKeyword] = useState('');
    const [software, setSoftware] = useState([]);
    const [windows, setWindows] = useState([]);
    const [history, setHistory] = useState(() => loadInterfaceHistory());
    const [hoverHistory, setHoverHistory] = useState(false);
    const effectiveHistory = connected ? history : [];
    const [flowPickerOpen, setFlowPickerOpen] = useState(false);
    const [flowPickerMode, setFlowPickerMode] = useState('pending');
    const [deepFlow, setDeepFlow] = useState(null);
    const [deepCommands, setDeepCommands] = useState([]);
    const [deepCheckHelp, setDeepCheckHelp] = useState(true);
    const [deepSkipExisting, setDeepSkipExisting] = useState(true);
    const [helpOnlySelected, setHelpOnlySelected] = useState({});
    const [helpOnlyDetect, setHelpOnlyDetect] = useState({ loading: false, stopping: false, error: '', note: '', logs: [], progress: null });
    const helpOnlyCancelRef = useRef(false);
    const helpOnlySessionRef = useRef(0);
    const [deepChecked, setDeepChecked] = useState({});
    const [deepSubSelected, setDeepSubSelected] = useState({});
    const [deepEnvPopup, setDeepEnvPopup] = useState(null);
    const [deepDetect, setDeepDetect] = useState({ loading: false, error: '', note: '', logs: [], progress: null });
    const deepCancelRef = useRef(false);
    const deepSessionRef = useRef(0);

    useEffect(() => {
        saveInterfaceHistory(history);
    }, [history]);
    const engineSessionRef = useRef(0);
    const [registerOpen, setRegisterOpen] = useState(false);
    const [registerCloseConfirm, setRegisterCloseConfirm] = useState(false);
    const [registerSection, setRegisterSection] = useState('engine');
    const [engineDetect, setEngineDetect] = useState({ loading: false, error: '', engines: [], note: '' });
    const [flowLoading, setFlowLoading] = useState(false);
    const [flowRecords, setFlowRecords] = useState([]);
    const [flowSearchInput, setFlowSearchInput] = useState('');
    const [flowSearch, setFlowSearch] = useState('');
    const [flowTooltip, setFlowTooltip] = useState(null);
    const [pendingFlow, setPendingFlow] = useState(null);
    const [pendingCommandMenu, setPendingCommandMenu] = useState(null);
    const pendingCommandScrollRef = useRef(null);
    const pendingCommands = pendingFlow?.commands || [];
    const commandVirtualizer = useVirtualizer({
        count: pendingCommands.length,
        getScrollElement: () => pendingCommandScrollRef.current,
        estimateSize: () => 34,
        overscan: 8,
    });
    const [flowPickerWin, setFlowPickerWin] = useState({ x: 80, y: 60, w: 560, h: 480, maximized: false });
    const [flowCtxMenu, setFlowCtxMenu] = useState(null);
    const flowDraggingRef = useRef(false);
    const [sidebarSplitPct, setSidebarSplitPct] = useState(50);
    const sidebarSplitRef = useRef(null);
    const [listSort, setListSort] = useState({ key: 'name', direction: 'asc' });
    const [activeKey, setActiveKey] = useState('');
    const [editorMinimized, setEditorMinimized] = useState(false);
    const [titleBarSlot, setTitleBarSlot] = useState(null);
    const [registerMinimized, setRegisterMinimized] = useState(false);
    const [editorMaximized, setEditorMaximized] = useState(false);
    const [editorShell, setEditorShell] = useState({ x: 120, y: 70, w: 640, h: 600 });
    const editorShellRef = useRef(null);
    const [editorAutoHeight, setEditorAutoHeight] = useState(true);
    const [editorNeedsScroll, setEditorNeedsScroll] = useState(false);
    const editorShellInitRef = useRef(false);
    const editorBodyContentRef = useRef(null);
    const [ctxMenu, setCtxMenu] = useState(null);
    const [pendingDelete, setPendingDelete] = useState(null);
    const [helpModal, setHelpModal] = useState(null);
    const [helpWin, setHelpWin] = useState({ x: 80, y: 40, w: 900, h: 620, maximized: false });
    const [helpRefreshing, setHelpRefreshing] = useState({});
    const rootRef = useRef(null);

    useEffect(() => {
        const root = rootRef.current;
        const host = root?.closest?.('[data-sb-window-root]');
        setTitleBarSlot(host?.querySelector?.('[data-sb-titlebar-slot]') || null);
    }, []);

    useEffect(() => {
        softwareSelectionRef.current = selectedSoftware;
    }, [selectedSoftware]);

    useEffect(() => {
        const container = softwareViewRef.current;
        if (!container) return undefined;
        const onMouseDown = (event) => {
            if (event.button !== 0) return;
            const itemEl = event.target.closest('[data-software-id]');
            const interactive = event.target.closest('button,input,a,select,textarea,[role="button"]');
            if (interactive && (!itemEl || interactive !== itemEl)) return;
            softwareDragRef.current = {
                down: true,
                startX: event.clientX,
                startY: event.clientY,
                base: [...softwareSelectionRef.current],
                dragged: false,
                startedOnItem: !!itemEl,
            };
            setSoftwareSelectionBox({ left: event.clientX, top: event.clientY, width: 0, height: 0 });
        };
        const getHoveredSoftwareId = (clientX, clientY) => {
            const el = document.elementFromPoint(clientX, clientY);
            const item = el?.closest?.('[data-software-id]');
            return item?.getAttribute('data-software-id') || null;
        };
        const onMouseMove = (event) => {
            const drag = softwareDragRef.current;
            if (!drag.down) return;
            const dx = Math.abs(event.clientX - drag.startX);
            const dy = Math.abs(event.clientY - drag.startY);
            if (!drag.dragged && dx < 4 && dy < 4) return;
            drag.dragged = true;
            const left = Math.min(drag.startX, event.clientX);
            const top = Math.min(drag.startY, event.clientY);
            const width = Math.abs(event.clientX - drag.startX);
            const height = Math.abs(event.clientY - drag.startY);
            setSoftwareSelectionBox({ left, top, width, height });
            const ids = [];
            container.querySelectorAll('[data-software-id]').forEach((el) => {
                const rect = el.getBoundingClientRect();
                if (rect.right >= left && rect.left <= left + width && rect.bottom >= top && rect.top <= top + height) {
                    const id = el.getAttribute('data-software-id');
                    if (id) ids.push(id);
                }
            });
            const ctrl = event.ctrlKey || event.metaKey;
            let next;
            if (ctrl) {
                next = [...drag.base];
                ids.forEach((id) => {
                    const index = next.indexOf(id);
                    if (index >= 0) next.splice(index, 1);
                    else next.push(id);
                });
            } else {
                next = ids;
            }
            setSelectedSoftware(next);
            drag.lastResult = next;
            const hoveredId = getHoveredSoftwareId(event.clientX, event.clientY);
            if (hoveredId && next.includes(hoveredId)) setLastSelectedSoftware(hoveredId);
        };
        const onMouseUp = (event) => {
            const drag = softwareDragRef.current;
            if (!drag.down) return;
            if (drag.dragged) {
                const hoveredId = getHoveredSoftwareId(event.clientX, event.clientY);
                const result = drag.lastResult || softwareSelectionRef.current;
                if (hoveredId && result.includes(hoveredId)) {
                    setLastSelectedSoftware(hoveredId);
                }
            }
            if (!drag.dragged && !drag.startedOnItem) {
                setSelectedSoftware([]);
            }
            softwareDragRef.current = { ...drag, down: false };
            setSoftwareSelectionBox(null);
        };
        container.addEventListener('mousedown', onMouseDown);
        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
        return () => {
            container.removeEventListener('mousedown', onMouseDown);
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
        };
    }, [viewMode, connected]);
    const [helpTocActive, setHelpTocActive] = useState(null);
    const [helpFlashLine, setHelpFlashLine] = useState(null);
    const helpFlashTimer = useRef(null);
    const [helpMenu, setHelpMenu] = useState(null);
    const helpBodyRef = useRef(null);
    const helpLineRefs = useRef({});
    const helpLines = useMemo(
        () => (helpModal?.output ? stripAnsi(helpModal.output).replace(/\r\n/g, '\n').split('\n') : []),
        [helpModal?.output]
    );
    const helpHeadings = useMemo(() => detectHelpHeadings(helpLines), [helpLines]);

    useEffect(() => () => {
        if (helpFlashTimer.current) clearTimeout(helpFlashTimer.current);
    }, []);

    useEffect(() => {
        if (!pendingCommandMenu) return undefined;
        const close = (event) => {
            if (event?.target?.closest?.('[data-pending-command-menu]')) return;
            setPendingCommandMenu(null);
        };
        window.addEventListener('mousedown', close, true);
        return () => window.removeEventListener('mousedown', close, true);
    }, [pendingCommandMenu]);

    useEffect(() => {
        if (!flowCtxMenu) return undefined;
        const close = (event) => {
            if (event?.target?.closest?.('[data-flow-ctx-menu]')) return;
            setFlowCtxMenu(null);
        };
        window.addEventListener('mousedown', close, true);
        return () => window.removeEventListener('mousedown', close, true);
    }, [flowCtxMenu]);

    useEffect(() => {
        if (!helpMenu) return undefined;
        const close = (event) => {
            if (event?.target?.closest?.('[data-help-context-menu]')) return;
            setHelpMenu(null);
        };
        window.addEventListener('mousedown', close, true);
        window.addEventListener('scroll', close, true);
        return () => {
            window.removeEventListener('mousedown', close, true);
            window.removeEventListener('scroll', close, true);
        };
    }, [helpMenu]);
    const [loading, setLoading] = useState(false);
    const updateWindow = (key, patch) => setWindows((prev) => prev.map((w) => (w.key === key ? { ...w, ...patch } : w)));
    const patchAc = (key, k, v) => setWindows((prev) => prev.map((w) => {
        if (w.key !== key) return w;
        const shouldClear = !!w.wizardStep && w.wizardStep < 5;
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

    const {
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
    } = useEnvironmentPaths({
        windows,
        setWindows,
        software,
        connected,
        registerOpen,
        registerSection,
        updateWindow,
        patchAc,
    });

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const s = connected
                ? await window.electronAPI.softwareInterfaceList('', userUuid)
                : { success: true, records: [] };
            if (s?.success) setSoftware((s.records || []).map((record) => ({
                ...record,
                version: normalizeVersionLabel(record.version),
            })));
        } finally {
            setLoading(false);
        }
    }, [userUuid, connected]);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        load();
    }, [connected]); // eslint-disable-line react-hooks/exhaustive-deps

    const deepEnvironments = [
        { key: 'system', label: t('softwareInterfaceDetect.systemEnv'), ready: true },
        { key: 'conda', label: t('softwareInterfaceDetect.allCondaEnvs'), ready: (condaData?.items || []).some((item) => item.item_type === 'env') || condaPaths.some((path) => condaPathStatus[path]?.found) },
        { key: 'module', label: 'Environment Module', ready: moduleEngineStatus.found },
        { key: 'apptainer', label: 'Apptainer / Singularity', ready: visibleApptainerPaths.some((path) => apptainerPathStatus[path]?.found) },
        { key: 'docker', label: t('softwareInterfaceDetect.dockerImages'), ready: dockerImages.length > 0 || dockerPaths.some((path) => dockerPathStatus[path]?.found) },
    ];

    const deepEnvStatus = (env) => {
        if (env.key === 'module' && moduleEngineStatus.checking) return { label: t('softwareInterfaceDetect.checking'), cls: 'text-[#888]' };
        if (env.key === 'conda' && (condaData?.loading || condaPaths.some((path) => condaPathStatus[path]?.checking))) return { label: t('softwareInterfaceDetect.checking'), cls: 'text-[#888]' };
        if (env.key === 'docker' && (dockerLoading || dockerPaths.some((path) => dockerPathStatus[path]?.checking))) return { label: t('softwareInterfaceDetect.checking'), cls: 'text-[#888]' };
        if (env.key === 'apptainer' && visibleApptainerPaths.some((path) => apptainerPathStatus[path]?.checking)) return { label: t('softwareInterfaceDetect.checking'), cls: 'text-[#888]' };
        if (env.ready) return { label: t('softwareInterfaceDetect.valid'), cls: 'text-[#2f7d4a]' };
        return { label: t('softwareInterfaceDetect.unavailable'), cls: 'text-[#aaa]' };
    };

    const deepSubItems = useMemo(() => {
        const appBin = visibleApptainerPaths.find((path) => apptainerPathStatus[path]?.found) || visibleApptainerPaths[0] || 'apptainer';
        const dockerBin = dockerPaths.find((path) => dockerPathStatus[path]?.found) || deepDockerRoot || 'docker';
        const condaItems = (condaData?.items || [])
            .filter((item) => item.item_type === 'env')
            .map((item) => {
                const root = String(item.source_root || '').trim();
                const env = String(item.name || '').trim();
                return {
                    id: `${root}|${env}`,
                    label: env,
                    config: { conda_root: root, conda: `${root.replace(/\/$/, '')}/bin/conda`, env },
                };
            })
            .filter((item) => item.label && item.config.conda_root);
        const modules = (modulePackages || []).map((pkg) => {
            const value = pkg.version && pkg.version !== 'No version' ? `${pkg.name}/${pkg.version}` : pkg.name;
            return { id: value, label: value, config: { module: value } };
        });
        const sifs = (sifData?.items || [])
            .filter((item) => item.item_type === 'root' && item.source_root)
            .map((item) => ({
                id: item.source_root,
                label: item.source_root.split('/').filter(Boolean).pop() || item.source_root,
                config: { image: item.source_root, apptainer_bin: appBin },
            }));
        const images = (dockerImages || []).map((image) => {
            const name = `${image.name}${image.version ? `:${image.version}` : ''}`;
            return { id: name, label: name, config: { image: name, docker: dockerBin } };
        });
        return {
            system: [{ id: 'system', label: t('softwareInterfaceDetect.systemEnv'), config: {} }],
            conda: condaItems,
            module: modules,
            apptainer: sifs,
            docker: images,
        };
    }, [condaData, apptainerPathStatus, visibleApptainerPaths, modulePackages, sifData, dockerImages, dockerPaths, dockerPathStatus, deepDockerRoot]);

    const isDeepSubSelected = (key, id) => {
        const selected = deepSubSelected[key];
        return Array.isArray(selected) ? selected.includes(id) : true;
    };

    const deepSubCount = (key) => {
        const items = deepSubItems[key] || [];
        return {
            selected: items.filter((item) => isDeepSubSelected(key, item.id)).length,
            total: items.length,
        };
    };

    // 断开连接后清空，重新登录的第一次操作重新检测
    useEffect(() => {
        if (!connected) {
            setWindows([]);
            setActiveKey(null);
            setEditorMinimized(false);
            setEditorMaximized(false);
            setEditorAutoHeight(true);
            setEditorNeedsScroll(false);
            setHelpModal(null);
            setHelpMenu(null);
            setFlowPickerOpen(false);
            setFlowPickerMode('pending');
            setFlowCtxMenu(null);
            setFlowTooltip(null);
            setPendingCommandMenu(null);
            setSelectedSoftware([]);
            setLastSelectedSoftware(null);
            setSoftwareSelectionBox(null);
            setPendingDelete(null);
            setRegisterOpen(false);
            setRegisterMinimized(false);
            setRegisterSection('engine');
            deepCancelRef.current = true;
            deepSessionRef.current += 1;
            setDeepFlow(null);
            setDeepCommands([]);
            setDeepCheckHelp(true);
            setDeepChecked({});
            setDeepSubSelected({});
            setDeepEnvPopup(null);
            setDeepDetect({ loading: false, error: '', note: '', logs: [], progress: null });
            setEngineDetect({ loading: false, error: '', engines: [], note: '' });
            setHelpOnlyDetect({ loading: false, stopping: false, error: '', note: '', logs: [], progress: null });
            setHelpOnlySelected({});
        }
    }, [connected]);

    const addHistory = (entry) => setHistory((prev) => {
        if (!entry.id) return prev;
        const next = prev.filter((h) => h.id !== entry.id);
        return [{ ...entry, at: new Date().toISOString() }, ...next].slice(0, 10);
    });

    const startFlowPickerDrag = (e) => {
        if (flowPickerWin.maximized) return;
        e.preventDefault();
        e.stopPropagation();
        flowDraggingRef.current = true;
        setFlowTooltip(null);
        const startX = e.clientX;
        const startY = e.clientY;
        const start = { x: flowPickerWin.x, y: flowPickerWin.y, w: flowPickerWin.w, h: flowPickerWin.h };
        const bounds = rootRef.current?.getBoundingClientRect();
        const maxX = Math.max(0, (bounds?.width || 900) - start.w);
        const maxY = Math.max(0, (bounds?.height || 620) - start.h);
        let frame = 0;
        let next = null;
        const apply = () => {
            frame = 0;
            if (!next) return;
            const { x, y } = next;
            next = null;
            setFlowPickerWin((prev) => ({ ...prev, x, y }));
        };
        const onMove = (ev) => {
            next = {
                x: Math.min(maxX, Math.max(0, start.x + ev.clientX - startX)),
                y: Math.min(maxY, Math.max(0, start.y + ev.clientY - startY)),
            };
            if (!frame) frame = requestAnimationFrame(apply);
        };
        const onUp = () => {
            flowDraggingRef.current = false;
            if (frame) cancelAnimationFrame(frame);
            if (next) apply();
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
    };

    const startFlowPickerResize = (e) => {
        if (flowPickerWin.maximized) return;
        e.preventDefault();
        e.stopPropagation();
        flowDraggingRef.current = true;
        setFlowTooltip(null);
        const startX = e.clientX;
        const startY = e.clientY;
        const start = { w: flowPickerWin.w, h: flowPickerWin.h };
        const bounds = rootRef.current?.getBoundingClientRect();
        const maxW = Math.max(340, (bounds?.width || 900) - flowPickerWin.x);
        const maxH = Math.max(280, (bounds?.height || 620) - flowPickerWin.y);
        let frame = 0;
        let next = null;
        const apply = () => {
            frame = 0;
            if (!next) return;
            const { w, h } = next;
            next = null;
            setFlowPickerWin((prev) => ({ ...prev, w, h }));
        };
        const onMove = (ev) => {
            next = {
                w: Math.min(maxW, Math.max(340, start.w + ev.clientX - startX)),
                h: Math.min(maxH, Math.max(280, start.h + ev.clientY - startY)),
            };
            if (!frame) frame = requestAnimationFrame(apply);
        };
        const onUp = () => {
            flowDraggingRef.current = false;
            if (frame) cancelAnimationFrame(frame);
            if (next) apply();
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
    };

    const startSidebarSplit = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const el = sidebarSplitRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const onMove = (ev) => {
            const pct = ((ev.clientY - rect.top) / rect.height) * 100;
            setSidebarSplitPct(Math.min(75, Math.max(25, pct)));
        };
        const onUp = () => {
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        document.body.style.cursor = 'row-resize';
        document.body.style.userSelect = 'none';
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const openFlowPicker = async (mode = 'pending') => {
        setFlowTooltip(null);
        setFlowCtxMenu(null);
        setFlowPickerMode(mode === 'deep' ? 'deep' : 'pending');
        if (flowPickerOpen) {
            setFlowPickerOpen(false);
            return;
        }
        const bounds = rootRef.current?.getBoundingClientRect();
        const width = Math.min(620, Math.max(420, (bounds?.width || 620) - 80));
        const height = Math.min(520, Math.max(320, (bounds?.height || 520) - 80));
        setFlowPickerWin({
            x: Math.max(8, Math.round(((bounds?.width || width) - width) / 2)),
            y: Math.max(8, Math.round(((bounds?.height || height) - height) / 2)),
            w: width,
            h: height,
            maximized: false,
        });
        setFlowPickerOpen(true);
        setFlowSearchInput('');
        setFlowSearch('');
        if (flowLoading) return;
        setFlowLoading(true);
        try {
            const res = await window.electronAPI.softwareCommandList({ keyword: '' });
            if (res?.success) setFlowRecords(res.records || []);
            else if (Array.isArray(res?.records)) setFlowRecords(res.records);
        } finally {
            setFlowLoading(false);
        }
    };

    const selectFlow = async (record) => {
        const mode = flowPickerMode;
        let freshRecord = record;
        try {
            const res = await window.electronAPI.softwareCommandGet(record.id);
            if (res?.success && res.record) freshRecord = res.record;
        } catch (_) {}
        const commands = Array.from(collectFlowMainCommands(freshRecord.content_json || {})).sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
        if (mode === 'deep') {
            setDeepFlow({
                id: freshRecord.id,
                name: freshRecord.name,
                commands,
                record: freshRecord,
            });
            setDeepCommands(commands);
            setDeepChecked({});
            setDeepSubSelected({});
            setDeepEnvPopup(null);
            setDeepDetect({ loading: false, error: '', note: '', logs: [], progress: null });
            setFlowPickerOpen(false);
            setFlowTooltip(null);
            return;
        }
        setPendingFlow({
            id: freshRecord.id,
            name: freshRecord.name,
            note: freshRecord.content_json?.note || freshRecord.note || '',
            commands,
            record: freshRecord,
        });
        setFlowPickerOpen(false);
        setFlowTooltip(null);
    };

    const openFlowInWorkspace = (record) => {
        const isFlow = record.command_type === 'flow' || Array.isArray(record.content_json?.nodes);
        window.dispatchEvent(new CustomEvent('bioslurm-open-command-record', {
            detail: { id: record.id, kind: isFlow ? 'flow' : 'command' },
        }));
        setFlowCtxMenu(null);
        setFlowTooltip(null);
        setFlowPickerOpen(false);
    };

    useEffect(() => {
        if (!deepEnvPopup) return undefined;
        const close = (event) => {
            if (event?.target?.closest?.('[data-deep-env-popup]')) return;
            setDeepEnvPopup(null);
        };
        window.addEventListener('mousedown', close, true);
        return () => window.removeEventListener('mousedown', close, true);
    }, [deepEnvPopup]);

    useEffect(() => {
        if (!registerOpen) return undefined;
        const onKey = (event) => {
            if (event.key === 'Escape') {
                if (deepDetect.loading || engineDetect.loading || helpOnlyDetect.loading) setRegisterCloseConfirm(true);
                else setRegisterOpen(false);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [registerOpen, deepDetect.loading, engineDetect.loading, helpOnlyDetect.loading]);

    const openPendingCommand = (command, editExisting = false) => {
        setPendingCommandMenu(null);
        if (editExisting) {
            const existing = software.find((record) => record.name === command);
            if (existing) {
                openEditor('software', existing);
                return;
            }
        }
        openEditor('software', null, { name: command, step: 1 });
    };

    const resetRegisterModal = () => {
        deepCancelRef.current = true;
        deepSessionRef.current += 1;
        engineSessionRef.current += 1;
        helpOnlyCancelRef.current = true;
        helpOnlySessionRef.current += 1;
        setRegisterOpen(false);
        setRegisterCloseConfirm(false);
        setRegisterMinimized(false);
        setRegisterSection('engine');
        setDeepFlow(null);
        setDeepCommands([]);
        setDeepCheckHelp(true);
        setDeepChecked({});
        setDeepSubSelected({});
        setDeepEnvPopup(null);
        setDeepDetect({ loading: false, error: '', note: '', logs: [], progress: null });
        setEngineDetect({ loading: false, error: '', engines: [], note: '' });
        setHelpOnlyDetect({ loading: false, stopping: false, error: '', note: '', logs: [], progress: null });
        setHelpOnlySelected({});
    };

    const openRegisterModal = () => {
        resetRegisterModal();
        setRegisterOpen(true);
    };

    const requestCloseRegister = () => {
        if (deepDetect.loading || engineDetect.loading || helpOnlyDetect.loading) {
            setRegisterCloseConfirm(true);
            return;
        }
        resetRegisterModal();
    };

    const confirmCloseRegister = () => {
        resetRegisterModal();
        load();
    };

    const persistDetectedEngines = async (engines) => {
        const found = (engines || []).filter((engine) => engine.found && engine.command && engine.path);
        if (found.length === 0) return { saved: 0, existing: 0, engines };
        if (!window.electronAPI?.softwareInterfaceSave) {
            throw new Error(t('softwareInterfaceDetect.unsupportedWrite'));
        }
        let list = software;
        try {
            const res = await window.electronAPI.softwareInterfaceList('', userUuid);
            if (res?.success) list = res.records || [];
        } catch (_) {}
        const existingNames = new Set((list || []).map((record) => record.name));
        let saved = 0;
        let existing = 0;
        const failed = [];
        const statuses = new Map();
        for (const engine of found) {
            if (existingNames.has(engine.command)) {
                existing += 1;
                statuses.set(engine.id, 'exists');
                continue;
            }
            try {
                const res = await window.electronAPI.softwareInterfaceSave({
                    user_uuid: userUuid,
                    name: engine.command,
                    address: engine.path,
                    note: 'Auto detected',
                    activation_type: 'local',
                    activation_config: engine.group === 'python'
                        ? { python: engine.path }
                        : { rscript: engine.path },
                    version: engine.version || '',
                    version_source: 'auto',
                    check_mode: 'manual',
                    check_method: 'command',
                    check_config: {
                        help_commands: engine.help_commands || [],
                        help_command: (engine.help_commands || [])[0] || '',
                    },
                    help_contents: engine.help_contents || {},
                    check_timeout_ms: 8000,
                    check_status: 'ok',
                    check_message: 'Auto detected',
                    check_target: engine.path,
                    last_checked_at: new Date().toISOString(),
                });
                if (!res?.success) throw new Error(res?.error || t('softwareInterfaceDetect.saveFailed'));
                saved += 1;
                existingNames.add(engine.command);
                statuses.set(engine.id, 'added');
                if (res.record) {
                    const savedRecord = res.record;
                    setSoftware((prev) => [savedRecord, ...prev.filter((record) => record.id !== savedRecord.id)]);
                }
            } catch (error) {
                failed.push(`${engine.label} ${engine.command}: ${error.message}`);
                statuses.set(engine.id, 'failed');
            }
        }
        await load();
        const withStatus = (engines || []).map((engine) => ({
            ...engine,
            status: engine.found ? (statuses.get(engine.id) || 'notWritten') : 'notFound',
        }));
        if (failed.length) {
            const error = new Error(t('softwareInterfaceDetect.partialWriteFailed', { failed: failed.join(t('softwareInterfaceDetect.listSeparator')) }));
            error.engines = withStatus;
            throw error;
        }
        return { saved, existing, engines: withStatus };
    };

    const runDefaultEngineDetect = async () => {
        if (deepDetect.loading || helpOnlyDetect.loading) return;
        const session = engineSessionRef.current + 1;
        engineSessionRef.current = session;
        setRegisterSection('engine');
        setEngineDetect({ loading: true, error: '', engines: [], note: '' });
        if (!window.electronAPI?.softwareInterfaceDetectDefaultEngines) {
            setEngineDetect({ loading: false, error: t('softwareInterfaceDetect.unsupportedEngineDetect'), engines: [], note: '' });
            return;
        }
        try {
            const res = await window.electronAPI.softwareInterfaceDetectDefaultEngines({ timeoutMs: 8000 });
            if (session !== engineSessionRef.current) return;
            if (!res?.success) throw new Error(res?.error || t('softwareInterfaceDetect.detectFailed'));
            const engines = Array.isArray(res.engines) ? res.engines : [];
            setEngineDetect({ loading: false, error: '', engines, note: '' });
            try {
                const result = await persistDetectedEngines(engines);
                if (session !== engineSessionRef.current) return;
                const note = t('softwareInterfaceDetect.noteAdded', { saved: result.saved, existing: result.existing });
                setEngineDetect({ loading: false, error: '', engines: result.engines || engines, note });
            } catch (saveError) {
                if (session !== engineSessionRef.current) return;
                setEngineDetect({
                    loading: false,
                    error: saveError.message || t('softwareInterfaceDetect.writeInterfaceFailed'),
                    engines: saveError.engines || engines,
                    note: '',
                });
            }
        } catch (error) {
            if (session !== engineSessionRef.current) return;
            setEngineDetect({ loading: false, error: error.message || t('softwareInterfaceDetect.detectFailed'), engines: [], note: '' });
        }
    };

    const buildDeepJobs = () => {
        const jobs = [];
        const prefixes = { system: '', conda: 'Conda', module: 'Module', apptainer: 'Apptainer', docker: 'Docker' };
        for (const env of deepEnvironments) {
            if (deepChecked[env.key] === false) continue;
            for (const item of deepSubItems[env.key] || []) {
                if (!isDeepSubSelected(env.key, item.id)) continue;
                const prefix = prefixes[env.key] || '';
                let enginePrefixes = [];
                if (env.key === 'conda') {
                    const root = String(item.config?.conda_root || '').replace(/[\\/]+$/, '');
                    const name = String(item.config?.env || '').trim();
                    if (root) enginePrefixes = [name && name !== 'base' ? `${root}/envs/${name}` : root];
                } else if (env.key === 'module') {
                    enginePrefixes = (moduleUsePaths || []).map((path) => String(path || '').replace(/[\\/]+$/, '')).filter(Boolean);
                }
                jobs.push({
                    label: prefix ? `${prefix} · ${item.label}` : item.label,
                    type: env.key === 'system' ? 'local' : env.key,
                    config: item.config || {},
                    enginePrefixes,
                });
            }
        }
        return jobs;
    };

    const openDeepEnvPopup = (env, event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        setDeepEnvPopup({
            key: env.key,
            label: env.label,
            x: Math.max(8, Math.min(rect.left, window.innerWidth - 310)),
            y: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 380)),
        });
    };

    const toggleDeepSub = (key, id) => {
        const allIds = (deepSubItems[key] || []).map((item) => item.id);
        setDeepSubSelected((prev) => {
            const current = Array.isArray(prev[key]) ? prev[key] : allIds;
            const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
            return { ...prev, [key]: next };
        });
    };

    const setAllDeepSub = (key, selectAll) => {
        setDeepSubSelected((prev) => ({
            ...prev,
            [key]: selectAll ? (deepSubItems[key] || []).map((item) => item.id) : [],
        }));
    };

    const runDeepDetect = async () => {
        if (deepDetect.loading) {
            deepCancelRef.current = true;
            deepSessionRef.current += 1;
            setDeepDetect((prev) => ({ ...prev, loading: false, stopping: false, note: t('softwareInterfaceDetect.terminated') }));
            return;
        }
        if (engineDetect.loading || helpOnlyDetect.loading) return;
        if (!deepFlow) {
            setDeepDetect({ loading: false, error: t('softwareInterfaceDetect.chooseFlowFirst'), note: '', logs: [], progress: null });
            return;
        }
        if (!deepCommands.length) {
            setDeepDetect({ loading: false, error: deepFlow.commands.length ? t('softwareInterfaceDetect.keepOneCommand') : t('softwareInterfaceDetect.noDetectableMain'), note: '', logs: [], progress: null });
            return;
        }
        const selected = deepEnvironments.filter((env) => env.ready && deepChecked[env.key] !== false);
        if (selected.length === 0) {
            setDeepDetect({ loading: false, error: t('softwareInterfaceDetect.chooseEnvFirst'), note: '', logs: [], progress: null });
            return;
        }
        const jobs = buildDeepJobs();
        if (jobs.length === 0) {
            setDeepDetect({ loading: false, error: t('softwareInterfaceDetect.noDetectableAddresses'), note: '', logs: [], progress: null });
            return;
        }

        const envKeyFor = (type, config = {}) => {
            if (type === 'conda') return `${config.conda_root || ''}:${config.env || ''}`;
            if (type === 'module') return config.module || '';
            if (type === 'apptainer' || type === 'docker') return config.image || '';
            return '';
        };
        const recordKey = (type, config, name) => `${type}:${envKeyFor(type, config)}:${name}`;
        let existingRecords = software;
        try {
            const listRes = await window.electronAPI.softwareInterfaceList('', userUuid);
            if (listRes?.success) existingRecords = listRes.records || [];
        } catch (_) {}
        const normalizeTarget = (value) => {
            const path = String(value || '').trim();
            return /[\\/]/.test(path) ? path.replace(/[\\/]+$/, '') : '';
        };
        const identityKey = (type, config, name, target) => `${recordKey(type, config, name)}|${normalizeTarget(target)}`;
        const existingKeys = new Set((existingRecords || []).map((record) => identityKey(
            record.activation_type,
            record.activation_config || {},
            record.name,
            record.check_target
        )));
        const existingBaseKeys = new Set((existingRecords || []).map((record) => recordKey(
            record.activation_type,
            record.activation_config || {},
            record.name
        )));
        const existingByKey = new Map();
        for (const record of existingRecords || []) {
            existingByKey.set(identityKey(
                record.activation_type,
                record.activation_config || {},
                record.name,
                record.check_target
            ), record);
        }

        deepCancelRef.current = false;
        const session = deepSessionRef.current + 1;
        deepSessionRef.current = session;
        const total = jobs.length * deepCommands.length;
        let done = 0;
        let foundCount = 0;
        let versionCount = 0;
        let savedCount = 0;
        let existingCount = 0;
        const logs = [t('softwareInterfaceDetect.detectionStarted', { total })];

        setDeepDetect({ loading: true, stopping: false, error: '', note: '', logs: [...logs], progress: { done: 0, total, found: 0, saved: 0 } });
        const isExternalTarget = (job, target) => {
            const path = String(target || '').trim();
            const prefixes = Array.isArray(job.enginePrefixes) ? job.enginePrefixes : [];
            if (!path.startsWith('/') || prefixes.length === 0) return false;
            return !prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
        };
        for (const job of jobs) {
            for (const command of deepCommands) {
                if (deepCancelRef.current) break;
                const index = done + 1;
                if (deepSkipExisting && existingBaseKeys.has(recordKey(job.type, job.config || {}, command))) {
                    existingCount += 1;
                    done += 1;
                    logs.push(t('softwareInterfaceDetect.skipExistingLog', { index, total, label: job.label, command }));
                    if (logs.length > 400) logs.splice(0, logs.length - 400);
                    setDeepDetect((prev) => ({ ...prev, loading: true, stopping: deepCancelRef.current, error: '', note: '', logs: [...logs], progress: { done, total, found: foundCount, saved: savedCount } }));
                    continue;
                }
                const payload = {
                    name: command,
                    address: '',
                    activation_type: job.type,
                    activation_config: job.config || {},
                    check_config: {},
                    timeoutMs: 8000,
                };
                let found = false;
                let detail = '';
                try {
                    const bundle = await window.electronAPI.softwareInterfaceProbeBundle(payload);
                    if (session !== deepSessionRef.current) return;
                    found = !!bundle?.found;
                    if (found) {
                        foundCount += 1;
                        const version = bundle?.version || '';
                        if (version) versionCount += 1;
                        const helpCommands = deepCheckHelp && Array.isArray(bundle?.help_commands) ? bundle.help_commands : [];
                        const helpContents = deepCheckHelp && bundle?.help_contents && typeof bundle.help_contents === 'object'
                            ? bundle.help_contents
                            : {};
                        const key = identityKey(job.type, job.config || {}, command, bundle?.target || '');
                        const targetPath = String(bundle?.target || '').trim();
                        const externalTarget = isExternalTarget(job, targetPath);
                        const autoNote = externalTarget ? 'Auto detected · External' : 'Auto detected';
                        let writeState = '';
                        if (existingKeys.has(key)) {
                            existingCount += 1;
                            const existingRecord = existingByKey.get(key);
                            if (existingRecord) {
                                const previousCommands = getHelpCommands(existingRecord);
                                const mergedCommands = Array.from(new Set([...previousCommands, ...helpCommands]));
                                const mergedContents = {
                                    ...(existingRecord.help_contents || {}),
                                    ...helpContents,
                                };
                                const missingHelp = deepCheckHelp && mergedCommands.some(
                                    (item) => !String(mergedContents[item]?.content || '').trim()
                                );
                                const missingVersion = !existingRecord.version && !!version;
                                const nextVersion = version || normalizeVersionLabel(existingRecord.version);
                                const versionNeedsUpdate = !!nextVersion && nextVersion !== String(existingRecord.version || '').trim();
                                const noteNeedsUpdate = (!existingRecord.note || String(existingRecord.note).startsWith('Auto detected'))
                                    && existingRecord.note !== autoNote;
                                if ((missingHelp && helpCommands.length > 0) || missingVersion || versionNeedsUpdate || noteNeedsUpdate) {
                                    try {
                                        const saveRes = await window.electronAPI.softwareInterfaceSave({
                                            ...existingRecord,
                                            note: existingRecord.note && !String(existingRecord.note).startsWith('Auto detected')
                                                ? existingRecord.note
                                                : autoNote,
                                            version: nextVersion,
                                            version_source: existingRecord.version ? existingRecord.version_source : (version ? 'auto' : 'manual'),
                                            help_commands: mergedCommands,
                                            help_contents: mergedContents,
                                            check_config: {
                                                ...(existingRecord.check_config || {}),
                                                help_commands: mergedCommands,
                                                help_command: mergedCommands[0] || '',
                                            },
                                        });
                                        if (saveRes?.success && saveRes.record) {
                                            const savedRecord = saveRes.record;
                                            existingByKey.set(key, savedRecord);
                                            setSoftware((prev) => prev.map((item) => (item.id === savedRecord.id ? savedRecord : item)));
                                            writeState = t('softwareInterfaceDetect.writeCompleted');
                                        } else {
                                            writeState = t('softwareInterfaceDetect.exists');
                                        }
                                    } catch (_) {
                                        writeState = t('softwareInterfaceDetect.exists');
                                    }
                                } else {
                                    writeState = t('softwareInterfaceDetect.exists');
                                }
                            } else {
                                writeState = t('softwareInterfaceDetect.exists');
                            }
                        } else {
                            try {
                                const saveRes = await window.electronAPI.softwareInterfaceSave({
                                    user_uuid: userUuid,
                                    name: command,
                                    address: '',
                                    note: autoNote,
                                    activation_type: job.type,
                                    activation_config: job.config || {},
                                    version,
                                    version_source: version ? 'auto' : 'manual',
                                    check_mode: 'manual',
                                    check_method: 'command',
                                    check_config: {
                                        help_commands: helpCommands,
                                        help_command: helpCommands[0] || '',
                                    },
                                    help_contents: helpContents,
                                    check_timeout_ms: 8000,
                                    check_status: 'ok',
                                    check_message: 'Auto detected',
                                    check_target: targetPath,
                                    last_checked_at: new Date().toISOString(),
                                });
                                if (!saveRes?.success) throw new Error(saveRes?.error || t('softwareInterfaceDetect.saveFailed'));
                                existingKeys.add(key);
                                savedCount += 1;
                                writeState = t('softwareInterfaceDetect.written');
                                if (saveRes.record) {
                                    const savedRecord = saveRes.record;
                                    existingByKey.set(key, savedRecord);
                                    setSoftware((prev) => [savedRecord, ...prev.filter((record) => record.id !== savedRecord.id)]);
                                }
                            } catch (saveError) {
                                writeState = t('softwareInterfaceDetect.writeFailedState', { error: saveError.message });
                            }
                        }
                        detail = `${version ? t('softwareInterfaceDetect.versionFound', { version }) : t('softwareInterfaceDetect.commandFound')}${helpCommands.length ? t('softwareInterfaceDetect.helpFound', { commands: helpCommands.join(' / ') }) : ''}，${writeState}`;
                    } else {
                        detail = bundle?.message || t('softwareInterfaceDetect.notFound');
                    }
                } catch (error) {
                    detail = error.message || t('softwareInterfaceDetect.detectFailed');
                }
                if (session !== deepSessionRef.current) return;
                done += 1;
                logs.push(t('softwareInterfaceDetect.detectLog', { index, total, label: job.label, command, result: found ? t('softwareInterfaceDetect.passed', { detail }) : t('softwareInterfaceDetect.failedDetail', { detail }) }));
                if (logs.length > 400) logs.splice(0, logs.length - 400);
                setDeepDetect((prev) => ({ ...prev, loading: true, stopping: deepCancelRef.current, error: '', note: '', logs: [...logs], progress: { done, total, found: foundCount, saved: savedCount } }));
            }
            if (deepCancelRef.current) break;
        }
        if (session !== deepSessionRef.current) return;
        const cancelled = deepCancelRef.current;
        deepCancelRef.current = false;
        await load();
        if (session !== deepSessionRef.current) return;
        setDeepDetect({
            loading: false,
            stopping: false,
            error: '',
            note: cancelled
                ? t('softwareInterfaceDetect.terminatedSummary', { done, total, found: foundCount, saved: savedCount, existing: existingCount })
                : t('softwareInterfaceDetect.completedSummary', { done, total, found: foundCount, saved: savedCount, existing: existingCount }),
            logs,
            progress: { done, total, found: foundCount, saved: savedCount },
        });
    };

    const runHelpOnlyDetect = async () => {
        if (helpOnlyDetect.loading) {
            helpOnlyCancelRef.current = true;
            helpOnlySessionRef.current += 1;
            setHelpOnlyDetect((prev) => ({ ...prev, loading: false, stopping: false, note: t('softwareInterfaceDetect.terminated') }));
            return;
        }
        if (engineDetect.loading || deepDetect.loading) return;
        const targets = helpMissingSoftware.filter((record) => helpOnlySelected[record.id] !== false);
        if (targets.length === 0) {
            setHelpOnlyDetect({ loading: false, stopping: false, error: t('softwareInterfaceEditor.helpChooseOne'), note: '', logs: [], progress: null });
            return;
        }
        const session = helpOnlySessionRef.current + 1;
        helpOnlySessionRef.current = session;
        helpOnlyCancelRef.current = false;
        const total = targets.length;
        let done = 0;
        let foundCount = 0;
        const logs = [t('softwareInterfaceEditor.helpStarted', { total })];
        setHelpOnlyDetect({ loading: true, stopping: false, error: '', note: '', logs: [...logs], progress: { done: 0, total, found: 0 } });
        for (const record of targets) {
            if (helpOnlyCancelRef.current) break;
            let commands = [];
            let contents = {};
            try {
                const res = await window.electronAPI.softwareInterfaceDetectHelp({
                    name: record.name,
                    address: record.address || '',
                    check_target: record.check_target || '',
                    activation_type: record.activation_type,
                    activation_config: record.activation_config || {},
                    check_config: record.check_config || {},
                    timeoutMs: record.check_timeout_ms || 8000,
                });
                commands = Array.isArray(res?.commands) ? res.commands : [];
                contents = res?.contents && typeof res.contents === 'object' ? res.contents : {};
            } catch (_) {}
            if (session !== helpOnlySessionRef.current) return;
            if (commands.length > 0) {
                try {
                    const saveRes = await window.electronAPI.softwareInterfaceSave({
                        ...record,
                        note: record.note || 'Auto detected',
                        help_commands: commands,
                        help_contents: contents,
                        check_config: {
                            ...(record.check_config || {}),
                            help_commands: commands,
                            help_command: commands[0] || '',
                        },
                    });
                    if (saveRes?.success) {
                        foundCount += 1;
                        if (saveRes.record) {
                            const savedRecord = saveRes.record;
                            setSoftware((prev) => prev.map((item) => (item.id === savedRecord.id ? savedRecord : item)));
                        }
                    }
                } catch (_) {}
            }
            done += 1;
            logs.push(t('softwareInterfaceEditor.helpLog', { done, total, name: record.name || t('softwareRunMisc.untitled'), result: commands.length ? t('softwareInterfaceEditor.helpCommands', { commands: commands.join(' / ') }) : t('softwareInterfaceEditor.helpNotFound') }));
            if (logs.length > 400) logs.splice(0, logs.length - 400);
            setHelpOnlyDetect((prev) => ({
                ...prev,
                loading: true,
                stopping: helpOnlyCancelRef.current,
                logs: [...logs],
                progress: { done, total, found: foundCount },
            }));
        }
        const cancelled = helpOnlyCancelRef.current;
        helpOnlyCancelRef.current = false;
        await load();
        if (session !== helpOnlySessionRef.current) return;
        setHelpOnlyDetect({
            loading: false,
            stopping: false,
            error: '',
            note: cancelled ? t('softwareInterfaceEditor.helpTerminated', { count: foundCount }) : t('softwareInterfaceEditor.helpCompleted', { count: foundCount }),
            logs,
            progress: { done, total, found: foundCount },
        });
    };

    const jumpToPendingFlow = () => {
        if (!pendingFlow?.id) return;
        window.dispatchEvent(new CustomEvent('bioslurm-open-command-record', {
            detail: { id: pendingFlow.id, kind: 'flow' },
        }));
        setPendingCommandMenu(null);
    };

    const handleListSort = (key) => {
        setListSort((prev) => (
            prev.key === key
                ? { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' }
                : { key, direction: 'asc' }
        ));
    };

    const handleListColResizeStart = (key, e) => {
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const startWidth = listColWidths[key];
        const minWidth = SOFTWARE_LIST_COLUMNS.find((col) => col.key === key)?.minWidth || 50;
        listResizeRef.current = { key, startX, startWidth, minWidth };
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
        const onMove = (ev) => {
            if (!listResizeRef.current) return;
            const next = Math.max(listResizeRef.current.minWidth, listResizeRef.current.startWidth + ev.clientX - listResizeRef.current.startX);
            setListColWidths((prev) => ({ ...prev, [listResizeRef.current.key]: next }));
        };
        const onUp = () => {
            listResizeRef.current = null;
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
    };

    const helpMissingSoftware = useMemo(
        () => (software || []).filter((record) => {
            const commands = getHelpCommands(record);
            if (commands.length === 0) return true;
            return commands.some((command) => !String(record.help_contents?.[command]?.content || '').trim());
        }),
        [software]
    );

    const filteredSoftware = useMemo(() => {
        const isAutoRecord = (record) => String(record?.note || '').startsWith('Auto detected')
            || String(record?.check_message || '').startsWith('Auto detected');
        const isExternalRecord = (record) => String(record?.note || '').includes('External');
        let rows = software || [];
        if (tab === 'internal') rows = rows.filter((record) => !isExternalRecord(record));
        else if (tab === 'external') rows = rows.filter(isExternalRecord);
        else if (tab === 'manual') rows = rows.filter((record) => !isAutoRecord(record));
        else if (tab === 'auto') rows = rows.filter(isAutoRecord);
        const kw = String(keyword || '').trim().toLowerCase();
        if (!kw) return rows;
        return rows.filter((record) => String(record.name || '').toLowerCase().includes(kw));
    }, [software, keyword, tab]);

    const sortedSoftware = useMemo(() => {
        const rows = [...filteredSoftware];
        const { key, direction } = listSort;
        rows.sort((a, b) => {
            let va;
            let vb;
            if (key === 'env') {
                va = activationDetail(a);
                vb = activationDetail(b);
            } else if (key === 'env_detail') {
                va = activationSubDetail(a);
                vb = activationSubDetail(b);
            } else if (key === 'check') {
                va = a.check_status || '';
                vb = b.check_status || '';
            } else if (key === 'time') {
                va = a.last_checked_at || '';
                vb = b.last_checked_at || '';
            } else if (key === 'target') {
                va = a.check_target || a.address || '';
                vb = b.check_target || b.address || '';
            } else {
                va = a[key] || '';
                vb = b[key] || '';
            }
            const cmp = String(va).localeCompare(String(vb), 'zh', { numeric: true, sensitivity: 'base' });
            return direction === 'asc' ? cmp : -cmp;
        });
        return rows;
    }, [filteredSoftware, listSort]);

    useEffect(() => {
        const onKey = (event) => {
            const tag = String(event.target?.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select' || event.target?.isContentEditable) return;
            if (!(event.ctrlKey || event.metaKey) || String(event.key).toLowerCase() !== 'a') return;
            const root = rootRef.current;
            if (!root || root.offsetParent === null) return;
            event.preventDefault();
            const ids = sortedSoftware.map((record) => record.id);
            setSelectedSoftware(ids);
            setLastSelectedSoftware(ids[ids.length - 1] || null);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [sortedSoftware]);

    const softwareTableWidth = SOFTWARE_LIST_COLUMNS.reduce((sum, col) => sum + (listColWidths[col.key] || 0), 0);
    const highestFlows = flowRecords.filter((record) => !record.source_id);
    const visibleFlows = highestFlows.filter((record) => {
        const kw = flowSearch.trim().toLowerCase();
        if (!kw) return true;
        const name = String(record.name || '').toLowerCase();
        const note = String(record.content_json?.note || record.note || '').toLowerCase();
        return name.includes(kw) || note.includes(kw);
    });
    const activeEditorWindow = windows.find((w) => w.key === activeKey) || windows[windows.length - 1] || null;
    const openContextMenu = (e, record) => {
        e.preventDefault();
        e.stopPropagation();
        const ids = selectedSoftware.includes(record.id) ? [...selectedSoftware] : [record.id];
        if (!selectedSoftware.includes(record.id)) {
            setSelectedSoftware([record.id]);
            setLastSelectedSoftware(record.id);
        }
        setCtxMenu({ x: e.clientX, y: e.clientY, record, ids });
    };

    const openBlankContextMenu = (e) => {
        if (e.target.closest?.('[data-software-id]')) return;
        e.preventDefault();
        setCtxMenu(null);
        setBlankContextMenu({ x: e.clientX, y: e.clientY });
    };

    useEffect(() => {
        if (!blankContextMenu) return undefined;
        const close = () => setBlankContextMenu(null);
        window.addEventListener('mousedown', close);
        return () => window.removeEventListener('mousedown', close);
    }, [blankContextMenu]);

    const selectSoftware = (event, record) => {
        if (softwareDragRef.current.dragged) {
            softwareDragRef.current.dragged = false;
            return;
        }
        if (event.target.closest?.('button,input,a,[role="button"]')) {
            // 卡片内的帮助按钮等交互元素不触发选择
            if (event.target.closest?.('button') !== event.currentTarget) return;
        }
        const id = record.id;
        if (event.shiftKey && lastSelectedSoftware) {
            const ids = sortedSoftware.map((item) => item.id);
            const from = ids.indexOf(lastSelectedSoftware);
            const to = ids.indexOf(id);
            if (from >= 0 && to >= 0) {
                const range = ids.slice(Math.min(from, to), Math.max(from, to) + 1);
                setSelectedSoftware(range);
                setLastSelectedSoftware(id);
                return;
            }
        }
        if (event.ctrlKey || event.metaKey) {
            setSelectedSoftware((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
            setLastSelectedSoftware(id);
            return;
        }
        setSelectedSoftware([id]);
        setLastSelectedSoftware(id);
    };

    const deleteRecord = (record) => {
        if (!record?.id) return;
        setPendingDelete({ record });
    };

    const confirmDelete = async () => {
        const pending = pendingDelete;
        const records = pending?.records?.length ? pending.records : (pending?.record ? [pending.record] : []);
        if (records.length === 0) return;
        const deletedIds = [];
        const failed = [];
        for (const record of records) {
            const res = await window.electronAPI.softwareInterfaceDelete(record.id);
            if (res?.success) deletedIds.push(record.id);
            else failed.push(`${record.name || record.id}: ${res?.error || t('softwareRunMain.deleteFailed')}`);
        }
        if (deletedIds.length > 0) {
            if (pending.editorKey) closeWindow(pending.editorKey);
            else setWindows((prev) => prev.filter((w) => !deletedIds.includes(w.draft?.id)));
            setSelectedSoftware((prev) => prev.filter((id) => !deletedIds.includes(id)));
            if (deletedIds.includes(lastSelectedSoftware)) setLastSelectedSoftware(null);
        }
        if (failed.length > 0) {
            setPendingDelete({ ...pending, records: records.filter((record) => !deletedIds.includes(record.id)), error: failed.join('；') });
            await load();
            return;
        }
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

    const openEditor = (editorKind, record = null, options = {}) => {
        if (editorKind === 'software' && !connected) return;
        record = normalizeLegacyActivation(record);
        setEditorMinimized(false);
        setEditorNeedsScroll(false);
        const prefilledName = String(options.name || '').trim();
        const key = `${editorKind}:${record?.id || (prefilledName ? `new:${prefilledName}` : 'new')}`;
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
            if (exists) {
                return prev.map((w) => (w.key === key
                    ? {
                        ...w,
                        minimized: false,
                    }
                    : w));
            }
            const idx = prev.length;
            const initialStep = record ? 5 : (prefilledName ? (Number(options.step) || 2) : 1);
            return [...prev, {
                key,
                editorKind,
                draft: record
                    ? { ...(editorKind === 'software' ? EMPTY_SOFT : EMPTY_DETECT), ...record }
                    : {
                        ...(editorKind === 'software' ? EMPTY_SOFT : EMPTY_DETECT),
                        user_uuid: userUuid,
                        ...(prefilledName ? { name: prefilledName } : {}),
                    },
                x: 120 + (idx % 4) * 24,
                y: 70 + (idx % 4) * 20,
                w: 640,
                autoHeight: true,
                h: null,
                minimized: false,
                message: '',
                wizardStep: editorKind === 'software' ? initialStep : 0,
                wizardMaxStep: editorKind === 'software' ? (record ? 5 : initialStep) : 1,
                editing: !!record,
                wizardAddressMode: 'default',
                wizardProbe: initialProbe,
                envProbe: null,
                envProbing: false,
                helpAdding: false,
                helpNewCommand: '',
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
        return key;
    };

    const openHistory = (h) => {
        if (!h.id) return;
        const list = software;
        const record = list.find((r) => r.id === h.id);
        if (record) openEditor(h.type, record);
    };

    const closeWindow = (key) => {
        setWindows((prev) => {
            const remaining = prev.filter((w) => w.key !== key);
            if (activeKey === key) setActiveKey(remaining[remaining.length - 1]?.key || '');
            return remaining;
        });
    };

    useEffect(() => {
        if (windows.length === 0) {
            setEditorMinimized(false);
            setEditorMaximized(false);
            setEditorAutoHeight(true);
            setEditorNeedsScroll(false);
            return;
        }
        if (!editorShellInitRef.current) {
            const first = windows[0];
            const bounds = rootRef.current?.getBoundingClientRect();
            const width = first.w || 640;
            const maxX = Math.max(0, (bounds?.width || width) - width - 12);
            setEditorShell({
                x: Math.min(Math.max(276, first.x || 276), maxX),
                y: first.y || 70,
                w: width,
                h: 600,
            });
            editorShellInitRef.current = true;
        }
    }, [windows.length]);

    const closeAllWindows = () => {
        setWindows([]);
        setActiveKey('');
        setEditorMinimized(false);
        setEditorMaximized(false);
    };

    useEffect(() => {
        if (!editorAutoHeight || editorMaximized || windows.length === 0) return undefined;
        const el = editorBodyContentRef.current;
        if (!el) return undefined;
        const resize = () => {
            const bounds = rootRef.current?.getBoundingClientRect();
            const maxHeight = Math.max(320, (bounds?.height || 700) - editorShell.y - 12);
            const contentHeight = el.scrollHeight + 58;
            const needsScroll = contentHeight > maxHeight;
            setEditorNeedsScroll((prev) => (prev === needsScroll ? prev : needsScroll));
            const target = needsScroll ? maxHeight : Math.max(320, contentHeight);
            setEditorShell((prev) => (Math.abs(prev.h - target) < 1 ? prev : { ...prev, h: target }));
        };
        resize();
        const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
        observer?.observe(el);
        return () => observer?.disconnect();
    }, [editorAutoHeight, editorMaximized, activeKey, windows.length, editorShell.y]);

    const startEditorShellDrag = (e) => {
        if (e.detail >= 2) return;
        if (e.target.closest?.('button,input,select,textarea,[data-editor-tab]')) return;
        e.preventDefault();
        let start = { x: editorShell.x, y: editorShell.y };
        let base = { x: editorShell.x, y: editorShell.y, w: editorShell.w, h: editorShell.h };
        if (editorMaximized) {
            const bounds = rootRef.current?.getBoundingClientRect();
            const boundsW = Math.max(1, bounds?.width || 900);
            const boundsH = Math.max(1, bounds?.height || 700);
            const w = Math.min(720, Math.max(560, boundsW - 80));
            const h = Math.min(640, Math.max(400, boundsH - 80));
            const px = Math.max(0, e.clientX - (bounds?.left || 0));
            const py = Math.max(0, e.clientY - (bounds?.top || 0));
            const x = Math.max(0, Math.min(boundsW - w, px - (px / boundsW) * w));
            const y = Math.max(0, Math.min(boundsH - h, py - (py / boundsH) * h));
            base = { x, y, w, h };
            start = { x, y };
        }
        const sx = e.clientX;
        const sy = e.clientY;
        const latest = { x: start.x, y: start.y };
        let pendingRestore = editorMaximized;
        let moved = false;
        let frame = 0;
        const apply = () => {
            frame = 0;
            if (!editorShellRef.current) return;
            editorShellRef.current.style.left = `${latest.x}px`;
            editorShellRef.current.style.top = `${latest.y}px`;
            editorShellRef.current.style.width = `${base.w}px`;
            editorShellRef.current.style.height = `${base.h}px`;
        };
        const onMove = (ev) => {
            const dx = ev.clientX - sx;
            const dy = ev.clientY - sy;
            if (!moved && Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
            moved = true;
            if (pendingRestore) {
                pendingRestore = false;
                setEditorMaximized(false);
                setEditorShell({ ...base });
            }
            latest.x = Math.max(0, start.x + dx);
            latest.y = Math.max(0, start.y + dy);
            if (!frame) frame = requestAnimationFrame(apply);
        };
        const onUp = () => {
            if (frame) cancelAnimationFrame(frame);
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            if (moved) setEditorShell((prev) => ({ ...prev, x: latest.x, y: latest.y }));
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const toggleEditorMaximized = () => {
        const next = !editorMaximized;
        setEditorMaximized(next);
        if (next) setEditorNeedsScroll(true);
    };

    const startEditorShellResize = (e) => {
        setEditorAutoHeight(false);
        setEditorNeedsScroll(true);
        e.preventDefault();
        e.stopPropagation();
        const sx = e.clientX;
        const sy = e.clientY;
        const start = { w: editorShell.w, h: editorShell.h };
        const latest = { w: start.w, h: start.h };
        let frame = 0;
        const apply = () => {
            frame = 0;
            if (!editorShellRef.current) return;
            editorShellRef.current.style.width = `${latest.w}px`;
            editorShellRef.current.style.height = `${latest.h}px`;
        };
        const onMove = (ev) => {
            latest.w = Math.max(520, start.w + ev.clientX - sx);
            latest.h = Math.max(320, start.h + ev.clientY - sy);
            if (!frame) frame = requestAnimationFrame(apply);
        };
        const onUp = () => {
            if (frame) cancelAnimationFrame(frame);
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            setEditorShell((prev) => ({ ...prev, w: latest.w, h: latest.h }));
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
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
        const shouldClear = !!w.wizardStep && w.wizardStep < 5;
        const base = shouldClear ? clearAfterStep(w.draft, w.wizardStep) : w.draft;
        return {
            ...w,
            draft: { ...base, ...patch },
            wizardProbe: shouldClear ? null : w.wizardProbe,
            wizardMaxStep: shouldClear ? w.wizardStep : w.wizardMaxStep,
        };
    }));
    const patchCc = (key, k, v) => setWindows((prev) => prev.map((w) => (w.key === key
        ? { ...w, draft: { ...w.draft, check_config: { ...(w.draft.check_config || {}), [k]: v } } }
        : w)));

    const patchHelpCommands = (key, commands, contents = null) => setWindows((prev) => prev.map((w) => (w.key === key
        ? {
            ...w,
            draft: {
                ...w.draft,
                help_commands: commands,
                ...(contents ? { help_contents: { ...(w.draft.help_contents || {}), ...contents } } : {}),
                check_config: {
                    ...(w.draft.check_config || {}),
                    help_commands: commands,
                    help_command: commands[0] || '',
                },
            },
        }
        : w)));

    const saveWindow = async (win) => {
        const isSoft = win.editorKind === 'software';
        if (isSoft && !win.draft.id && !connected) {
            updateWindow(win.key, { message: t('softwareInterfaceEditor.connectFirst') });
            return;
        }
        if (isSoft && !win.draft.id && !userUuid) {
            updateWindow(win.key, { message: t('softwareInterfaceEditor.identifyingUser') });
            return;
        }
        const ac = win.draft.activation_config || {};
        const imageName = String(ac.image || '').split('/').pop().split(':')[0];
        const finalName = String(win.draft.name || '').trim()
            || imageName
            || String(ac.env || '').trim()
            || String(ac.module || '').trim()
            || t('softwareInterfaceEditor.unnamedSoftware');
        updateWindow(win.key, { saveError: '' });
        try {
            const finalAc = { ...(win.draft.activation_config || {}) };
            const helpCommands = getHelpCommands(win.draft);
            const finalCc = {
                ...(win.draft.check_config || {}),
                help_commands: helpCommands,
                help_command: helpCommands[0] || '',
            };
            if ((win.draft.activation_type === 'docker' || win.draft.activation_type === 'apptainer')
                && !(Array.isArray(finalAc.container_mounts) ? finalAc.container_mounts.length : finalAc.container_mounts)) {
                finalAc.container_mounts = ['/data'];
            }
            if (win.draft.activation_type === 'apptainer' && !finalAc.apptainer_bin) {
                finalAc.apptainer_bin = visibleApptainerPaths[0] || 'apptainer';
            }
            if (win.draft.activation_type === 'module') {
                finalAc.module_use_paths = [...moduleUsePaths];
                finalAc.module_use = moduleUsePaths.join('\n');
                delete finalAc.module_init;
            }
            const selectedEnginePath = win.draft.activation_type === 'python'
                ? (finalAc.python || '')
                : (win.draft.activation_type === 'r' ? (finalAc.rscript || '') : '');
            const selectedEngineState = win.draft.activation_type === 'python'
                ? pythonPathStatus[selectedEnginePath]
                : (win.draft.activation_type === 'r' ? rPathStatus[selectedEnginePath] : null);
            const fallbackCheckTarget = win.draft.check_target
                || selectedEnginePath
                || (win.draft.address
                    ? `${String(win.draft.address).replace(/[\\/]+$/, '')}/${win.draft.name || finalName}`
                    : (win.draft.name || finalName));
            const checkFields = win.wizardProbe
                ? {
                    check_status: win.wizardProbe.found ? 'ok' : 'missing',
                    check_message: win.wizardProbe.message || (win.wizardProbe.found ? t('softwareInterfaceEditor.detectPassed') : t('softwareInterfaceEditor.notDetected')),
                    check_target: win.wizardProbe.target || fallbackCheckTarget,
                    last_checked_at: win.wizardProbe.checkedAtISO || new Date().toISOString(),
                }
                : win.envProbe
                    ? {
                        check_status: win.envProbe.found ? 'ok' : 'missing',
                        check_message: win.envProbe.message || (win.envProbe.found ? t('softwareInterfaceEditor.envAvailable') : t('softwareInterfaceEditor.envUnavailable')),
                        check_target: finalAc.env_command || fallbackCheckTarget,
                        last_checked_at: win.envProbe.checkedAtISO || new Date().toISOString(),
                    }
                    : {
                    check_status: selectedEnginePath
                        ? (selectedEngineState?.found ? 'ok' : 'missing')
                        : (win.draft.check_status || 'unknown'),
                    check_message: selectedEnginePath
                        ? (selectedEngineState?.found ? t('softwareInterfaceEditor.validEngineChosen') : t('softwareInterfaceEditor.engineUnavailable'))
                        : (win.draft.check_message || t('softwareInterfaceEditor.notDetectedShort')),
                    check_target: fallbackCheckTarget,
                    last_checked_at: win.draft.last_checked_at || (selectedEnginePath ? new Date().toISOString() : ''),
                };
            const res = await window.electronAPI.softwareInterfaceSave({
                ...win.draft,
                name: finalName,
                user_uuid: win.draft.user_uuid || userUuid,
                activation_config: finalAc,
                check_config: finalCc,
                ...checkFields,
            });
            if (!res?.success) {
                updateWindow(win.key, { message: res?.error || t('softwareInterfaceDetect.saveFailed'), saveError: res?.error || t('softwareInterfaceDetect.saveFailed') });
                return;
            }
            try {
                await window.electronAPI.softwareManualSync({
                    user_uuid: res.record.user_uuid || win.draft.user_uuid || userUuid,
                    software_interface_id: res.record.id,
                    name: res.record.name,
                    version: res.record.version,
                    note: res.record.note,
                    help_commands: finalCc.help_commands,
                });
            } catch { /* ignore manual sync errors */ }
            updateWindow(win.key, { draft: { ...win.draft, ...res.record }, message: t('softwareInterfaceEditor.savedOk') });
            addHistory({ type: win.editorKind, id: res.record.id, name: res.record.name, action: win.draft.id ? t('softwareInterfaceEditor.editAction') : t('softwareInterfaceEditor.newAction') });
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

    const showSoftware = connected;
    const softwareUnavailable = !connected;
    const totalCount = connected ? filteredSoftware.length : 0;

    const probeDirectEnv = async (win) => {
        const command = String(win.draft.activation_config?.env_command || '').trim();
        if (!command) {
            updateWindow(win.key, { envProbe: { found: false, message: t('softwareInterfaceEditor.fillEnvFirst') } });
            return;
        }
        updateWindow(win.key, { envProbing: true, envProbe: null });
        const res = await window.electronAPI.softwareInterfaceProbeEnvCommand({ command });
        updateWindow(win.key, {
            envProbing: false,
            envProbe: {
                found: !!res?.found,
                message: res?.message || '',
                checkedAt: res?.checkedAt ? new Date(res.checkedAt).toLocaleString() : new Date().toLocaleString(),
                checkedAtISO: res?.checkedAt || new Date().toISOString(),
            },
        });
    };

    const syncHelpManual = async (win, commands = getHelpCommands(win.draft)) => {
        const d = win.draft;
        if (!d.id) return;
        try {
            await window.electronAPI.softwareManualSync({
                user_uuid: d.user_uuid || userUuid,
                software_interface_id: d.id,
                name: d.name,
                version: d.version,
                note: d.note,
                help_commands: commands,
            });
        } catch { /* ignore manual sync errors */ }
    };

    const addHelpCommand = (win) => {
        const raw = String(win.helpNewCommand || '').trim();
        const command = raw || t('softwareInterfaceEditor.emptyCommand');
        const commands = getHelpCommands(win.draft);
        if (!commands.includes(command)) {
            const next = [...commands, command];
            patchHelpCommands(win.key, next);
            syncHelpManual(win, next);
        }
        updateWindow(win.key, { helpAdding: false, helpNewCommand: '' });
    };

    const removeHelpCommand = (win, command) => {
        const commands = getHelpCommands(win.draft).filter((item) => item !== command);
        patchHelpCommands(win.key, commands);
        syncHelpManual(win, commands);
    };

    const detectVersion = async (win) => {
        const d = win.draft;
        if (!String(d.name || '').trim()) {
            updateWindow(win.key, { message: t('softwareInterfaceEditor.fillCommandName') });
            return;
        }
        const needHelp = getHelpCommands(d).length === 0;
        updateWindow(win.key, { versionProbing: true, versionProbeFailed: false, message: t('softwareInterfaceEditor.detectingVersion') });
        let message = '';
        let versionOk = false;
        try {
            const res = await window.electronAPI.softwareInterfaceProbeVersion({
                name: d.name,
                address: d.address || '',
                check_target: d.check_target || '',
                activation_type: d.activation_type,
                activation_config: d.activation_config || {},
                check_config: d.check_config || {},
                timeoutMs: d.check_timeout_ms || 8000,
            });
            if (res?.version) {
                patchDraft(win.key, { version: res.version, version_source: 'auto' });
                message = t('softwareInterfaceEditor.versionDetected', { version: res.version });
                versionOk = true;
            } else {
                message = res?.message || t('softwareInterfaceEditor.versionNotDetected');
            }
        } catch (e) {
            message = e.message || t('softwareInterfaceEditor.versionDetectFailed');
        }

        if (needHelp) {
            try {
                const helpRes = await window.electronAPI.softwareInterfaceDetectHelp({
                    name: d.name,
                    address: d.address || '',
                    check_target: d.check_target || '',
                    activation_type: d.activation_type,
                    activation_config: d.activation_config || {},
                    check_config: d.check_config || {},
                    timeoutMs: d.check_timeout_ms || 8000,
                });
                const commands = Array.isArray(helpRes?.commands) ? helpRes.commands : [];
                const contents = helpRes?.contents && typeof helpRes.contents === 'object' ? helpRes.contents : {};
                if (commands.length > 0) {
                    patchHelpCommands(win.key, commands, contents);
                    syncHelpManual(win, commands);
                    message += t('softwareInterfaceEditor.helpParams', { commands: commands.join(' / ') });
                } else {
                    message += t('softwareInterfaceEditor.noHelpParams');
                }
            } catch (e) {
                message += t('softwareInterfaceEditor.helpDetectFailed', { error: e.message });
            }
        }

        updateWindow(win.key, {
            message,
            versionProbing: false,
            versionProbeFailed: !versionOk,
        });
    };

    const scrollToHelpHeading = (index) => {
        const el = helpLineRefs.current[index];
        const container = helpBodyRef.current;
        if (!el || !container) return;
        const top = el.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - 8;
        container.scrollTo({ top, behavior: 'smooth' });
        setHelpTocActive(index);
        setHelpFlashLine(index);
        if (helpFlashTimer.current) clearTimeout(helpFlashTimer.current);
        helpFlashTimer.current = setTimeout(() => setHelpFlashLine(null), 900);
    };

    const startHelpDrag = (e) => {
        if (helpWin.maximized) return;
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const startY = e.clientY;
        const start = { x: helpWin.x, y: helpWin.y, w: helpWin.w, h: helpWin.h };
        const bounds = rootRef.current?.getBoundingClientRect();
        const maxX = Math.max(0, (bounds?.width || 900) - start.w);
        const maxY = Math.max(0, (bounds?.height || 620) - start.h);
        let frame = 0;
        let next = null;
        const apply = () => {
            frame = 0;
            if (!next) return;
            const { x, y } = next;
            next = null;
            setHelpWin((prev) => ({ ...prev, x, y }));
        };
        const onMove = (ev) => {
            next = {
                x: Math.min(maxX, Math.max(0, start.x + ev.clientX - startX)),
                y: Math.min(maxY, Math.max(0, start.y + ev.clientY - startY)),
            };
            if (!frame) frame = requestAnimationFrame(apply);
        };
        const onUp = () => {
            if (frame) cancelAnimationFrame(frame);
            if (next) apply();
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
    };

    const startHelpResize = (e) => {
        if (helpWin.maximized) return;
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const startY = e.clientY;
        const start = { w: helpWin.w, h: helpWin.h };
        const bounds = rootRef.current?.getBoundingClientRect();
        const maxW = Math.max(480, (bounds?.width || 900) - helpWin.x);
        const maxH = Math.max(240, (bounds?.height || 620) - helpWin.y);
        let frame = 0;
        let next = null;
        const apply = () => {
            frame = 0;
            if (!next) return;
            const { w, h } = next;
            next = null;
            setHelpWin((prev) => ({ ...prev, w, h }));
        };
        const onMove = (ev) => {
            next = {
                w: Math.min(maxW, Math.max(480, start.w + ev.clientX - startX)),
                h: Math.min(maxH, Math.max(240, start.h + ev.clientY - startY)),
            };
            if (!frame) frame = requestAnimationFrame(apply);
        };
        const onUp = () => {
            if (frame) cancelAnimationFrame(frame);
            if (next) apply();
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
    };

    const scrollHelpEdge = (edge) => {
        const container = helpBodyRef.current;
        if (!container) return;
        container.scrollTo({ top: edge === 'top' ? 0 : container.scrollHeight, behavior: 'smooth' });
        setHelpTocActive(edge);
        setHelpFlashLine(null);
    };

    const requestHelp = async (record, command, force = false) => {
        const userId = record.user_uuid || userUuid;
        if (!force && record.id) {
            try {
                const cached = await window.electronAPI.softwareManualGetHelp({
                    user_uuid: userId,
                    software_interface_id: record.id,
                    help_command: command,
                });
                if (cached?.success && cached.record?.help_content) {
                    setHelpModal((prev) => (prev ? {
                        ...prev,
                        command,
                        loading: false,
                        output: cached.record.help_content,
                        error: '',
                        updatedAt: cached.record.updated_at || '',
                    } : null));
                    return;
                }
            } catch { /* fall through to remote fetch */ }
        }
        try {
            const res = await window.electronAPI.softwareInterfaceProbeHelp({
                name: record.name,
                address: record.address || '',
                check_target: record.check_target || '',
                activation_type: record.activation_type,
                activation_config: record.activation_config || {},
                check_config: { ...(record.check_config || {}), help_command: command },
                timeoutMs: record.check_timeout_ms || 8000,
            });
            setHelpModal((prev) => (prev ? {
                ...prev,
                command,
                loading: false,
                output: res?.output || '',
                error: (res?.success || res?.output) ? '' : (res?.message || t('softwareInterfaceEditor.helpFetchFailed')),
            } : null));
            if (res?.output && record.id) {
                const saved = await window.electronAPI.softwareManualSaveHelpContent({
                    user_uuid: userId,
                    software_interface_id: record.id,
                    name: record.name,
                    version: record.version,
                    help_command: command,
                    help_content: res.output,
                    note: record.note || '',
                });
                if (saved?.record?.updated_at) {
                    setHelpModal((prev) => (prev ? { ...prev, updatedAt: saved.record.updated_at } : null));
                }
            }
        } catch (e) {
            setHelpModal((prev) => (prev ? { ...prev, command, loading: false, output: '', error: e.message || t('softwareInterfaceEditor.helpFetchFailed') } : null));
        }
    };

    const refreshAllHelp = async () => {
        const record = helpModal?.record;
        const commands = helpModal?.commands || [];
        if (!record || !commands.length) return;
        const refreshing = {};
        commands.forEach((command) => { refreshing[command] = true; });
        setHelpRefreshing(refreshing);
        const results = await Promise.all(commands.map(async (command) => {
            try {
                const res = await window.electronAPI.softwareInterfaceProbeHelp({
                    name: record.name,
                    address: record.address || '',
                    check_target: record.check_target || '',
                    activation_type: record.activation_type,
                    activation_config: record.activation_config || {},
                    check_config: { ...(record.check_config || {}), help_command: command },
                    timeoutMs: record.check_timeout_ms || 8000,
                });
                let updatedAt = new Date().toISOString();
                if (res?.output && record.id) {
                    const saved = await window.electronAPI.softwareManualSaveHelpContent({
                        user_uuid: record.user_uuid || userUuid,
                        software_interface_id: record.id,
                        name: record.name,
                        version: record.version,
                        help_command: command,
                        help_content: res.output,
                        note: record.note || '',
                    });
                    if (saved?.record?.updated_at) updatedAt = saved.record.updated_at;
                }
                return {
                    command,
                    output: res?.output || '',
                    error: (res?.success || res?.output) ? '' : (res?.message || t('softwareInterfaceEditor.helpFetchFailed')),
                    updatedAt,
                };
            } catch (e) {
                return { command, output: '', error: e.message || t('softwareInterfaceEditor.helpFetchFailed'), updatedAt: '' };
            }
        }));
        setHelpRefreshing({});
        setHelpModal((prev) => {
            if (!prev) return null;
            const active = results.find((item) => item.command === prev.command) || results[0];
            return {
                ...prev,
                command: active?.command || prev.command,
                loading: false,
                output: active?.output || '',
                error: active?.error || '',
                updatedAt: active?.updatedAt || prev.updatedAt,
            };
        });
    };

    const openHelp = async (record) => {
        const commands = getHelpCommands(record);
        const helpCommand = commands[0];
        if (!helpCommand) return;
        setHelpTocActive(null);
        setHelpFlashLine(null);
        setHelpMenu(null);
        helpLineRefs.current = {};
        const bounds = rootRef.current?.getBoundingClientRect();
        const width = Math.min(900, Math.max(480, (bounds?.width || 900) - 40));
        const height = Math.min(620, Math.max(320, (bounds?.height || 620) - 40));
        setHelpWin({
            x: Math.max(8, Math.round(((bounds?.width || width) - width) / 2)),
            y: Math.max(8, Math.round(((bounds?.height || height) - height) / 2)),
            w: width,
            h: height,
            maximized: false,
        });
        setHelpModal({
            name: record.name || t('softwareRunMisc.untitled'),
            version: record.version || '',
            command: helpCommand,
            commands,
            record,
            loading: true,
            output: '',
            error: '',
        });
        await requestHelp(record, helpCommand);
    };

    const switchHelpCommand = async (command) => {
        if (!helpModal?.record || command === helpModal.command) return;
        setHelpTocActive(null);
        setHelpFlashLine(null);
        setHelpModal((prev) => (prev ? {
            ...prev,
            command,
            loading: true,
            output: '',
            error: '',
        } : null));
        await requestHelp(helpModal.record, command);
    };

    const probeWizard = async (win) => {
        const d = win.draft;
        updateWindow(win.key, { message: t('softwareInterfaceEditor.detectingEllipsis'), wizardProbe: null, wizardProbing: true });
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
                message: found ? t('softwareInterfaceEditor.softwareDetected') : (res?.message || t('softwareInterfaceEditor.softwareNotDetected')),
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

    const detectingSection = engineDetect.loading
        ? 'engine'
        : (deepDetect.loading ? 'deep' : (helpOnlyDetect.loading ? 'help' : null));
    const otherDetectionRunning = !!detectingSection && detectingSection !== registerSection;

    const minimizedPills = ((windows.length > 0 && editorMinimized) || (registerOpen && registerMinimized)) ? (
        <div className="flex items-center gap-1">
            {windows.length > 0 && editorMinimized && (
                <button
                    type="button"
                    onClick={() => setEditorMinimized(false)}
                    className="h-6 px-3 rounded-full bg-[#4a90d9] text-white text-[11px] leading-none shadow hover:bg-[#3a7bc8] whitespace-nowrap"
                    title={t('softwareInterfaceEditor.editingCount', { count: windows.length })}
                >{t('softwareInterfaceEditor.editorsEditing', { count: windows.length })}</button>
            )}
            {registerOpen && registerMinimized && (
                <button
                    type="button"
                    onClick={() => setRegisterMinimized(false)}
                    className="h-6 px-3 rounded-full bg-[#5a5a60] text-white text-[11px] leading-none shadow hover:bg-[#4a4a50] whitespace-nowrap"
                    title={t('softwareInterfaceEditor.restoreAutoDetect')}
                >{t('softwareInterfaceEditor.autoDetectLabel')}{deepDetect.loading && deepDetect.progress ? ` · ${deepDetect.progress.done}/${deepDetect.progress.total}` : (helpOnlyDetect.loading && helpOnlyDetect.progress ? ` · ${helpOnlyDetect.progress.done}/${helpOnlyDetect.progress.total}` : ((deepDetect.loading || engineDetect.loading || helpOnlyDetect.loading) ? t('softwareInterfaceEditor.detectingSuffix') : ''))}</button>
            )}
        </div>
    ) : null;

    return (
        <div ref={rootRef} className="relative h-full w-full flex min-h-0 bg-[#fafafa] overflow-hidden">
            <style>{`
                .siw-input { height:26px; font-size:12px; border:1px solid #d8d8d8; border-radius:4px; padding:0 6px; background:#fff; color:#333; outline:none; min-width:0; }
                .siw-input:focus { border-color:#4a90d9; }
            `}</style>

            <div className="w-64 bg-[#f0f0f0] border-r border-[#d0d0d0] flex flex-col flex-shrink-0 min-h-0">
                <div className="p-2 pb-1 flex gap-1 flex-shrink-0">
                    <button
                        type="button"
                        onClick={() => openEditor('software', null)}
                        disabled={!connected}
                        className={`flex-1 h-[30px] inline-flex items-center justify-center rounded text-[12px] text-white transition-colors whitespace-nowrap shadow-sm ${connected ? 'bg-[#4a90d9] hover:bg-[#3a7bc8]' : 'bg-[#c8c8c8] cursor-not-allowed'}`}
                        title={connected ? t('softwareInterfaceUi.newInterfaceTitle') : t('softwareInterfaceUi.connectFirst')}
                    >{t('softwareInterfaceUi.addInterface')}</button>
                    <button
                        type="button"
                        onClick={openRegisterModal}
                        disabled={!connected}
                        className={`shrink-0 h-[30px] inline-flex items-center justify-center px-2 rounded text-[12px] border whitespace-nowrap transition-colors ${connected ? 'text-[#3f7fbf] border-[#a9c7e4] bg-white hover:bg-[#eef5ff]' : 'bg-[#c8c8c8] border-[#c8c8c8] text-[#f5f5f5] cursor-not-allowed'}`}
                        title={connected ? t('softwareInterfaceUi.autoDetectTitle') : t('softwareInterfaceUi.connectFirst')}
                    >{t('softwareInterfaceUi.autoDetectBtn')}</button>
                </div>

                <div className="px-2 pb-2 flex-shrink-0">
                    <div className="relative">
                        <input
                            value={keyword}
                            onChange={(e) => setKeyword(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') load(); }}
                            placeholder={t('softwareInterfaceUi.searchPlaceholder')}
                            className="w-full bg-white border border-[#d0d0d0] rounded px-2 pr-7 py-1 text-sm focus:outline-none focus:border-[#4a90d9]"
                        />
                        {keyword && (
                            <button
                                type="button"
                                onClick={() => setKeyword('')}
                                className="absolute right-1.5 top-1/2 -translate-y-1/2 w-4 h-4 flex items-center justify-center rounded-full text-[#999] hover:text-[#333] hover:bg-[#eee] text-[14px] leading-none"
                                title={t('softwareInterfaceUi.clearSearch')}
                            >×</button>
                        )}
                    </div>
                </div>

                <div ref={sidebarSplitRef} className="flex-1 min-h-0 flex flex-col">
                <div
                    style={{ flex: `${sidebarSplitPct} 1 0%` }}
                    className="border-t border-[#d0d0d0] min-h-0 flex flex-col"
                    onMouseEnter={() => setHoverHistory(true)}
                    onMouseLeave={() => setHoverHistory(false)}
                >
                    <div className="px-3 pt-2 pb-1 flex items-center justify-between flex-shrink-0 select-none">
                        <span className="text-[11px] font-semibold text-[#666666] tracking-wide uppercase">{t('softwareInterfaceUi.editHistory')}</span>
                        <div className="flex items-center gap-1.5">
                            <span className="text-[10px] text-[#aaaaaa]">{effectiveHistory.length}/10</span>
                            <InlineClearButton
                                visible={hoverHistory && effectiveHistory.length > 0}
                                label={t('softwareInterfaceUi.clearHistory')}
                                confirmLabel={t('softwareInterfaceUi.confirmClear')}
                                onClear={() => setHistory([])}
                            />
                        </div>
                    </div>
                    <div className="flex-1 overflow-y-auto thin-scrollbar px-1 pb-1">
                        {effectiveHistory.length === 0 && (
                            <div className="flex flex-col items-center justify-center h-full text-gray-400 select-none py-8">
                                <div className="text-[12px]">{!connected ? t('softwareInterfaceUi.connectFirst') : t('softwareInterfaceUi.noHistory')}</div>
                                {connected && <div className="text-[12px] mt-1 text-center px-4">{t('softwareInterfaceUi.historyHint')}</div>}
                            </div>
                        )}
                        {effectiveHistory.map((h) => (
                            <div
                                key={h.id}
                                role="button"
                                tabIndex={0}
                                onClick={() => openHistory(h)}
                                className="group px-3 py-2 flex items-center gap-2 hover:bg-black/5 cursor-pointer transition-colors"
                                title={`${t('softwareInterfaceEditor.unnamedSoftware')} · ${h.action}`}
                            >
                                <span className="px-1.5 py-0.5 rounded border bg-[#e6f0fa] border-[#b3cde3] text-[12px] text-[#333] max-w-[150px] truncate">
                                    {h.name || t('softwareInterfaceUi.untitled')}
                                </span>
                                <span className="flex-1" />
                                <span className="text-[12px] text-gray-400 flex-shrink-0">
                                    {formatRelativeTime(h.at)}
                                </span>
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setHistory((prev) => prev.filter((x) => x.id !== h.id));
                                    }}
                                    className="flex-shrink-0 w-4 h-4 flex items-center justify-center rounded text-[11px] opacity-0 group-hover:opacity-100 bg-red-500/10 text-red-400 hover:bg-red-500 hover:text-white"
                                    title={t('softwareInterfaceUi.deleteRecord')}
                                >✕</button>
                            </div>
                        ))}
                    </div>
                </div>

                <div
                    onMouseDown={startSidebarSplit}
                    className="group/divider relative h-1 flex-shrink-0 cursor-row-resize"
                    title={t('softwareInterfaceUi.dragHeight')}
                >
                    <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-px bg-[#d0d0d0] group-hover/divider:bg-[#4a90d9]/50 transition-colors" />
                </div>

                <div style={{ flex: `${100 - sidebarSplitPct} 1 0%` }} className="min-h-0 overflow-y-auto thin-scrollbar p-2 flex flex-col">
                    <div className="flex items-center gap-1.5 mb-1.5 min-w-0">
                        <span className="text-[12px] text-[#666] font-medium shrink-0">{t('softwareInterfaceUi.searchFlow')}</span>
                        {pendingFlow && (
                            <>
                                <span className="px-1.5 py-0.5 rounded border border-[#cfe0f2] bg-[#f5f9ff] text-[11px] text-[#3f7fbf] truncate min-w-0" title={pendingFlow.name}>{pendingFlow.name}</span>
                                <button type="button" onClick={() => setPendingFlow(null)} className="text-[11px] text-[#999] hover:text-[#b03030] shrink-0">×</button>
                            </>
                        )}
                        <button
                            type="button"
                            onClick={() => openFlowPicker('pending')}
                            className="ml-auto w-4 h-4 flex items-center justify-center rounded text-[#4a90d9] hover:bg-[#e8f0fe] hover:text-[#3a7bc8] text-[13px] leading-none font-bold transition-colors flex-shrink-0"
                            title={t('softwareInterfaceUi.chooseFlowTitle')}
                        >＋</button>
                    </div>

                    {!pendingFlow ? (
                        <div className="flex-1 min-h-[64px] flex flex-col items-center justify-center text-center px-3 text-gray-400 select-none">
                            <div className="text-[12px]">{t('softwareInterfaceUi.chooseFlowDesc')}</div>
                            <div className="text-[12px] mt-1">{t('softwareInterfaceUi.chooseFlowDesc2')}</div>
                        </div>
                    ) : (
                        <div className="flex-1 min-h-0 flex flex-col">
                            {pendingFlow.note && <div className="text-[10px] text-[#999] truncate mb-1.5">{pendingFlow.note}</div>}
                            <div ref={pendingCommandScrollRef} className="flex-1 min-h-0 overflow-y-auto thin-scrollbar">
                                {pendingCommands.length > 0 ? (
                                    <div style={{ height: commandVirtualizer.getTotalSize(), position: 'relative' }}>
                                        {commandVirtualizer.getVirtualItems().map((virtualItem) => {
                                            const command = pendingCommands[virtualItem.index];
                                            if (!command) return null;
                                            const count = software.filter((record) => record.name === command).length;
                                            return (
                                                <div
                                                    key={command}
                                                    style={{
                                                        position: 'absolute',
                                                        top: 0,
                                                        left: 0,
                                                        width: '100%',
                                                        height: virtualItem.size,
                                                        transform: `translateY(${virtualItem.start}px)`,
                                                        paddingBottom: 4,
                                                    }}
                                                >
                                                    <button
                                                        type="button"
                                                        onDoubleClick={() => openPendingCommand(command)}
                                                        onContextMenu={(e) => {
                                                            e.preventDefault();
                                                            e.stopPropagation();
                                                            setPendingCommandMenu({ x: e.clientX, y: e.clientY, command });
                                                        }}
                                                        className="w-full h-[30px] flex items-center gap-1.5 px-1.5 rounded bg-white border border-[#e5e5e5] hover:border-[#4a90d9] hover:bg-[#eef5ff] text-left"
                                                    >
                                                        <span className="flex-1 min-w-0 text-[11px] font-mono text-[#333] truncate" title={command}>{command}</span>
                                                        {count > 0 ? (
                                                            <span className="shrink-0 text-[10px] text-[#2f7d4a]">{t('softwareInterfaceUi.configuredCount', { count })}</span>
                                                        ) : (
                                                            <span className="shrink-0 text-[10px] text-[#aaa]">{t('softwareInterfaceUi.notConfigured')}</span>
                                                        )}
                                                    </button>
                                                </div>
                                            );
                                        })}
                                    </div>
                                ) : (
                                    <span className="text-[11px] text-[#999]">{t('softwareInterfaceUi.noMainCommands')}</span>
                                )}
                            </div>
                        </div>
                    )}
                </div>
                </div>
            </div>

            <div className="flex-1 min-w-0 flex flex-col min-h-0">
                <div className="h-9 px-3 flex items-center gap-2 border-b border-[#e0e0e0] bg-[#f8f8f8] flex-shrink-0">
                    <div className="flex items-center gap-0.5 bg-[#e8e8e8] p-0.5 rounded select-none min-w-0 overflow-x-auto">
                        {[
                            [t('softwareInterfaceUi.filterAll'), t('softwareInterfaceUi.filterAll')],
                            [t('softwareInterfaceUi.filterInternal'), t('softwareInterfaceUi.filterInternal')],
                            [t('softwareInterfaceUi.filterExternal'), t('softwareInterfaceUi.filterExternal')],
                            [t('softwareInterfaceUi.filterManual'), t('softwareInterfaceUi.filterManual')],
                            [t('softwareInterfaceUi.filterAuto'), t('softwareInterfaceUi.filterAuto')],
                        ].map(([v, l]) => (
                            <button
                                key={v}
                                type="button"
                                onClick={() => setTab(v)}
                                className={`px-2.5 py-1 text-[11px] rounded transition-colors whitespace-nowrap ${tab === v ? 'bg-white text-[#4a90d9] shadow-sm font-medium' : 'text-[#666] hover:text-[#333] hover:bg-white/50'}`}
                            >{l}</button>
                        ))}
                    </div>
                    <span className="text-[11px] text-gray-500 flex-shrink-0">{t('softwareInterfaceUi.items', { count: totalCount })}</span>
                    <div className="ml-auto flex items-center bg-[#e8e8e8] p-0.5 rounded select-none flex-shrink-0">
                        <button
                            type="button"
                            onClick={() => setViewMode('card')}
                            className={`px-2.5 py-1 text-[11px] rounded transition-colors whitespace-nowrap ${viewMode === 'card' ? 'bg-white text-[#4a90d9] shadow-sm font-medium' : 'text-[#666] hover:text-[#333]'}`}
                        >{t('softwareInterfaceUi.cards')}</button>
                        <button
                            type="button"
                            onClick={() => setViewMode('list')}
                            className={`px-2.5 py-1 text-[11px] rounded transition-colors whitespace-nowrap ${viewMode === 'list' ? 'bg-white text-[#4a90d9] shadow-sm font-medium' : 'text-[#666] hover:text-[#333]'}`}
                        >{t('softwareInterfaceUi.list')}</button>
                    </div>
                </div>

                <div ref={softwareViewRef} onContextMenu={openBlankContextMenu} className={viewMode === 'list' ? 'flex-1 min-h-0 flex flex-col' : 'flex-1 overflow-y-auto thin-scrollbar p-3'}>
                    {loading && <div className="text-[12px] text-[#999]">{t('softwareInterfaceUi.loading')}</div>}
                    {softwareUnavailable ? (
                        <div className="h-full min-h-[180px] flex items-center justify-center">
                            <div className="text-[13px] text-[#888]">{t('softwareInterfaceUi.connectLong')}</div>
                        </div>
                    ) : (
                        <div className={viewMode === 'list' ? 'flex-1 min-h-0 flex flex-col' : 'flex flex-col gap-3'}>
                            {showSoftware && (
                                <section className={viewMode === 'list' ? 'flex-1 min-h-0 flex flex-col' : ''}>
                                    {viewMode === 'card' ? (
                                        <div className="flex flex-wrap gap-2">
                                            {sortedSoftware.map((record) => (
                                                <SoftwareCard
                                                    key={record.id}
                                                    record={record}
                                                    selected={selectedSoftware.includes(record.id)}
                                                    lastSelected={lastSelectedSoftware === record.id}
                                                    onSelect={selectSoftware}
                                                    onOpen={openEditor}
                                                    onContextMenu={openContextMenu}
                                                    onHelp={openHelp}
                                                />
                                            ))}
                                            {filteredSoftware.length === 0 && <div className="text-[12px] text-[#999]">{t('softwareInterfaceUi.noInterfaces')}</div>}
                                        </div>
                                    ) : (
                                        <SoftwareList
                                            records={sortedSoftware}
                                            columns={SOFTWARE_LIST_COLUMNS}
                                            widths={listColWidths}
                                            sort={listSort}
                                            tableWidth={softwareTableWidth}
                                            selectedIds={selectedSoftware}
                                            lastSelectedId={lastSelectedSoftware}
                                            onSort={handleListSort}
                                            onResizeStart={handleListColResizeStart}
                                            onSelect={selectSoftware}
                                            onOpen={openEditor}
                                            onContextMenu={openContextMenu}
                                            onHelp={openHelp}
                                        />
                                    )}
                                </section>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {activeEditorWindow && !editorMinimized && (
                <EditorWindow
                    editor={activeEditorWindow}
                    windows={windows}
                    maximized={editorMaximized}
                    shell={editorShell}
                    needsScroll={editorNeedsScroll}
                    bodyRef={editorBodyContentRef}
                    onStartDrag={startEditorShellDrag}
                    shellRef={editorShellRef}
                    onTabClick={setActiveKey}
                    onTabClose={closeWindow}
                    onMinimize={() => setEditorMinimized(true)}
                    onToggleMaximize={toggleEditorMaximized}
                    onCloseAll={closeAllWindows}
                    onStartResize={startEditorShellResize}
                >
                    {activeEditorWindow.editorKind === 'software' && activeEditorWindow.wizardStep
                        ? renderSoftwareWizard(activeEditorWindow)
                        : (activeEditorWindow.editorKind === 'software' ? renderSoftwareForm(activeEditorWindow) : renderDetectForm(activeEditorWindow))}
                </EditorWindow>
            )}

            {minimizedPills && (
                titleBarSlot
                    ? createPortal(minimizedPills, titleBarSlot)
                    : <div className="absolute top-1.5 left-1/2 -translate-x-1/2 z-[3000]">{minimizedPills}</div>
            )}

            {softwareSelectionBox && createPortal(
                <div
                    className="fixed z-[2000002] pointer-events-none border border-[#4a90d9] bg-[#4a90d9]/10"
                    style={{
                        left: softwareSelectionBox.left,
                        top: softwareSelectionBox.top,
                        width: softwareSelectionBox.width,
                        height: softwareSelectionBox.height,
                    }}
                />,
                document.body
            )}

            {blankContextMenu && (
                <div
                    className="fixed z-[999999] w-[120px] bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-2xl py-0 select-none"
                    style={{
                        left: Math.min(blankContextMenu.x, window.innerWidth - 130),
                        top: Math.min(blankContextMenu.y, window.innerHeight - 40),
                    }}
                    onMouseDown={(event) => event.stopPropagation()}
                >
                    <button
                        type="button"
                        onClick={() => { setBlankContextMenu(null); setLastSelectedSoftware(null); load(); }}
                        className="w-full text-left px-3 py-1 text-[13px] leading-5 hover:bg-[#4a90d9] hover:text-white"
                    >{t('softwareInterfaceUi.refresh')}</button>
                </div>
            )}

            <SoftwareContextMenu
                menu={ctxMenu}
                onClose={() => setCtxMenu(null)}
                onEdit={(record) => openEditor('software', record)}
                onDelete={(record, ids) => {
                    if (ids.length <= 1) {
                        deleteRecord(record);
                        return;
                    }
                    setPendingDelete({ records: software.filter((item) => ids.includes(item.id)) });
                }}
            />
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
                            {t('softwareInterfaceUi.deleteInterface')}
                        </div>
                        <div className="px-4 py-4 text-[13px] text-[#555] leading-6">
                            {t('softwareInterfaceFormExtra.deleteConfirmStart')}{(pendingDelete.records?.length > 1 ? t('softwareInterfaceUi.deleteSelected', { count: pendingDelete.records.length }) : (pendingDelete.record?.name || pendingDelete.records?.[0]?.name || t('softwareInterfaceUi.untitled')))}{t('softwareInterfaceFormExtra.deleteConfirmEnd')}
                            {pendingDelete.error && <div className="mt-2 text-[#b03030]">{pendingDelete.error}</div>}
                        </div>
                        <div className="px-4 py-2.5 border-t border-[#e0e0e0] bg-[#fafafa] flex justify-end gap-2">
                            <button onClick={() => setPendingDelete(null)} className="px-4 py-1.5 text-[13px] border border-[#c8c8c8] rounded bg-white">{t('softwareInterfaceUi.cancel')}</button>
                            <button onClick={confirmDelete} className="px-4 py-1.5 text-[13px] rounded bg-[#d9534f] text-white">{t('softwareInterfaceUi.deleteAction')}</button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
            <FlowPicker
                open={flowPickerOpen}
                root={rootRef.current}
                win={flowPickerWin}
                setWin={setFlowPickerWin}
                onClose={() => setFlowPickerOpen(false)}
                onDragStart={startFlowPickerDrag}
                onResizeStart={startFlowPickerResize}
                searchInput={flowSearchInput}
                setSearchInput={setFlowSearchInput}
                onSearch={() => setFlowSearch(flowSearchInput.trim())}
                loading={flowLoading}
                rows={visibleFlows}
                highestCount={highestFlows.length}
                selectedFlow={pendingFlow}
                onSelectFlow={selectFlow}
                onContextMenu={(event, record) => setFlowCtxMenu({ x: event.clientX, y: event.clientY, record })}
                draggingRef={flowDraggingRef}
                setTooltip={setFlowTooltip}
                tooltip={flowTooltip}
                contextMenu={flowCtxMenu}
                onOpenInWorkspace={openFlowInWorkspace}
            />
            <AutoDetectModal
                root={rootRef.current}
                registerOpen={registerOpen}
                registerMinimized={registerMinimized}
                registerCloseConfirm={registerCloseConfirm}
                setRegisterCloseConfirm={setRegisterCloseConfirm}
                registerSection={registerSection}
                setRegisterSection={setRegisterSection}
                engineDetect={engineDetect}
                runDefaultEngineDetect={runDefaultEngineDetect}
                deepDetect={deepDetect}
                setDeepDetect={setDeepDetect}
                deepFlow={deepFlow}
                setDeepFlow={setDeepFlow}
                deepCommands={deepCommands}
                setDeepCommands={setDeepCommands}
                deepCheckHelp={deepCheckHelp}
                setDeepCheckHelp={setDeepCheckHelp}
                deepSkipExisting={deepSkipExisting}
                setDeepSkipExisting={setDeepSkipExisting}
                deepEnvironments={deepEnvironments}
                deepChecked={deepChecked}
                setDeepChecked={setDeepChecked}
                setDeepSubSelected={setDeepSubSelected}
                deepSubCount={deepSubCount}
                deepEnvStatus={deepEnvStatus}
                openDeepEnvPopup={openDeepEnvPopup}
                setDeepEnvPopup={setDeepEnvPopup}
                helpOnlyDetect={helpOnlyDetect}
                helpMissingSoftware={helpMissingSoftware}
                helpOnlySelected={helpOnlySelected}
                setHelpOnlySelected={setHelpOnlySelected}
                runHelpOnlyDetect={runHelpOnlyDetect}
                runDeepDetect={runDeepDetect}
                requestCloseRegister={requestCloseRegister}
                confirmCloseRegister={confirmCloseRegister}
                otherDetectionRunning={otherDetectionRunning}
                setRegisterMinimized={setRegisterMinimized}
                openFlowPicker={openFlowPicker}
                activationDetail={activationDetail}
            />
            {deepEnvPopup && registerOpen && !registerMinimized && createPortal(
                <div
                    data-deep-env-popup
                    className="fixed z-[2147483605] w-[300px] max-h-[360px] bg-white border border-[#d0d0d0] rounded-lg shadow-2xl flex flex-col overflow-hidden"
                    style={{ left: deepEnvPopup.x, top: deepEnvPopup.y }}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    <div className="px-3 py-2 border-b border-[#eee] flex items-center gap-2">
                        <span className="text-[12px] font-medium text-[#333] truncate">{deepEnvPopup.label}</span>
                        <span className="ml-auto text-[10px] text-[#999]">
                            {(deepSubItems[deepEnvPopup.key] || []).filter((item) => isDeepSubSelected(deepEnvPopup.key, item.id)).length}
                            /{(deepSubItems[deepEnvPopup.key] || []).length}
                        </span>
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar p-2 flex flex-col gap-1">
                        {(deepSubItems[deepEnvPopup.key] || []).length === 0 ? (
                            <div className="py-6 text-center text-[11px] text-[#999]">{t('softwareInterfaceUi.noAddresses')}</div>
                        ) : (deepSubItems[deepEnvPopup.key] || []).map((item) => (
                            <label key={item.id} className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-[#f5f9ff] text-[11px] text-[#444] cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={isDeepSubSelected(deepEnvPopup.key, item.id)}
                                    onChange={() => toggleDeepSub(deepEnvPopup.key, item.id)}
                                />
                                <span className="min-w-0 truncate font-mono" title={item.label}>{item.label}</span>
                            </label>
                        ))}
                    </div>
                    <div className="px-2 py-1.5 border-t border-[#eee] flex items-center gap-3">
                        <button type="button" onClick={() => setAllDeepSub(deepEnvPopup.key, true)} className="text-[11px] text-[#4a90d9] hover:underline">{t('softwareInterfaceUi.selectAll')}</button>
                        <button type="button" onClick={() => setAllDeepSub(deepEnvPopup.key, false)} className="text-[11px] text-[#999] hover:text-[#333]">{t('softwareInterfaceUi.clear')}</button>
                        <button type="button" onClick={() => setDeepEnvPopup(null)} className="ml-auto text-[11px] text-[#666]">{t('softwareInterfaceUi.close')}</button>
                    </div>
                </div>,
                rootRef.current
            )}
            {pendingCommandMenu && createPortal(
                <div
                    data-pending-command-menu
                    className="fixed z-[2147483603] w-[180px] bg-white border border-[#d0d0d0] rounded shadow-xl py-0 overflow-hidden"
                    style={{
                        left: Math.min(pendingCommandMenu.x, window.innerWidth - 190),
                        top: Math.min(pendingCommandMenu.y, window.innerHeight - 76),
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    <button
                        type="button"
                        onClick={() => openPendingCommand(pendingCommandMenu.command, false)}
                        className="w-full text-left px-3 py-1.5 text-[12px] text-[#333] hover:bg-[#eef5ff]"
                    >{t('softwareInterfaceUi.createNewInterface')}</button>
                    <button
                        type="button"
                        onClick={jumpToPendingFlow}
                        className="w-full text-left px-3 py-1.5 text-[12px] text-[#333] hover:bg-[#eef5ff]"
                    >{t('softwareInterfaceUi.jumpToFlow')}</button>
                </div>,
                document.body
            )}
            <HelpWindow
                root={rootRef.current}
                helpModal={helpModal}
                helpWin={helpWin}
                setHelpWin={setHelpWin}
                setHelpModal={setHelpModal}
                startHelpDrag={startHelpDrag}
                startHelpResize={startHelpResize}
                switchHelpCommand={switchHelpCommand}
                helpRefreshing={helpRefreshing}
                refreshAllHelp={refreshAllHelp}
                helpHeadings={helpHeadings}
                helpTocActive={helpTocActive}
                scrollHelpEdge={scrollHelpEdge}
                scrollToHelpHeading={scrollToHelpHeading}
                helpBodyRef={helpBodyRef}
                helpLines={helpLines}
                helpFlashLine={helpFlashLine}
                helpLineRefs={helpLineRefs}
                setHelpMenu={setHelpMenu}
                stripAnsi={stripAnsi}
            />
            {helpMenu && createPortal(
                <div
                    data-help-context-menu
                    className="fixed z-[2147483601] min-w-[150px] bg-white border border-[#d0d0d0] rounded shadow-lg py-0 text-[12px]"
                    style={{ left: helpMenu.x, top: helpMenu.y }}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    {helpMenu.selected && (
                        <button
                            type="button"
                            onClick={async () => { await window.electronAPI.clipboardWriteText(helpMenu.selected); setHelpMenu(null); }}
                            className="block w-full text-left px-3 py-1.5 text-[#333] hover:bg-[#eef5ff]"
                        >{t('softwareInterfaceUi.copySelected')}</button>
                    )}
                    <button
                        type="button"
                        onClick={async () => { await window.electronAPI.clipboardWriteText(helpMenu.all); setHelpMenu(null); }}
                        className="block w-full text-left px-3 py-1.5 text-[#333] hover:bg-[#eef5ff]"
                    >{t('softwareInterfaceUi.copyAllHelp')}</button>
                </div>,
                document.body
            )}
        </div>
    );

    function renderSoftwareWizard(win) {
        const d = win.draft;
        const step = Number(win.wizardStep) || 1;
        const ac = d.activation_config || {};
        const stepDefs = (d.activation_type === 'r' || d.activation_type === 'python')
            ? [[1, t('softwareInterfaceUi.tabEnv')], [5, t('softwareInterfaceUi.tabNote')]]
            : [[1, t('softwareInterfaceUi.tabEnv')], [2, t('softwareInterfaceUi.tabCommand')], [5, t('softwareInterfaceUi.tabNote')]];
        const inContainer = d.activation_type === 'docker' || d.activation_type === 'apptainer';
        const rRoots = (rData?.items || []).filter((it) => it.item_type === 'root' && it.source_root);
        const rRoot = d.activation_type === 'r'
            ? (rRoots.find((it) => it.source_root === ac.rscript || it.info?.env_name === ac.rscript) || rRoots[0] || null)
            : null;
        const pythonRoots = (pythonData?.items || []).filter((it) => it.item_type === 'root' && it.source_root);
        const pythonRoot = d.activation_type === 'python'
            ? (pythonRoots.find((it) => it.source_root === ac.python || it.info?.env_name === ac.python) || pythonRoots[0] || null)
            : null;
        const go = (next) => updateWindow(win.key, {
            wizardStep: next,
            wizardMaxStep: Math.max(Number(win.wizardMaxStep) || 1, next),
            message: '',
        });
        const condaRootForStep = ac.conda_root || visibleCondaPaths[0] || '';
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
        const pythonState = ac.python ? pythonPathStatus[ac.python] : null;
        const pythonMissing = d.activation_type === 'python' && !win.editing && !ac.python;
        const pythonInvalid = d.activation_type === 'python' && !win.editing && !!ac.python && !!pythonState && !pythonState.checking && !pythonState.found;
        const rState = ac.rscript ? rPathStatus[ac.rscript] : null;
        const rMissing = d.activation_type === 'r' && !win.editing && !ac.rscript;
        const rInvalid = d.activation_type === 'r' && !win.editing && !!ac.rscript && !!rState && !rState.checking && !rState.found;
        const moduleInvalid = d.activation_type === 'module' && !win.editing && !moduleEngineStatus.checking && !moduleEngineStatus.found;
        const effectiveMaxStep = (condaEnvMissing || condaInvalid || dockerInvalid || dockerImageMissing || apptainerInvalid || apptainerImageMissing || pythonMissing || pythonInvalid || rMissing || rInvalid || moduleInvalid)
            ? 1
            : (Number(win.wizardMaxStep) || 1);
        const step1BlockedTitle = condaEnvMissing ? t('softwareInterfaceUi.needConda')
            : condaInvalid ? t('softwareInterfaceUi.condaInvalid')
                : dockerInvalid ? t('softwareInterfaceUi.needDocker')
                    : dockerImageMissing ? t('softwareInterfaceUi.needDockerImage')
                        : apptainerInvalid ? t('softwareInterfaceUi.apptainerUnavailable')
                            : apptainerImageMissing ? t('softwareInterfaceUi.needSif')
                                : pythonMissing ? t('softwareInterfaceUi.needPython')
                                    : pythonInvalid ? t('softwareInterfaceUi.pythonInvalid')
                                        : rMissing ? t('softwareInterfaceUi.needR')
                                            : rInvalid ? t('softwareInterfaceUi.rInvalid')
                                                : moduleInvalid ? t('softwareInterfaceUi.noModuleEngine') : '';
        const finishStep2 = () => {
            const address = String(d.address || '').trim();
            if (!String(d.name || '').trim()) {
                updateWindow(win.key, { message: t('softwareInterfaceUi.enterCommandName') });
                return;
            }
            if (!win.editing && !win.wizardProbe?.found) {
                updateWindow(win.key, { message: t('softwareInterfaceFormExtra.detectFirst') });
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
                                title={reachable && !current ? t('softwareInterfaceForm.jumpToStep', { label }) : ''}
                                className={`relative h-[34px] flex items-center pl-4 pr-4 text-[13px] font-medium -ml-1 first:ml-0 ${reachable && !current ? 'cursor-pointer' : ''}`}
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
                        <div className="text-[12px] text-[#666]">{t('softwareInterfaceForm.softwareSource')}</div>
                        <ActivationFields
                            win={win}
                            ac={ac}
                            patchDraft={patchDraft}
                            patchAc={patchAc}
                            updateWindow={updateWindow}
                            probeDirectEnv={probeDirectEnv}
                            condaData={condaData}
                            condaPathStatus={condaPathStatus}
                            condaConfig={condaConfig}
                            visibleCondaPaths={visibleCondaPaths}
                            scanConda={scanConda}
                            recheckCondaPath={recheckCondaPath}
                            addCondaPath={addCondaPath}
                            removeCondaPath={removeCondaPath}
                            visiblePythonDefaults={visiblePythonDefaults}
                            pythonExtra={pythonExtra}
                            pythonPathStatus={pythonPathStatus}
                            addPath={addPath}
                            loadPathConfig={loadPathConfig}
                            recheckPythonEngines={recheckPythonEngines}
                            visibleRDefaults={visibleRDefaults}
                            rExtra={rExtra}
                            rPathStatus={rPathStatus}
                            recheckREngines={recheckREngines}
                            moduleEngineStatus={moduleEngineStatus}
                            moduleUsePaths={moduleUsePaths}
                            addModuleUseTag={addModuleUseTag}
                            removeModuleUseTag={removeModuleUseTag}
                            moduleLoading={moduleLoading}
                            modulePackages={modulePackages}
                            modulePackageError={modulePackageError}
                            visibleApptainerPaths={visibleApptainerPaths}
                            apptainerPathStatus={apptainerPathStatus}
                            apptainerConfig={apptainerConfig}
                            addApptainerPath={addApptainerPath}
                            removePath={removePath}
                            recheckAllApptainer={recheckAllApptainer}
                            sifData={sifData}
                            addSifDir={addSifDir}
                            dockerPaths={dockerPaths}
                            dockerPathStatus={dockerPathStatus}
                            dockerConfig={dockerConfig}
                            dockerNewPath={dockerNewPath}
                            setDockerNewPath={setDockerNewPath}
                            addDockerPath={addDockerPath}
                            removeDockerPath={removeDockerPath}
                            recheckDockerPath={recheckDockerPath}
                            dockerLoading={dockerLoading}
                            dockerImages={dockerImages}
                        />
                    </div>
                )}

                {step === 2 && (
                    <div className="flex flex-col gap-2">
                        <div className="grid grid-cols-[80px_minmax(0,1fr)] gap-x-2 gap-y-2 items-center">
                            <label className="text-[12px] text-[#666]">{t('softwareInterfaceForm.commandName')}</label>
                            <input
                                autoFocus
                                value={d.name}
                                onChange={(e) => patchDraft(win.key, { name: e.target.value })}
                                className="siw-input font-mono"
                                placeholder={t('softwareInterfaceForm.commandNamePlaceholder')}
                            />
                            {d.activation_type === 'conda' && (
                                <>
                                    <label className="text-[12px] text-[#666]">{t('softwareInterfaceForm.commandSource')}</label>
                                    <select
                                        value={ac.command_source || 'auto'}
                                        onChange={(e) => patchAc(win.key, 'command_source', e.target.value)}
                                        className="siw-input"
                                    >
                                        <option value="auto">{t('softwareInterfaceForm.sourceAuto')}</option>
                                        <option value="conda">{t('softwareInterfaceForm.sourceConda')}</option>
                                    </select>
                                </>
                            )}
                            <label className="text-[12px] text-[#666]">{t('softwareInterfaceForm.execDir')}</label>
                            <input
                                value={d.address}
                                onChange={(e) => patchDraft(win.key, { address: e.target.value })}
                                className="siw-input font-mono"
                                placeholder={t('softwareInterfaceForm.execDirPlaceholder')}
                            />
                        </div>
                        <div className="text-[11px] text-[#999]">
                            {t('softwareInterfaceForm.execDirHint')}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                disabled={win.wizardProbing}
                                onClick={() => probeWizard(win)}
                                className="px-2 py-1 text-[12px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white hover:bg-[#eef5ff] disabled:opacity-60"
                            >{win.wizardProbing ? t('softwareInterfaceForm.detecting') : (win.wizardProbe ? t('softwareInterfaceForm.redetect') : t('softwareInterfaceForm.detectCommandExists'))}</button>
                            {win.wizardProbe && (
                                <span className={`text-[11px] ${win.wizardProbe.found ? 'text-[#2f7d4a]' : 'text-[#b03030]'}`}>
                                    {win.wizardProbe.found
                                        ? t('softwareInterfaceForm.detectPassedTarget', { target: win.wizardProbe.target || d.address || d.name })
                                        : (win.wizardProbe.message || t('softwareInterfaceForm.addressNotExist'))}
                                    {win.wizardProbe.checkedAt ? ` · ${win.wizardProbe.checkedAt}` : ''}
                                </span>
                            )}
                        </div>
                    </div>
                )}

                {step === 5 && (
                    <div className="flex flex-col gap-2">
                        <div className="text-[12px] text-[#666]">{t('softwareInterfaceForm.confirmAndSave')}</div>
                        <div className="border border-[#e0e0e0] rounded bg-[#fafafa] px-2 py-1.5 text-[12px] text-[#444] flex flex-col gap-2 select-text">
                            <div className="flex flex-col gap-1">
                                <div className="text-[12px] font-semibold text-[#555]">{t('softwareInterfaceForm.envSection')}</div>
                                <div className="flex gap-2">
                                    <span className="w-[72px] text-[#888] shrink-0">{t('softwareInterfaceForm.runtimeEnv')}</span>
                                    <span className="flex-1 break-all">{ACTIVATION_OPTIONS.find(([v]) => v === d.activation_type)?.[1] || d.activation_type}</span>
                                </div>
                                {d.activation_type === 'docker' && (
                                    <>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">{t('softwareInterfaceForm.dockerAddress')}</span>
                                            <span className="flex-1 font-mono break-all">{ac.docker_root || ac.docker || dockerPaths[0] || t('softwareInterfaceForm.notSelected')}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">{t('softwareInterfaceForm.image')}</span>
                                            <span className="flex-1 font-mono break-all">{ac.image || t('softwareInterfaceForm.notSelected')}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">{t('softwareInterfaceForm.containerMount')}</span>
                                            <span className="flex-1 font-mono break-all">
                                                {(Array.isArray(ac.container_mounts) && ac.container_mounts.length ? ac.container_mounts : ['/data']).join(', ')}
                                            </span>
                                        </div>
                                    </>
                                )}
                                {d.activation_type === 'conda' && (
                                    <>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">{t('softwareInterfaceForm.condaAddress')}</span>
                                            <span className="flex-1 font-mono break-all">{ac.conda_root || t('softwareInterfaceForm.condaAuto')}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">{t('softwareInterfaceForm.envName')}</span>
                                            <span className="flex-1 font-mono break-all">{ac.env || t('softwareInterfaceForm.notSelected')}</span>
                                        </div>
                                    </>
                                )}
                                {d.activation_type === 'module' && (
                                    <>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">Module</span>
                                            <span className="flex-1 font-mono break-all">{ac.module || t('softwareInterfaceForm.notFilled')}</span>
                                        </div>
                                        {moduleUsePaths.length > 0 && (
                                            <div className="flex gap-2">
                                                <span className="w-[72px] text-[#888] shrink-0">module use</span>
                                                <span className="flex-1 font-mono break-all">{moduleUsePaths.join('\n')}</span>
                                            </div>
                                        )}
                                    </>
                                )}
                                {(d.activation_type === 'apptainer') && (
                                    <>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">{t('softwareInterfaceForm.startupEngine')}</span>
                                            <span className="flex-1 font-mono break-all">{ac.apptainer_bin || visibleApptainerPaths[0] || 'apptainer'}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">{t('softwareInterfaceForm.image')}</span>
                                            <span className="flex-1 font-mono break-all">{ac.image || t('softwareInterfaceForm.notSelected')}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">{t('softwareInterfaceForm.containerMount')}</span>
                                            <span className="flex-1 font-mono break-all">
                                                {(Array.isArray(ac.container_mounts) && ac.container_mounts.length ? ac.container_mounts : ['/data']).join(', ')}
                                            </span>
                                        </div>
                                    </>
                                )}
                                {d.activation_type === 'python' && (
                                    <>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">{t('softwareInterfaceForm.interpreter')}</span>
                                            <span className="flex-1 font-mono break-all">{ac.python || pythonRoot?.source_root || 'python3'}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">{t('softwareInterfaceForm.pythonVersion')}</span>
                                            <span className="flex-1 font-mono break-all">{pythonRoot?.info?.python_version || t('softwareInterfaceForm.unknown')}</span>
                                        </div>
                                    </>
                                )}
                                {d.activation_type === 'r' && (
                                    <>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">Rscript</span>
                                            <span className="flex-1 font-mono break-all">{ac.rscript || rRoot?.source_root || 'Rscript'}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">{t('softwareInterfaceForm.rVersion')}</span>
                                            <span className="flex-1 font-mono break-all">{rRoot?.info?.r_version || t('softwareInterfaceForm.unknown')}</span>
                                        </div>
                                    </>
                                )}
                                {d.activation_type === 'direct' && (
                                    <div className="flex gap-2">
                                        <span className="w-[72px] text-[#888] shrink-0">{t('softwareInterfaceForm.enterEnv')}</span>
                                        <span className="flex-1 font-mono break-all">{ac.env_command || t('softwareInterfaceForm.notFilled')}</span>
                                    </div>
                                )}
                            </div>

                            <div className="border-t border-[#e5e5e5] pt-1 flex flex-col gap-1">
                                <div className="text-[12px] font-semibold text-[#555]">{t('softwareInterfaceForm.commandSection')}</div>
                                <div className="flex gap-2">
                                    <span className="w-[72px] text-[#888] shrink-0">{t('softwareInterfaceForm.commandName')}</span>
                                    <span className="flex-1 font-mono break-all">{d.name || t('softwareInterfaceForm.notFilled')}</span>
                                </div>
                                {d.activation_type === 'conda' && (
                                    <div className="flex gap-2">
                                        <span className="w-[72px] text-[#888] shrink-0">{t('softwareInterfaceForm.commandSourceShort')}</span>
                                        <span className="flex-1 break-all">
                                            {ac.command_source === 'conda' ? t('softwareInterfaceForm.sourceConda') : t('softwareInterfaceForm.sourceAuto')}
                                        </span>
                                    </div>
                                )}
                                {!inContainer && d.address && (
                                    <div className="flex gap-2">
                                        <span className="w-[72px] text-[#888] shrink-0">{t('softwareInterfaceForm.execDirShort')}</span>
                                        <span className="flex-1 font-mono break-all">{d.address}</span>
                                    </div>
                                )}
                                {d.activation_type !== 'r' && d.activation_type !== 'python' && (
                                    <>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">{inContainer ? t('softwareInterfaceForm.containerPath') : t('softwareInterfaceForm.actualPath')}</span>
                                            <span className="flex-1 font-mono break-all">{win.wizardProbe?.target || (d.address ? `${d.address.replace(/[\\/]+$/, '')}/${d.name}` : d.name) || t('softwareInterfaceEditor.notDetectedShort')}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">{t('softwareInterfaceForm.detectLabel')}</span>
                                            <span className={`flex-1 ${win.wizardProbe?.found ? 'text-[#2f7d4a]' : 'text-[#888]'}`}>
                                                {win.wizardProbe
                                                    ? (win.wizardProbe.found ? t('softwareInterfaceForm.passed') : t('softwareInterfaceForm.notPassed'))
                                                    : t('softwareInterfaceForm.notRedetected')}
                                                {win.wizardProbe?.checkedAt ? ` · ${win.wizardProbe.checkedAt}` : ''}
                                            </span>
                                        </div>
                                    </>
                                )}
                            </div>
                        </div>
                        <div className="grid grid-cols-[100px_1fr] gap-x-3 gap-y-2 items-center border-t border-[#e5e5e5] pt-2">
                            <label className="text-[12px] text-[#666]">{t('softwareInterfaceForm.version')}</label>
                            <div className="flex items-center gap-2 min-w-0">
                                <input
                                    value={d.version || ''}
                                    onChange={(e) => patchDraft(win.key, { version: e.target.value, version_source: 'manual' })}
                                    className="siw-input flex-1"
                                    placeholder={t('softwareInterfaceForm.versionPlaceholder')}
                                />
                                <button
                                    type="button"
                                    disabled={win.versionProbing || !String(d.name || '').trim()}
                                    onClick={() => detectVersion(win)}
                                    className="shrink-0 px-2 py-1 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white hover:bg-[#eef5ff] disabled:opacity-60"
                                >{win.versionProbing ? t('softwareInterfaceForm.detecting') : (win.versionProbeFailed ? t('softwareInterfaceForm.versionAutoFailed') : t('softwareInterfaceEditor.autoDetectLabel'))}
                                </button>
                            </div>
                            <label className="text-[12px] text-[#666]">{t('softwareInterfaceForm.helpParams')}</label>
                            <div className="flex flex-col gap-1 min-w-0">
                                {getHelpCommands(d).length > 0 && (
                                    <div className="flex flex-wrap items-center gap-1 min-w-0">
                                        {getHelpCommands(d).map((command) => (
                                            <span key={command} className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#cfe0f2] bg-[#f5f9ff] text-[11px] font-mono text-[#3f7fbf]">
                                                {command}
                                                <button
                                                    type="button"
                                                    onClick={() => removeHelpCommand(win, command)}
                                                    className="text-[#999] hover:text-[#b03030]"
                                                    title={t('softwareInterfaceForm.delete')}
                                                >×</button>
                                            </span>
                                        ))}
                                        {!win.helpAdding && (
                                            <button
                                                type="button"
                                                onClick={() => updateWindow(win.key, { helpAdding: true, helpNewCommand: '' })}
                                                className="text-[11px] text-[#4a90d9] hover:underline"
                                            >{t('softwareInterfaceForm.addHelpParam')}</button>
                                        )}
                                    </div>
                                )}
                                {win.helpAdding ? (
                                    <div className="flex items-center gap-2 min-w-0 min-h-[26px]">
                                        <input
                                            autoFocus
                                            value={win.helpNewCommand || ''}
                                            onChange={(e) => updateWindow(win.key, { helpNewCommand: e.target.value })}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') {
                                                    e.preventDefault();
                                                    addHelpCommand(win);
                                                }
                                                if (e.key === 'Escape') {
                                                    e.preventDefault();
                                                    updateWindow(win.key, { helpAdding: false, helpNewCommand: '' });
                                                }
                                            }}
                                            placeholder={t('softwareInterfaceForm.helpParamPlaceholder')}
                                            className="siw-input font-mono flex-1 min-w-0"
                                        />
                                        <button type="button" onClick={() => addHelpCommand(win)} className="shrink-0 text-[11px] text-[#4a90d9] hover:underline">{t('softwareInterfaceForm.add')}</button>
                                        <button type="button" onClick={() => updateWindow(win.key, { helpAdding: false, helpNewCommand: '' })} className="shrink-0 text-[11px] text-[#999] hover:text-[#333]">{t('softwareInterfaceUi.cancel')}</button>
                                    </div>
                                ) : getHelpCommands(d).length === 0 ? (
                                    <div className="flex items-center min-w-0 min-h-[26px]">
                                        <button
                                            type="button"
                                            onClick={() => updateWindow(win.key, { helpAdding: true, helpNewCommand: '' })}
                                            className="text-[11px] text-[#4a90d9] hover:underline"
                                        >{t('softwareInterfaceForm.addHelpParam')}</button>
                                    </div>
                                ) : null}
                            </div>
                        </div>
                        <label className="text-[12px] text-[#666]">{t('softwareInterfaceForm.note')}</label>
                        <textarea
                            value={d.note || ''}
                            onChange={(e) => patchDraft(win.key, { note: e.target.value })}
                            rows={2}
                            className="siw-input resize-none"
                            style={{ height: 'auto', padding: '4px 6px' }}
                            placeholder={t('softwareInterfaceForm.notePlaceholder')}
                        />
                    </div>
                )}

                <div className="sticky bottom-0 z-20 -mx-3 -mb-3 px-3 pb-2 pt-2 bg-[#f7f7f7] flex items-center gap-2 border-t border-[#ddd]">
                    {win.draft.id && (
                        <button
                            type="button"
                            onClick={() => deleteWindow(win)}
                            className="px-3 py-1.5 text-[12px] rounded border border-[#e6c8c8] text-[#b03030] bg-[#fff5f5]"
                        >{t('softwareInterfaceUi.deleteAction')}</button>
                    )}
                    {win.saveError && (
                        <span className="min-w-0 max-w-[260px] truncate text-[11px] text-[#b03030]" title={win.saveError}>{win.saveError}</span>
                    )}
                    <div className="ml-auto flex items-center gap-2">
                    {step > 1 && (
                        <button
                            type="button"
                            onClick={() => {
                                if (step === 5) go((d.activation_type === 'r' || d.activation_type === 'python') ? 1 : 2);
                                else go(step - 1);
                            }}
                            className="px-3 py-1.5 text-[12px] rounded border bg-white"
                        >{t('softwareInterfaceForm.previousStep')}</button>
                    )}
                    {step === 1 && (
                        <button
                            type="button"
                            disabled={condaEnvMissing || condaInvalid || dockerInvalid || dockerImageMissing || apptainerInvalid || apptainerImageMissing || pythonMissing || pythonInvalid || rMissing || rInvalid || moduleInvalid}
                            title={step1BlockedTitle}
                            onClick={() => {
                                if (condaEnvMissing) {
                                    updateWindow(win.key, { message: t('softwareInterfaceUi.needConda') });
                                    return;
                                }
                                if (condaInvalid) {
                                    updateWindow(win.key, { message: t('softwareInterfaceUi.condaInvalid') });
                                    return;
                                }
                                if (apptainerInvalid) {
                                    updateWindow(win.key, { message: t('softwareInterfaceUi.apptainerUnavailable') });
                                    return;
                                }
                                if (apptainerImageMissing) {
                                    updateWindow(win.key, { message: t('softwareInterfaceUi.needSif') });
                                    return;
                                }
                                if (dockerInvalid) {
                                    updateWindow(win.key, { message: t('softwareInterfaceUi.needDocker') });
                                    return;
                                }
                                if (dockerImageMissing) {
                                    updateWindow(win.key, { message: t('softwareInterfaceUi.needDockerImage') });
                                    return;
                                }
                                if (pythonMissing) {
                                    updateWindow(win.key, { message: t('softwareInterfaceUi.needPython') });
                                    return;
                                }
                                if (pythonInvalid) {
                                    updateWindow(win.key, { message: t('softwareInterfaceUi.pythonInvalid') });
                                    return;
                                }
                                if (rMissing) {
                                    updateWindow(win.key, { message: t('softwareInterfaceUi.needR') });
                                    return;
                                }
                                if (rInvalid) {
                                    updateWindow(win.key, { message: t('softwareInterfaceUi.rInvalid') });
                                    return;
                                }
                                if (moduleInvalid) {
                                    updateWindow(win.key, { message: t('softwareInterfaceUi.noModuleEngine') });
                                    return;
                                }
                                go((d.activation_type === 'r' || d.activation_type === 'python') ? 5 : 2);
                            }}
                            className="px-3 py-1.5 text-[12px] rounded bg-[#4a90d9] text-white disabled:opacity-50"
                        >{t('softwareInterfaceFormExtra.nextStep')}</button>
                    )}
                    {step === 2 && (
                        <button
                            type="button"
                            disabled={!String(d.name || '').trim() || (!win.editing && !win.wizardProbe?.found)}
                            onClick={finishStep2}
                            title={!win.editing && !win.wizardProbe?.found ? t('softwareInterfaceFormExtra.detectFirstTitle') : ''}
                            className="px-3 py-1.5 text-[12px] rounded bg-[#4a90d9] text-white disabled:opacity-50"
                        >{t('softwareInterfaceFormExtra.nextStep')}</button>
                    )}
                    {step === 5 && (
                        <button type="button" onClick={() => saveWindow(win)} className="px-3 py-1.5 text-[12px] rounded bg-[#4a90d9] text-white">{t('softwareInterfaceFormExtra.finishAndSave')}</button>
                    )}
                    {step !== 5 && (
                        <button type="button" onClick={() => saveWindow(win)} className="px-3 py-1.5 text-[12px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white">{t('softwareInterfaceFormExtra.save')}</button>
                    )}
                    <button type="button" onClick={() => closeWindow(win.key)} className="px-3 py-1.5 text-[12px] rounded border bg-white">{t('softwareInterfaceUi.cancel')}</button>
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
                    <label className="text-[12px] text-[#666]">{t('softwareInterfaceForm.commandName')}</label>
                    <input value={d.name} onChange={(e) => patchDraft(win.key, { name: e.target.value })} className="siw-input font-mono" />
                    <label className="text-[12px] text-[#666]">{t('softwareInterfaceForm.execDir')}</label>
                    <input value={d.address} onChange={(e) => patchDraft(win.key, { address: e.target.value })} className="siw-input font-mono" placeholder={t('softwareInterfaceFormExtra.pathEmptyPlaceholder')} />
                    <label className="text-[12px] text-[#666]">{t('softwareInterfaceForm.note')}</label>
                    <input value={d.note} onChange={(e) => patchDraft(win.key, { note: e.target.value })} className="siw-input" />
                </div>

                <ActivationFields
                    win={win}
                    ac={ac}
                    patchDraft={patchDraft}
                    patchAc={patchAc}
                    updateWindow={updateWindow}
                    probeDirectEnv={probeDirectEnv}
                    condaData={condaData}
                    condaPathStatus={condaPathStatus}
                    condaConfig={condaConfig}
                    visibleCondaPaths={visibleCondaPaths}
                    scanConda={scanConda}
                    recheckCondaPath={recheckCondaPath}
                    addCondaPath={addCondaPath}
                    removeCondaPath={removeCondaPath}
                    visiblePythonDefaults={visiblePythonDefaults}
                    pythonExtra={pythonExtra}
                    pythonPathStatus={pythonPathStatus}
                    addPath={addPath}
                    loadPathConfig={loadPathConfig}
                    recheckPythonEngines={recheckPythonEngines}
                    visibleRDefaults={visibleRDefaults}
                    rExtra={rExtra}
                    rPathStatus={rPathStatus}
                    recheckREngines={recheckREngines}
                    moduleEngineStatus={moduleEngineStatus}
                    moduleUsePaths={moduleUsePaths}
                    addModuleUseTag={addModuleUseTag}
                    removeModuleUseTag={removeModuleUseTag}
                    moduleLoading={moduleLoading}
                    modulePackages={modulePackages}
                    modulePackageError={modulePackageError}
                    visibleApptainerPaths={visibleApptainerPaths}
                    apptainerPathStatus={apptainerPathStatus}
                    apptainerConfig={apptainerConfig}
                    addApptainerPath={addApptainerPath}
                    removePath={removePath}
                    recheckAllApptainer={recheckAllApptainer}
                    sifData={sifData}
                    addSifDir={addSifDir}
                    dockerPaths={dockerPaths}
                    dockerPathStatus={dockerPathStatus}
                    dockerConfig={dockerConfig}
                    dockerNewPath={dockerNewPath}
                    setDockerNewPath={setDockerNewPath}
                    addDockerPath={addDockerPath}
                    removeDockerPath={removeDockerPath}
                    recheckDockerPath={recheckDockerPath}
                    dockerLoading={dockerLoading}
                    dockerImages={dockerImages}
                />

                <div className="flex items-center gap-2 border-t border-[#ddd] pt-2">
                    <button onClick={() => saveWindow(win)} className="px-3 py-1.5 text-[12px] rounded bg-[#4a90d9] text-white">{t('softwareInterfaceFormExtra.save')}</button>
                    <button onClick={() => deleteWindow(win)} className="px-3 py-1.5 text-[12px] rounded border border-[#e6c8c8] text-[#b03030] bg-[#fff5f5]">{t('softwareInterfaceUi.deleteAction')}</button>
                    {win.message && <span className="text-[12px] text-[#666] ml-auto">{win.message}</span>}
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
                    <label className="text-[12px] text-[#666]">{t('softwareInterfaceFormExtra.name')}</label>
                    <input value={d.name} onChange={(e) => patchDraft(win.key, { name: e.target.value })} className="siw-input" />
                    <label className="text-[12px] text-[#666]">{t('softwareInterfaceFormExtra.description')}</label>
                    <input value={d.description} onChange={(e) => patchDraft(win.key, { description: e.target.value })} className="siw-input" />
                </div>
                {renderCheckFields(win, cc)}
                <div className="flex items-center gap-2 border-t border-[#ddd] pt-2">
                    <button onClick={() => saveWindow(win)} className="px-3 py-1.5 text-[12px] rounded bg-[#7B61FF] text-white">{t('softwareInterfaceFormExtra.save')}</button>
                    <button onClick={() => deleteWindow(win)} className="px-3 py-1.5 text-[12px] rounded border border-[#e6c8c8] text-[#b03030] bg-[#fff5f5]">{t('softwareInterfaceUi.deleteAction')}</button>
                    {win.message && <span className="text-[12px] text-[#666] ml-auto">{win.message}</span>}
                </div>
            </div>
        );
    }

    function renderCheckFields(win, cc) {
        const d = win.draft;
        return (
            <div className="border border-[#ddd] rounded-lg p-1.5 bg-white">
                <div className="grid grid-cols-[82px_1fr] gap-x-2 gap-y-1.5 items-center">
                    <label className="text-[12px] text-[#666]">{t('softwareInterfaceFormExtra.detectMethod')}</label>
                    <div className="flex gap-2">
                        <select value={d.check_method} onChange={(e) => patchDraft(win.key, { check_method: e.target.value })} className="siw-input w-[170px] shrink-0">
                            <option value="command">{t('softwareInterfaceFormExtra.commandOption')}</option>
                            <option value="python">{t('softwareInterfaceFormExtra.pythonModuleOption')}</option>
                        </select>
                        {d.check_method === 'python' && <input value={cc.python_module || ''} onChange={(e) => patchCc(win.key, 'python_module', e.target.value)} className="siw-input flex-1" placeholder={t('softwareInterfaceFormExtra.pythonModulePlaceholder')} />}
                    </div>

                    <label className="text-[12px] text-[#666]">{t('softwareInterfaceFormExtra.helpCommand')}</label>
                    <input
                        value={cc.help_command || ''}
                        onChange={(e) => patchCc(win.key, 'help_command', e.target.value)}
                        className="siw-input font-mono"
                        placeholder={t('softwareInterfaceFormExtra.helpCommandPlaceholder')}
                        title={t('softwareInterfaceFormExtra.helpCommandTitle')}
                    />

                    <label className="text-[12px] text-[#666]">{t('softwareInterfaceFormExtra.detectArgs')}</label>
                    <input value={cc.args || ''} onChange={(e) => patchCc(win.key, 'args', e.target.value)} className="siw-input" placeholder={t('softwareInterfaceFormExtra.detectArgsPlaceholder')} />

                    <label className="text-[12px] text-[#666]">{t('softwareInterfaceFormExtra.parseMethod')}</label>
                    <div className="flex items-center gap-2">
                        <select value={cc.parse_mode || 'regex'} onChange={(e) => patchCc(win.key, 'parse_mode', e.target.value)} className="siw-input w-[90px]">
                            <option value="regex">{t('softwareInterfaceFormExtra.regex')}</option>
                            <option value="rowcol">{t('softwareInterfaceFormExtra.rowcol')}</option>
                        </select>
                        <span className="text-[11px] text-[#888]">{t('softwareInterfaceFormExtra.timeout')}</span>
                        <input type="number" value={d.check_timeout_ms || 8000} onChange={(e) => patchDraft(win.key, { check_timeout_ms: Number(e.target.value) })} className="siw-input w-[76px]" />
                        <span className="text-[11px] text-[#888]">ms</span>
                    </div>

                    {(cc.parse_mode || 'regex') === 'regex' ? (
                        <>
                            <label className="text-[12px] text-[#666]">{t('softwareInterfaceFormExtra.versionRegex')}</label>
                            <input value={cc.regex || ''} onChange={(e) => patchCc(win.key, 'regex', e.target.value)} className="siw-input font-mono" placeholder={t('softwareInterfaceFormExtra.versionRegexPlaceholder')} />
                        </>
                    ) : (
                        <>
                            <label className="text-[12px] text-[#666]">{t('softwareInterfaceFormExtra.separator')}</label>
                            <input value={cc.separator || ''} onChange={(e) => patchCc(win.key, 'separator', e.target.value)} className="siw-input" placeholder={t('softwareInterfaceFormExtra.separatorPlaceholder')} />
                            <label className="text-[12px] text-[#666]">{t('softwareInterfaceFormExtra.rowCol')}</label>
                            <div className="flex gap-2">
                                <input value={cc.row || ''} onChange={(e) => patchCc(win.key, 'row', e.target.value)} className="siw-input w-16" placeholder={t('softwareInterfaceFormExtra.rowPlaceholder')} />
                                <input value={cc.column || ''} onChange={(e) => patchCc(win.key, 'column', e.target.value)} className="siw-input w-16" placeholder={t('softwareInterfaceFormExtra.colPlaceholder')} />
                            </div>
                        </>
                    )}
                </div>
            </div>
        );
    }
}
