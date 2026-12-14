import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatSize } from '../../MiddlePanel/FileManager/utils/fileHelpers';
import { useRunSampleNames } from './sampleNames';

const BINARY_EXTENSIONS = new Set([
    '.bam', '.bai', '.cram', '.crai', '.gz', '.bgz', '.bz2', '.xz', '.zip', '.tar', '.tgz', '.7z',
    '.pdf', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.sra', '.fast5', '.h5', '.hdf5',
    '.bcf', '.bigwig', '.bw', '.arrow', '.parquet', '.xlsx', '.xls', '.docx', '.pptx',
    '.ht2', '.ht2l', '.ebwt', '.bt2', '.bt2l', '.sai', '.tbi', '.csi', '.idx', '.bin',
]);
const isBinaryName = (name) => [...BINARY_EXTENSIONS].some((ext) => String(name || '').toLowerCase().endsWith(ext));
const shellQuote = (value) => `'${String(value || '').replace(/'/g, `'\\''`)}'`;
const SAMPLE_FILE_EXT = /\.(?:fastq|fq|fastq\.gz|fq\.gz|bam|sam|sra|fa|fasta|fna|gff3?|gtf|txt|csv|tsv)$/i;
const sampleBaseName = (value) => {
    const base = String(value || '').replace(/\\/g, '/').split('/').pop() || '';
    return base.replace(SAMPLE_FILE_EXT, '');
};
const longestCommonPrefix = (values) => {
    if (values.length === 0) return '';
    let prefix = values[0];
    for (const value of values.slice(1)) {
        let index = 0;
        while (index < prefix.length && index < value.length && prefix[index] === value[index]) index += 1;
        prefix = prefix.slice(0, index);
        if (!prefix) break;
    }
    return prefix.replace(/[_\-.\s]+$/, '');
};
const applyPlaceholders = (name, placeholders) => {    const entries = Object.entries(placeholders || {})
        .map(([key, value]) => {
            const clean = String(value ?? '').replace(/^\.\//, '').replace(/\/+$/, '');
            return [key, [...new Set([clean, clean.split('/').pop()])]];
        })
        .flatMap(([key, values]) => values
            .filter((value) => value && value.length > 1)
            .map((value) => [key, value]))
        .sort((a, b) => b[1].length - a[1].length);
    let result = String(name || '');
    for (const [key, value] of entries) {
        result = result.split(value).join(`[${key}]`);
    }
    return result;
};

export default function RunFileOrganizer({ runId, storage, onChanged, refreshToken = 0 }) {
    const { t } = useTranslation();
    const [files, setFiles] = useState([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [selected, setSelected] = useState([]);
    const [selectedSample, setSelectedSample] = useState('');
    const [targetDir, setTargetDir] = useState('');
    const [moveOpen, setMoveOpen] = useState(false);
    const [mergeSamples, setMergeSamples] = useState(false);
    const [mergeSteps, setMergeSteps] = useState(true);
    const [onConflict, setOnConflict] = useState('rename');
    const [notice, setNotice] = useState('');
    const [pickerOpen, setPickerOpen] = useState(false);
    const [pickerPath, setPickerPath] = useState('');
    const [pickerDirs, setPickerDirs] = useState([]);
    const [pickerLoading, setPickerLoading] = useState(false);
    const [pickerError, setPickerError] = useState('');
    const [pickerMenu, setPickerMenu] = useState(null);
    const [pickerPrompt, setPickerPrompt] = useState(null);
    const [pickerConfirm, setPickerConfirm] = useState(null);
    const [pickerBusy, setPickerBusy] = useState(false);
    const [pickerHistory, setPickerHistory] = useState([]);
    const pickerScrollRef = useRef(null);
    const pickerScrollByPath = useRef(new Map());
    const [showHiddenDirs, setShowHiddenDirs] = useState(false);
    const [showPickerFiles, setShowPickerFiles] = useState(false);
    const [targetCheck, setTargetCheck] = useState(null);
    const [sampleNameEditor, setSampleNameEditor] = useState(null);
    const [useSampleNames, setUseSampleNames] = useState(true);
    const [copyOnly, setCopyOnly] = useState(false);
    const [confirmAction, setConfirmAction] = useState(null);
    const [preview, setPreview] = useState(null);
    const [collapsedSteps, setCollapsedSteps] = useState(() => new Set());

    const root = String(storage?.root || '').replace(/\/+$/, '');
    const relative = (filePath) => {
        const value = String(filePath || '');
        return root && value.startsWith(`${root}/`) ? value.slice(root.length + 1) : value;
    };

    const sampleOptions = useMemo(() => (storage?.samples || []).map((sample) => ({
        key: relative(sample.path),
        label: sample.sampleKey || relative(sample.path).split('/').pop(),
        inputs: sample.inputs || {},
        tasks: sample.tasks || [],
    })), [root, storage?.samples]);

    const sidebarOptions = useMemo(() => {
        if (sampleOptions.length === 0) return [];
        return [
            { key: '__all__', label: 'sample*', tasks: sampleOptions[0].tasks, template: true },
            ...sampleOptions,
        ];
    }, [sampleOptions]);

    const { getSampleName, getCandidates, setSampleName } = useRunSampleNames(runId, sampleOptions);

    const templateMode = selectedSample === '__all__';
    const activeSampleKey = templateMode ? (sampleOptions[0]?.key || '') : selectedSample;

    const taskLookup = useMemo(() => {
        const map = new Map();
        for (const sample of sampleOptions) {
            for (const task of sample.tasks) {
                map.set(relative(task.path), {
                    kind: task.kind,
                    nodeId: task.nodeId,
                    placeholders: task.placeholders || {},
                    label: String(task.logicalPath || task.taskKey || relative(task.path)).split(' / ').pop(),
                });
            }
        }
        return map;
    }, [root, sampleOptions]);

    const referenceNodeIds = useMemo(
        () => new Set(sampleOptions.flatMap((sample) => (sample.tasks || [])
            .filter((task) => task.kind === 'reference')
            .map((task) => String(task.nodeId || '')))),
        [sampleOptions]
    );

    useEffect(() => {
        if (sidebarOptions.length === 0) {
            setSelectedSample('');
            return;
        }
        if (!sidebarOptions.some((sample) => sample.key === selectedSample)) {
            setSelectedSample(sidebarOptions[0].key);
        }
    }, [sidebarOptions, selectedSample]);

    const loadFiles = async () => {
        if (!runId) return;
        setPreview(null);
        setLoading(true);
        setError('');
        try {
            const res = await window.electronAPI?.softwareRunFileList?.(runId, '');
            if (!res?.success) throw new Error(res?.error || t('softwareRunMain.organizeLoadFailed'));
            setFiles(Array.isArray(res.files) ? res.files : []);
            setSelected([]);
        } catch (e) {
            setFiles([]);
            setError(e.message || t('softwareRunMain.organizeLoadFailed'));
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        setFiles([]);
        setSelected([]);
        setCollapsedSteps(new Set());
        void loadFiles();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [runId, refreshToken]);

    const sampleFiles = useMemo(() => (
        activeSampleKey ? files.filter((file) => file.relative.startsWith(`${activeSampleKey}/`)) : []
    ), [files, activeSampleKey]);

    const stepGroups = useMemo(() => {
        if (!activeSampleKey) return [];
        const taskDirOf = (task) => {
            const match = relative(task.path).match(/^samples\/[^/]+\/tasks\/([^/]+)/);
            return match ? match[1] : '';
        };
        const taskDirLookup = new Map();
        const orderMap = new Map();
        for (const sample of sampleOptions) {
            for (const task of sample.tasks || []) {
                const taskDir = taskDirOf(task);
                if (!taskDir) continue;
                if (!taskDirLookup.has(taskDir)) taskDirLookup.set(taskDir, task);
                if (!orderMap.has(taskDir)) orderMap.set(taskDir, orderMap.size);
            }
        }
        const fileSampleByDir = new Map();
        for (const sample of sampleOptions) {
            for (const file of files) {
                if (!file.relative.startsWith(`${sample.key}/`)) continue;
                const match = file.relative.match(/^samples\/[^/]+\/tasks\/([^/]+)\/data\//);
                if (!match) continue;
                if (!fileSampleByDir.has(match[1])) fileSampleByDir.set(match[1], sample.key);
            }
        }
        const groups = new Map();
        for (const sample of sampleOptions) {
            if (!templateMode && sample.key !== activeSampleKey) continue;
            for (const file of files) {
                if (!file.relative.startsWith(`${sample.key}/`)) continue;
                const match = file.relative.match(/^samples\/([^/]+)\/tasks\/([^/]+)\/data\/(.+)$/);
                if (!match) continue;
                const taskDir = match[2];
                if (templateMode && fileSampleByDir.get(taskDir) !== sample.key) continue;
                const task = taskLookup.get(`samples/${match[1]}/tasks/${taskDir}`) || taskDirLookup.get(taskDir);
                if (!task) continue;
                if (task.kind && !['command', 'reference'].includes(task.kind)) continue;
                const taskKey = `samples/${match[1]}/tasks/${taskDir}`;
                if (!groups.has(taskKey)) {
                    groups.set(taskKey, {
                        key: taskKey,
                        taskDir,
                        isReference: referenceNodeIds.has(String(task.nodeId || '')),
                        label: task.label || taskDir,
                        placeholders: task.placeholders || {},
                        order: orderMap.has(taskDir) ? orderMap.get(taskDir) : Number.MAX_SAFE_INTEGER,
                        files: [],
                    });
                }
                groups.get(taskKey).files.push(file);
            }
        }
        return [...groups.values()]
            .sort((a, b) => (a.order - b.order) || a.label.localeCompare(b.label))
            .map((group) => ({
                ...group,
                size: group.files.reduce((sum, file) => sum + (file.size || 0), 0),
            }));
    }, [files, activeSampleKey, taskLookup, sampleOptions, referenceNodeIds, templateMode]);
    const placeholderFallback = useMemo(() => {
        const values = new Map();
        const firstSampleTasks = sampleOptions[0]?.tasks || [];
        for (const task of firstSampleTasks) {
            if (task.kind && task.kind !== 'command') continue;
            for (const [name, value] of Object.entries(task.placeholders || {})) {
                const clean = String(value ?? '').replace(/^\.\//, '').replace(/\/+$/, '');
                const candidate = clean.split('/').pop();
                if (!candidate || candidate.length <= 3 || candidate.startsWith('.')) continue;
                if (candidate.includes('[') || candidate.includes('__EXTRACTOR_')) continue;
                if (!values.has(candidate)) values.set(candidate, name);
            }
        }
        return [...values.entries()].sort((a, b) => b[0].length - a[0].length);
    }, [sampleOptions]);

    const templateFileName = (file, placeholders) => {
        let result = applyPlaceholders(file.relative.split('/data/').pop(), placeholders);
        for (const [value, name] of placeholderFallback) {
            result = result.split(value).join(`[${name}]`);
        }
        return result;
    };

    const renderTemplateFileName = (file, placeholders, count = 0) => {
        if (Number(count) <= 1) {
            return <span>{file.relative.split('/data/').pop()}</span>;
        }
        const parts = templateFileName(file, placeholders).split(/(\[[^\]]+\])/g);
        return parts.map((part, index) => (
            /^\[[^\]]+\]$/.test(part)
                ? <span key={index} className="text-[#2f6fd0] font-semibold">*</span>
                : <span key={index}>{part}</span>
        ));
    };

    const taskFilesBySample = useMemo(() => {
        const map = new Map();
        for (const sample of sampleOptions) {
            for (const file of files) {
                if (!file.relative.startsWith(`${sample.key}/`)) continue;
                const match = file.relative.match(/^samples\/[^/]+\/tasks\/([^/]+)\/data\//);
                if (!match) continue;
                const task = taskLookup.get(`${sample.key}/tasks/${match[1]}`);
                if (!task || (task.kind && !['command', 'reference'].includes(task.kind))) continue;
                const key = `${sample.key}|${match[1]}`;
                if (!map.has(key)) map.set(key, []);
                map.get(key).push(file);
            }
        }
        for (const list of map.values()) list.sort((a, b) => a.relative.localeCompare(b.relative));
        return map;
    }, [files, sampleOptions, taskLookup]);

    const allOrganizerFiles = useMemo(
        () => [...taskFilesBySample.values()].flat(),
        [taskFilesBySample]
    );

    const displayStepGroups = useMemo(() => {
        if (!templateMode) return stepGroups;
        return stepGroups.map((group) => {
            const fileSizes = new Map();
            const fileCounts = new Map();
            let total = 0;
            group.files.forEach((file, index) => {
                let sum = 0;
                let count = 0;
                for (const sample of sampleOptions) {
                    const counterpart = taskFilesBySample.get(`${sample.key}|${group.taskDir}`)?.[index];
                    if (counterpart) {
                        sum += Number(counterpart.size) || 0;
                        count += 1;
                    }
                }
                fileSizes.set(file.path, sum);
                fileCounts.set(file.path, count);
                total += sum;
            });
            return { ...group, size: total, fileSizes, fileCounts };
        });
    }, [templateMode, stepGroups, taskFilesBySample, sampleOptions]);

    const expandTemplatePaths = (templateFiles) => {
        const fileToGroup = new Map();
        for (const group of stepGroups) {
            for (const file of group.files) fileToGroup.set(file.path, group);
        }
        const paths = new Set();
        for (const filePath of templateFiles) {
            const group = fileToGroup.get(filePath);
            if (!group) continue;
            const index = group.files.findIndex((file) => file.path === filePath);
            if (index < 0) continue;
            for (const sample of sampleOptions) {
                const counterpart = taskFilesBySample.get(`${sample.key}|${group.taskDir}`)?.[index];
                if (counterpart) paths.add(counterpart.path);
            }
        }
        return [...paths];
    };

    const sampleCounts = useMemo(() => {
        const counts = new Map();
        for (const file of files) {
            const match = file.relative.match(/^(samples\/[^/]+)\//);
            if (!match) continue;
            counts.set(match[1], (counts.get(match[1]) || 0) + 1);
        }
        return counts;
    }, [files]);

    const headerSelectableFiles = templateMode ? allOrganizerFiles : sampleFiles;
    const allSelected = headerSelectableFiles.length > 0 && headerSelectableFiles.every((file) => selected.includes(file.path));
    const toggleFile = (filePath) => {
        setSelected((prev) => (prev.includes(filePath) ? prev.filter((item) => item !== filePath) : [...prev, filePath]));
    };
    const togglePaths = (paths) => {
        const selectedSet = new Set(selected);
        const allSelectedPaths = paths.length > 0 && paths.every((filePath) => selectedSet.has(filePath));
        for (const filePath of paths) {
            if (allSelectedPaths) selectedSet.delete(filePath);
            else selectedSet.add(filePath);
        }
        setSelected([...selectedSet]);
    };
    const pathsSelected = (paths) => paths.length > 0 && paths.every((filePath) => selected.includes(filePath));

    const openPreview = async (file) => {
        const name = String(file.relative || '').split('/').pop();
        if (isBinaryName(name)) {
            setPreview({ path: file.path, name, content: '', binary: true, loading: false, error: '' });
            return;
        }
        setPreview({ path: file.path, name, content: '', loading: true, error: '' });
        try {
            const limit = 1024 * 1024;
            const res = await window.electronAPI?.sshExec(`head -c ${limit} -- ${shellQuote(file.path)} 2>/dev/null`);
            const content = res?.success === false ? '' : String(res?.stdout || '');
            if (content.includes('\0')) {
                setPreview({ path: file.path, name, content: '', binary: true, loading: false, error: '' });
                return;
            }
            setPreview({
                path: file.path,
                name,
                content,
                truncated: Number(file.size || 0) > limit,
                loading: false,
                error: res?.success === false ? (res?.error || t('softwareRunMain.organizePreviewFailed')) : '',
            });
        } catch (e) {
            setPreview({ path: file.path, name, content: '', loading: false, error: e.message || t('softwareRunMain.organizePreviewFailed') });
        }
    };

    const runAction = async (action, options = {}) => {
        if (!runId) return;
        setConfirmAction(null);
        setError('');
        setNotice('');
        setLoading(true);
        try {
            const targets = templateMode ? expandTemplatePaths(selected) : selected;
            let res;
            if (action === 'delete') {
                res = await window.electronAPI?.softwareRunFilesDelete?.(runId, targets);
            } else if (action === 'keep') {
                if (templateMode) {
                    const keep = new Set(targets);
                    const remove = allOrganizerFiles.filter((file) => !keep.has(file.path)).map((file) => file.path);
                    res = await window.electronAPI?.softwareRunFilesDelete?.(runId, remove);
                } else {
                    res = await window.electronAPI?.softwareRunFilesKeep?.(runId, selected, selectedSample);
                }
            } else if (action === 'move') {
                res = await window.electronAPI?.softwareRunFilesMove?.(runId, targets, options.targetDir, {
                    mergeSamples: options.mergeSamples,
                    mergeSteps: options.mergeSteps,
                    useSampleNames: options.useSampleNames,
                    copyOnly: options.copyOnly,
                    sampleNames: options.sampleNames,
                    onConflict: options.onConflict,
                });
                if (res?.conflicts?.length) {
                    throw new Error(t('softwareRunMain.organizeMoveConflictAbort', { count: res.conflicts.length }));
                }
            }
            if (!res?.success) throw new Error(res?.error || t('softwareRunMain.organizeFailed'));
            if (action === 'move' && (res.skipped > 0 || res.renamed > 0)) {
                const resultKey = res.copyOnly ? 'softwareRunMain.organizeCopyResult' : 'softwareRunMain.organizeMoveResult';
                const resultCount = res.copyOnly ? (res.copied || []).length : (res.moved || []).length;
                setNotice(t(resultKey, { moved: resultCount, skipped: res.skipped || 0, renamed: res.renamed || 0 }));
            }
            await loadFiles();
            onChanged?.();
        } catch (e) {
            setError(e.message || t('softwareRunMain.organizeFailed'));
            setLoading(false);
        }
    };

    const askAction = (action) => {
        if (selected.length === 0) return;
        setConfirmAction({ action, count: selected.length });
    };

    const confirmMessage = confirmAction?.action === 'keep'
        ? t('softwareRunMain.organizeKeepConfirm', { keep: selected.length, total: sampleFiles.length, remaining: Math.max(0, sampleFiles.length - selected.length) })
        : t('softwareRunMain.organizeDeleteConfirm', { count: selected.length });

    const selectedSampleLabel = sidebarOptions.find((sample) => sample.key === selectedSample)?.label || '';
    const rowGrid = templateMode ? 'grid-cols-[24px_1fr_64px_90px]' : 'grid-cols-[24px_1fr_90px]';
    const isFirstSample = !!activeSampleKey && activeSampleKey === sampleOptions[0]?.key;
    useLayoutEffect(() => {
        if (!pickerOpen) return;
        const el = pickerScrollRef.current;
        if (!el) return;
        const top = pickerScrollByPath.current.get(pickerPath) || 0;
        const frame = requestAnimationFrame(() => { el.scrollTop = top; });
        return () => cancelAnimationFrame(frame);
    }, [pickerOpen, pickerPath, pickerDirs]);

    const visiblePickerEntries = pickerDirs.filter((entry) => entry.isDirectory || showPickerFiles);

    const loadPickerDir = async (dir, options = {}) => {
        if (!dir || !window.electronAPI?.sshListFiles) return;
        if (options.history !== false && pickerPath && dir !== pickerPath) {
            setPickerHistory((prev) => [...prev, pickerPath]);
        }
        setPickerPath(dir);
        setPickerLoading(true);
        setPickerError('');
        try {
            const res = await window.electronAPI.sshListFiles(dir);
            if (!res?.success) throw new Error(res?.message || res?.error || t('softwareRunMain.organizePickFailed'));
            const dirs = (Array.isArray(res.files) ? res.files : [])
                .filter((file) => showHiddenDirs || !String(file.name || '').startsWith('.'))
                .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
            setPickerDirs(dirs);
        } catch (e) {
            setPickerDirs([]);
            setPickerError(e.message || t('softwareRunMain.organizePickFailed'));
        } finally {
            setPickerLoading(false);
        }
    };

    const openPicker = () => {
        if (!root) return;
        setPickerOpen(true);
        setPickerHistory([]);
        void loadPickerDir(targetDir && targetDir.startsWith('/') ? targetDir : root, { history: false });
    };

    const goHome = async () => {
        try {
            const res = await window.electronAPI?.sshExec('printf %s "$HOME"');
            const home = String(res?.stdout || '').trim().replace(/\/+$/, '');
            if (home) await loadPickerDir(home);
        } catch { /* ignore */ }
    };

    const pickerEntryPath = (entry) => `${pickerPath.replace(/\/+$/, '')}/${entry.name}`;
    const openPickerPrompt = (mode, entry = null) => {
        setPickerMenu(null);
        setPickerPrompt({ mode, entry, value: mode === 'rename' ? String(entry?.name || '') : '' });
    };
    const submitPickerPrompt = async () => {
        const name = String(pickerPrompt?.value || '').trim();
        if (!name || name === '.' || name === '..' || name.includes('/')) {
            setPickerError(t('softwareRunMain.organizePickInvalidName'));
            return;
        }
        const base = pickerPath.replace(/\/+$/, '');
        const target = `${base}/${name}`;
        const command = pickerPrompt.mode === 'rename'
            ? `mv -n -- ${shellQuote(pickerEntryPath(pickerPrompt.entry))} ${shellQuote(target)}`
            : `mkdir -p -- ${shellQuote(target)}`;
        setPickerBusy(true);
        setPickerError('');
        try {
            const res = await window.electronAPI?.sshExec(command);
            if (res?.success === false || Number(res?.code ?? res?.exitCode ?? 0) !== 0) throw new Error(res?.error || t('softwareRunMain.organizePickOperationFailed'));
            setPickerPrompt(null);
            if (pickerPrompt.mode === 'create') await loadPickerDir(target, { history: false });
            else await loadPickerDir(pickerPath, { history: false });
        } catch (e) {
            setPickerError(e.message || t('softwareRunMain.organizePickOperationFailed'));
        } finally {
            setPickerBusy(false);
        }
    };
    const deletePickerEntry = async () => {
        const entry = pickerConfirm;
        if (!entry) return;
        const command = entry.isDirectory
            ? `rm -rf -- ${shellQuote(pickerEntryPath(entry))}`
            : `rm -f -- ${shellQuote(pickerEntryPath(entry))}`;
        setPickerBusy(true);
        setPickerError('');
        try {
            const res = await window.electronAPI?.sshExec(command);
            if (res?.success === false || Number(res?.code ?? res?.exitCode ?? 0) !== 0) throw new Error(res?.error || t('softwareRunMain.organizePickOperationFailed'));
            setPickerConfirm(null);
            await loadPickerDir(pickerPath);
        } catch (e) {
            setPickerError(e.message || t('softwareRunMain.organizePickOperationFailed'));
        } finally {
            setPickerBusy(false);
        }
    };
    useEffect(() => {
        if (!pickerMenu) return undefined;
        const close = () => setPickerMenu(null);
        window.addEventListener('mousedown', close);
        return () => window.removeEventListener('mousedown', close);
    }, [pickerMenu]);
    const goPickerBack = () => {
        if (pickerHistory.length === 0) return;
        const target = pickerHistory[pickerHistory.length - 1];
        setPickerHistory((prev) => prev.slice(0, -1));
        void loadPickerDir(target, { history: false });
    };

    useEffect(() => {
        if (pickerOpen && pickerPath) void loadPickerDir(pickerPath, { history: false });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [showHiddenDirs]);

    const validateTarget = async (value) => {
        const raw = String(value ?? targetDir).trim();
        if (!raw || !root) {
            setTargetCheck(null);
            return false;
        }
        const absolute = raw.startsWith('/')
            ? raw.replace(/\/+$/, '')
            : `${root.replace(/\/+$/, '')}/${raw.replace(/^\/+/, '').replace(/\/+$/, '')}`;
        setTargetCheck({ loading: true, error: '', warning: '' });
        try {
            const script = [
                `p=${shellQuote(absolute)}`,
                'if [ -d "$p" ]; then',
                '  echo EXISTS',
                '  [ -w "$p" ] && echo WRITABLE',
                'else',
                '  echo MISSING',
                '  parent="$(dirname "$p")"',
                '  [ -d "$parent" ] && echo PARENT_EXISTS',
                '  [ -w "$parent" ] && echo PARENT_WRITABLE',
                'fi',
            ].join('\n');
            const res = await window.electronAPI?.sshExec(script);
            const outputLines = String(res?.stdout || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
            const hasFlag = (flag) => outputLines.includes(flag);
            if (res?.success === false) throw new Error(res?.error || t('softwareRunMain.organizeTargetCheckFailed'));
            if (hasFlag('EXISTS')) {
                if (!hasFlag('WRITABLE')) {
                    const check = { loading: false, error: t('softwareRunMain.organizeTargetNotWritable'), warning: '' };
                    setTargetCheck(check);
                    return false;
                }
                setTargetCheck({ loading: false, error: '', warning: '' });
                return true;
            }
            if (hasFlag('PARENT_EXISTS') && hasFlag('PARENT_WRITABLE')) {
                setTargetCheck({ loading: false, error: '', warning: t('softwareRunMain.organizeTargetWillCreate') });
                return true;
            }
            setTargetCheck({ loading: false, error: t('softwareRunMain.organizeTargetParentInvalid'), warning: '' });
            return false;
        } catch (e) {
            setTargetCheck({ loading: false, error: e.message || t('softwareRunMain.organizeTargetCheckFailed'), warning: '' });
            return false;
        }
    };

    return (
        <div className="relative w-full h-full min-h-0 flex flex-col gap-3">

            {error && <div className="rounded border border-[#f0c8c8] bg-[#fdecec] px-2 py-1.5 text-[11px] text-[#b03030]">{error}</div>}
            {notice && <div className="rounded border border-[#b8dcc0] bg-[#f0faf2] px-2 py-1.5 text-[11px] text-[#2f7a3f]">{notice}</div>}

            <div className="flex items-center gap-2 flex-wrap">
                <button type="button" onClick={() => askAction('keep')} disabled={loading || selected.length === 0} className="h-7 px-2.5 text-[11px] rounded border border-[#9ec7ee] bg-[#eef7ff] text-[#2f6fd0] hover:bg-[#e2f0ff] disabled:opacity-40">{t('softwareRunMain.organizeKeep', { count: selected.length })}</button>
                <button type="button" onClick={() => askAction('delete')} disabled={loading || selected.length === 0} className="h-7 px-2.5 text-[11px] rounded border border-[#e3b4b0] bg-[#fdf0ee] text-[#b03030] hover:bg-[#fbe3df] disabled:opacity-40">{t('softwareRunMain.organizeDelete', { count: selected.length })}</button>
                <span className="w-px h-4 bg-[#e0e0e0]" />
                <button type="button" onClick={() => setMoveOpen(true)} disabled={loading || selected.length === 0} className="h-7 px-2.5 text-[11px] rounded border border-[#c8c8c8] bg-white text-[#555] hover:bg-[#f2f2f2] disabled:opacity-40">{t('softwareRunMain.organizeMove', { count: selected.length })}</button>
            </div>

            <div className="flex gap-3 flex-1 min-h-0">
                <div className="w-[150px] shrink-0 rounded border border-[#e5e5e5] overflow-hidden h-full flex flex-col">
                    <div className="px-2 py-1.5 bg-[#fafafa] border-b border-[#eee] text-[11px] text-[#888]">{t('softwareRunMain.organizeSamples')}</div>
                    <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar">
                        {sidebarOptions.length === 0 ? (
                            <div className="px-2 py-3 text-[11px] text-[#aaa]">-</div>
                        ) : sidebarOptions.map((sample) => (
                            <button
                                key={sample.key}
                                type="button"
                                onClick={() => { setSelectedSample(sample.key); setSelected([]); setPreview(null); }}
                                className={`w-full text-left px-2 py-1.5 border-b border-[#f2f2f2] last:border-0 text-[11px] ${selectedSample === sample.key ? 'bg-[#e8f3ff] text-[#2f6fd0] font-medium' : 'text-[#555] hover:bg-[#f7f7f7]'}`}
                            >
                                <span className="truncate">{sample.label}</span>
                                {!sample.template && (
                                    <span
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            setSampleNameEditor({ sampleKey: sample.key, value: getSampleName(sample) });
                                        }}
                                        className="ml-1 inline-block max-w-[82px] truncate rounded bg-[#eef5ff] px-1 align-middle text-[9px] text-[#2f6fd0] hover:bg-[#dcecff]"
                                        title={t('softwareRunMain.organizeSampleNameHint')}
                                    >{getSampleName(sample)}</span>
                                )}
                                <span className="ml-1 text-[10px] text-[#999]">
                                    {sample.template ? (sampleCounts.get(sampleOptions[0]?.key) || 0) : (sampleCounts.get(sample.key) || 0)}
                                </span>
                            </button>
                        ))}
                    </div>
                </div>

                <div className="w-[46%] min-w-[360px] max-w-[640px] shrink-0 rounded border border-[#e5e5e5] overflow-hidden h-full flex flex-col">
                    <div className={`grid ${rowGrid} bg-[#fafafa] border-b border-[#eee] px-2 py-1.5 text-[11px] text-[#888]`}>
                        <input
                            type="checkbox"
                            checked={allSelected}
                            onChange={() => togglePaths(headerSelectableFiles.map((file) => file.path))}
                            disabled={loading || headerSelectableFiles.length === 0}
                            className="w-3.5 h-3.5 accent-[#4a90d9] disabled:opacity-40"
                            title={t('softwareRunMain.storageSelectAll')}
                        />
                        <span>{selectedSampleLabel ? `${selectedSampleLabel} / ${t('softwareRunMain.organizeFile')}` : t('softwareRunMain.organizeFile')}</span>
                        {templateMode && <span className="text-center">{t('softwareRunMain.organizeSampleCount')}</span>}
                        <span className="text-right">{templateMode ? t('softwareRunMain.organizeSizeAllSamples') : t('softwareRunMain.organizeSize')}</span>
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar">
                        {loading && files.length === 0 ? (
                            <div className="px-3 py-8 text-center text-[11px] text-[#999]">{t('softwareRunMain.organizeLoading')}</div>
                        ) : displayStepGroups.length === 0 ? (
                            <div className="px-3 py-8 text-center text-[11px] text-[#999]">{t('softwareRunMain.organizeEmpty')}</div>
                        ) : displayStepGroups.map((step) => (
                            <div key={step.key}>
                                <div className={`grid ${rowGrid} items-center px-2 py-1 pl-4 bg-[#f7f7f7] border-b border-[#ededed] text-[11px]`}>
                                    <input
                                        type="checkbox"
                                        checked={pathsSelected(step.files.map((file) => file.path))}
                                        onChange={() => togglePaths(step.files.map((file) => file.path))}
                                        className="w-3.5 h-3.5 accent-[#4a90d9]"
                                    />
                                    <button type="button" onClick={() => setCollapsedSteps((prev) => {
                                        const next = new Set(prev);
                                        if (next.has(step.key)) next.delete(step.key); else next.add(step.key);
                                        return next;
                                    })} className="min-w-0 flex items-center gap-1.5 text-left text-[#555] hover:text-[#2f6fd0]">
                                        <span className="w-3 shrink-0 text-[#999]">{collapsedSteps.has(step.key) ? '▸' : '▾'}</span>
                                        {step.isReference && isFirstSample && <span className="shrink-0 rounded border border-[#cfe3fb] bg-[#eef5ff] px-1 text-[9px] font-medium uppercase text-[#2f6fd0]">ref</span>}
                                        <span className="min-w-0 truncate">{step.label}</span>
                                        <span className="shrink-0 text-[10px] text-[#aaa]">{t('softwareRunMain.organizeGroupCount', { count: step.files.length })}</span>
                                    </button>
                                    {templateMode && <span />}
                                    <span className="text-right font-mono text-[10px] text-[#999]">{formatSize(step.size)}</span>
                                </div>
                                {!collapsedSteps.has(step.key) && step.files.map((file) => (
                                    <div key={file.path} className={`grid ${rowGrid} items-center px-2 py-1 pl-8 border-b border-[#f6f6f6] last:border-0 text-[11px] ${preview?.path === file.path ? 'bg-[#eef5ff]' : 'hover:bg-[#f8fbff]'}`}>
                                        <input
                                            type="checkbox"
                                            checked={selected.includes(file.path)}
                                            onChange={() => toggleFile(file.path)}
                                            className="w-3.5 h-3.5 accent-[#4a90d9]"
                                        />
                                        <button type="button" onClick={() => { void openPreview(file); }} className="min-w-0 truncate text-left font-mono text-[#555] hover:text-[#2f6fd0]" title={file.relative}>
                                            {templateMode
                                                ? renderTemplateFileName(file, step.placeholders, step.fileCounts?.get(file.path) || 0)
                                                : file.relative.split('/data/').pop()}
                                        </button>
                                        {templateMode && (
                                            <span className="text-center font-mono text-[10px] text-[#2f6fd0]">
                                                {(step.fileCounts?.get(file.path) || 0) >= 2 ? `×${step.fileCounts.get(file.path)}` : ''}
                                            </span>
                                        )}
                                        <span className="text-right font-mono text-[10px] text-[#888]">{formatSize(templateMode ? (step.fileSizes?.get(file.path) || 0) : (file.size || 0))}</span>
                                    </div>
                                ))}
                            </div>
                        ))}
                    </div>
                </div>

                {preview && (
                    <div className="flex-1 min-w-0 rounded border border-[#e5e5e5] overflow-hidden flex flex-col bg-white">
                        <div className="h-8 shrink-0 px-3 flex items-center justify-between gap-2 bg-[#fafafa] border-b border-[#eee]">
                            <span className="min-w-0 truncate font-mono text-[11px] text-[#555]" title={preview.path || ''}>{preview.name || t('softwareRunMain.organizePreview')}</span>
                            <button type="button" onClick={() => setPreview(null)} className="w-5 h-5 rounded text-[#888] hover:bg-[#e8e8e8] hover:text-[#555]">×</button>
                        </div>
                        <div className="flex-1 min-h-[120px] overflow-auto thin-scrollbar">
                            {preview.loading ? (
                                <div className="p-3 text-[11px] text-[#999]">{t('softwareRunMain.organizePreviewLoading')}</div>
                            ) : preview.binary ? (
                                <div className="p-3 text-[11px] text-[#999]">{t('softwareRunMain.organizePreviewBinary')}</div>
                            ) : preview.error ? (
                                <div className="p-3 text-[11px] text-[#b03030]">{preview.error}</div>
                            ) : (
                                <>
                                    {preview.truncated && (
                                        <div className="px-3 pt-2 text-[10px] text-[#a66a12]">{t('softwareRunMain.organizePreviewTruncated')}</div>
                                    )}
                                    <pre className="p-3 text-[11px] leading-5 font-mono text-[#444] whitespace-pre">{preview.content || '-'}</pre>
                                </>
                            )}
                        </div>
                    </div>
                )}
            </div>

            {templateMode && (
                <div className="text-[11px] text-[#2f6fd0]">{t('softwareRunMain.organizeTemplateHint')}</div>
            )}
            <div className="text-[11px] text-[#999]">{t('softwareRunMain.organizeHint')}</div>

            {moveOpen && (
                <div className="absolute inset-0 z-[80] bg-black/30 flex items-center justify-center p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setMoveOpen(false); }}>
                    <div className="w-[min(560px,92%)] max-h-[90%] bg-white rounded-lg shadow-2xl border border-[#c8c8c8] flex flex-col overflow-hidden" onMouseDown={(event) => event.stopPropagation()}>
                        <div className="h-9 shrink-0 px-3 flex items-center bg-[#f4f4f4] border-b border-[#d8d8d8] text-[12px] font-semibold text-[#444]">{t('softwareRunMain.organizeMoveTitle')}</div>
                        <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar p-4 text-[12px] text-[#555]">
                            <div>{t('softwareRunMain.organizeMoveMessage', { count: selected.length })}</div>
                            <div className="mt-3 flex flex-col gap-3">
                                <div>
                                    <div className="mb-1 text-[11px] text-[#777]">{t('softwareRunMain.organizeMoveTarget')}</div>
                                    <div className="flex items-center gap-2">
                                        <input
                                            value={targetDir}
                                            onChange={(event) => { setTargetDir(event.target.value); setTargetCheck(null); }}
                                            onBlur={() => { void validateTarget(targetDir); }}
                                            placeholder={t('softwareRunMain.organizeTargetPlaceholder')}
                                            className="flex-1 min-w-0 h-7 px-2 text-[11px] font-mono border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]"
                                        />
                                        <button type="button" onClick={openPicker} disabled={!root} className="shrink-0 h-7 px-2.5 text-[11px] rounded border border-[#c8c8c8] bg-white text-[#555] hover:bg-[#f2f2f2] disabled:opacity-40">{t('softwareRunMain.organizeBrowse')}</button>
                                    </div>
                                    {targetCheck?.loading && <div className="mt-1 text-[10px] text-[#999]">{t('softwareRunMain.organizeTargetChecking')}</div>}
                                    {!targetCheck?.loading && targetCheck?.error && <div className="mt-1 text-[10px] text-[#b03030]">{targetCheck.error}</div>}
                                    {!targetCheck?.loading && targetCheck?.warning && <div className="mt-1 text-[10px] text-[#a66a12]">{targetCheck.warning}</div>}
                                </div>
                                <label className="flex items-center gap-2 text-[12px] text-[#444] cursor-pointer">
                                    <input type="checkbox" checked={mergeSamples} onChange={(event) => setMergeSamples(event.target.checked)} className="w-3.5 h-3.5 accent-[#4a90d9]" />
                                    <span>{t('softwareRunMain.organizeMergeSamples')}</span>
                                </label>
                                <label className="flex items-center gap-2 text-[12px] text-[#444] cursor-pointer">
                                    <input type="checkbox" checked={mergeSteps} onChange={(event) => setMergeSteps(event.target.checked)} className="w-3.5 h-3.5 accent-[#4a90d9]" />
                                    <span>{t('softwareRunMain.organizeMergeSteps')}</span>
                                </label>
                                <label className={`flex items-center gap-2 text-[12px] cursor-pointer ${mergeSamples ? 'text-[#aaa]' : 'text-[#444]'}`}>
                                    <input type="checkbox" checked={useSampleNames && !mergeSamples} disabled={mergeSamples} onChange={(event) => setUseSampleNames(event.target.checked)} className="w-3.5 h-3.5 accent-[#4a90d9] disabled:opacity-40" />
                                    <span>{t('softwareRunMain.organizeUseSampleNames')}</span>
                                </label>
                                <label className="flex items-center gap-2 text-[12px] text-[#444] cursor-pointer">
                                    <input type="checkbox" checked={copyOnly} onChange={(event) => setCopyOnly(event.target.checked)} className="w-3.5 h-3.5 accent-[#4a90d9]" />
                                    <span>{t('softwareRunMain.organizeCopyOnly')}</span>
                                </label>
                                <div>
                                    <div className="mb-1 text-[11px] text-[#777]">{t('softwareRunMain.organizeConflictLabel')}</div>
                                    <select value={onConflict} onChange={(event) => setOnConflict(event.target.value)} className="w-full h-7 px-2 text-[11px] border border-[#d0d0d0] rounded bg-white outline-none focus:border-[#4a90d9]">
                                        <option value="rename">{t('softwareRunMain.organizeConflictRename')}</option>
                                        <option value="skip">{t('softwareRunMain.organizeConflictSkip')}</option>
                                        <option value="abort">{t('softwareRunMain.organizeConflictAbort')}</option>
                                    </select>
                                </div>
                            </div>
                        </div>
                        <div className="h-10 shrink-0 px-3 flex items-center justify-end gap-2 border-t border-[#e5e5e5] bg-[#fafafa]">
                            <button type="button" onClick={() => setMoveOpen(false)} className="h-7 px-3 text-[11px] rounded border border-[#d0d0d0] bg-white text-[#666] hover:bg-[#f2f2f2]">{t('common.cancel')}</button>
                            <button
                                type="button"
                                onClick={() => {
                                    void (async () => {
                                        if (!targetDir.trim()) {
                                            setError(t('softwareRunMain.organizeTargetRequired'));
                                            return;
                                        }
                                        const valid = await validateTarget(targetDir);
                                        if (!valid) return;
                                        setMoveOpen(false);
                                        void runAction('move', {
                                            targetDir: targetDir.trim(),
                                            mergeSamples,
                                            mergeSteps,
                                            useSampleNames,
                                            sampleNames: Object.fromEntries(sampleOptions.flatMap((sample) => {
                                                const dirName = relative(sample.path).split('/').pop();
                                                const name = getSampleName(sample);
                                                return [[dirName, name], [sample.label, name], [sample.key, name]];
                                            })),
                                            onConflict,
                                            copyOnly,
                                        });
                                    })();
                                }}
                                className="h-7 px-3 text-[11px] rounded bg-[#4a90d9] text-white hover:bg-[#3a7bc8]"
                            >{copyOnly ? t('softwareRunMain.organizeCopyAction') : t('softwareRunMain.organizeMoveAction')}</button>
                        </div>
                    </div>
                </div>
            )}

            {confirmAction && (
                <div className="absolute inset-0 z-[85] bg-black/30 flex items-center justify-center p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setConfirmAction(null); }}>
                    <div className="w-[min(420px,92%)] bg-white rounded-lg shadow-2xl border border-[#c8c8c8] flex flex-col overflow-hidden" onMouseDown={(event) => event.stopPropagation()}>
                        <div className="h-9 shrink-0 px-3 flex items-center bg-[#f4f4f4] border-b border-[#d8d8d8] text-[12px] font-semibold text-[#444]">
                            {confirmAction.action === 'keep' ? t('softwareRunMain.organizeKeepTitle') : t('softwareRunMain.organizeDeleteTitle')}
                        </div>
                        <div className="p-4 text-[12px] leading-6 text-[#555]">{confirmMessage}</div>
                        <div className="px-3 py-2 flex items-center justify-end gap-2 border-t border-[#e5e5e5] bg-[#fafafa]">
                            <button type="button" onClick={() => setConfirmAction(null)} className="h-7 px-3 text-[11px] rounded border border-[#d0d0d0] bg-white text-[#666] hover:bg-[#f2f2f2]">{t('common.cancel')}</button>
                            <button
                                type="button"
                                onClick={() => { void runAction(confirmAction.action); }}
                                className="h-7 px-3 text-[11px] rounded bg-[#d9534f] text-white hover:bg-[#c9302c]"
                            >{confirmAction.action === 'keep' ? t('softwareRunMain.organizeKeepAction') : t('softwareRunMain.organizeDeleteAction')}</button>
                        </div>
                    </div>
                </div>
            )}

            {sampleNameEditor && (
                <div className="absolute inset-0 z-[95] bg-black/25 flex items-center justify-center p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setSampleNameEditor(null); }}>
                    <div className="w-[min(380px,92%)] bg-white rounded-lg shadow-2xl border border-[#c8c8c8] flex flex-col overflow-hidden" onMouseDown={(event) => event.stopPropagation()}>
                        <div className="h-9 shrink-0 px-3 flex items-center bg-[#f4f4f4] border-b border-[#d8d8d8] text-[12px] font-semibold text-[#444]">{t('softwareRunMain.organizeSampleNameTitle')}</div>
                        <div className="p-3 flex flex-col gap-2">
                            <input
                                value={sampleNameEditor.value}
                                onChange={(event) => setSampleNameEditor((prev) => ({ ...prev, value: event.target.value }))}
                                className="w-full h-7 px-2 text-[11px] font-mono border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]"
                            />
                            <div className="text-[10px] text-[#888]">{t('softwareRunMain.organizeSampleNameCandidates')}</div>
                            <div className="flex flex-wrap gap-1">
                                {getCandidates(sampleNameEditor.sampleKey).map((candidate) => (
                                    <button
                                        key={candidate}
                                        type="button"
                                        onClick={() => setSampleNameEditor((prev) => ({ ...prev, value: candidate }))}
                                        className="px-1.5 py-0.5 text-[10px] rounded border border-[#cfe0f3] bg-[#f5f9ff] text-[#2f6fd0] hover:bg-[#e8f3ff]"
                                    >{candidate}</button>
                                ))}
                            </div>
                        </div>
                        <div className="h-10 shrink-0 px-3 flex items-center justify-end gap-2 border-t border-[#e5e5e5] bg-[#fafafa]">
                            <button type="button" onClick={() => setSampleNameEditor(null)} className="h-7 px-3 text-[11px] rounded border border-[#d0d0d0] bg-white text-[#666] hover:bg-[#f2f2f2]">{t('common.cancel')}</button>
                            <button
                                type="button"
                                onClick={() => {
                                    const value = String(sampleNameEditor.value || '').trim();
                                    setSampleName(sampleNameEditor.sampleKey, value);
                                    setSampleNameEditor(null);
                                }}
                                className="h-7 px-3 text-[11px] rounded bg-[#4a90d9] text-white hover:bg-[#3a7bc8]"
                            >{t('sharedUi.ok')}</button>
                        </div>
                    </div>
                </div>
            )}

            {pickerOpen && (
                <div className="absolute inset-0 z-[90] bg-black/35 flex items-center justify-center p-5" onMouseDown={(event) => { if (event.target === event.currentTarget) setPickerOpen(false); }}>
                    <div className="relative w-[min(620px,94%)] h-[min(520px,86%)] bg-white rounded-lg shadow-2xl border border-[#c8c8c8] flex flex-col overflow-hidden" onMouseDown={(event) => event.stopPropagation()}>
                        <div className="h-9 shrink-0 px-3 flex items-center justify-between bg-[#f4f4f4] border-b border-[#d8d8d8]">
                            <span className="text-[12px] font-semibold text-[#444]">{t('softwareRunMain.organizePickTitle')}</span>
                            <div className="flex items-center gap-1">
                                <button type="button" onClick={() => openPickerPrompt('create')} className="w-6 h-6 flex items-center justify-center rounded text-[#4a90d9] hover:bg-[#e0e0e0]" title={t('softwareRunMain.organizePickNewFolder')} aria-label={t('softwareRunMain.organizePickNewFolder')}>
                                    <svg viewBox="0 0 20 20" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 5.5h5l1.5 2H17v9H3z" /><path d="M10 10v4M8 12h4" /></svg>
                                </button>
                                <button type="button" onClick={() => { void goHome(); }} className="w-6 h-6 flex items-center justify-center rounded text-[#4a90d9] hover:bg-[#e0e0e0]" title={t('softwareRunMain.organizePickHome')} aria-label={t('softwareRunMain.organizePickHome')}>
                                    <svg viewBox="0 0 20 20" className="w-3.5 h-3.5" fill="currentColor" aria-hidden="true"><path d="M10 2.2 2 8.6V18h6v-5h4v5h6V8.6L10 2.2z" /></svg>
                                </button>
                                <button type="button" onClick={() => { void loadPickerDir(pickerPath, { history: false }); }} className="w-6 h-6 flex items-center justify-center rounded text-[#4a90d9] hover:bg-[#e0e0e0]" title={t('softwareRunMain.organizePickRefresh')} aria-label={t('softwareRunMain.organizePickRefresh')}>
                                    <svg viewBox="0 0 20 20" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M16 10a6 6 0 1 1-1.8-4.3" /><path d="M16 3v4h-4" /></svg>
                                </button>
                                <label className="h-6 px-1 flex items-center gap-1 text-[10px] text-[#666] cursor-pointer whitespace-nowrap" title={t('softwareRunMain.organizePickShowHidden')}>
                                    <input type="checkbox" checked={showHiddenDirs} onChange={(event) => setShowHiddenDirs(event.target.checked)} className="w-3 h-3 accent-[#4a90d9]" />
                                    <span>{t('softwareRunMain.organizePickShowHidden')}</span>
                                </label>
                                <label className="h-6 px-1 flex items-center gap-1 text-[10px] text-[#666] cursor-pointer whitespace-nowrap" title={t('softwareRunMain.organizePickShowFiles')}>
                                    <input type="checkbox" checked={showPickerFiles} onChange={(event) => setShowPickerFiles(event.target.checked)} className="w-3 h-3 accent-[#4a90d9]" />
                                    <span>{t('softwareRunMain.organizePickShowFiles')}</span>
                                </label>
                                <button type="button" onClick={() => { setPickerOpen(false); setPickerMenu(null); setPickerPrompt(null); setPickerConfirm(null); }} className="w-6 h-6 rounded text-[#666] hover:bg-[#e0e0e0]">×</button>
                            </div>
                        </div>
                        <div className="h-8 shrink-0 px-2 flex items-center gap-1.5 border-b border-[#eee] bg-white">
                            <button
                                type="button"
                                disabled={pickerHistory.length === 0}
                                onClick={goPickerBack}
                                className="h-6 px-2 text-[11px] rounded border border-[#d0d0d0] bg-white text-[#555] hover:bg-[#f2f2f2] disabled:opacity-40 flex items-center gap-1"
                                title={t('softwareRunMain.organizePickBack')}
                            >
                                <svg viewBox="0 0 20 20" className="w-3 h-3" fill="currentColor" aria-hidden="true"><path d="M9.4 4.2 3.6 10l5.8 5.8v-4.1h7.2V8.3H9.4V4.2z" /></svg>
                                {t('softwareRunMain.organizePickBack')}
                            </button>
                            <div className="min-w-0 flex-1 flex items-center gap-0.5 overflow-x-auto thin-scrollbar text-[10px]">
                                <button type="button" onClick={() => { void loadPickerDir('/'); }} className="shrink-0 px-1 rounded hover:bg-[#eef5ff] text-[#4a90d9]" title="/">/</button>
                                {pickerPath.split('/').filter(Boolean).map((part, index, list) => {
                                    const target = '/' + list.slice(0, index + 1).join('/');
                                    const last = index === list.length - 1;
                                    return (
                                        <span key={target} className="flex items-center shrink-0">
                                            <button type="button" onClick={() => { void loadPickerDir(target); }} className={`px-1 rounded hover:bg-[#eef5ff] ${last ? 'text-[#555] font-medium' : 'text-[#4a90d9]'}`} title={target}>{part}</button>
                                            {!last && <span className="text-[#ccc]">/</span>}
                                        </span>
                                    );
                                })}
                            </div>
                        </div>
                        <div
                            ref={pickerScrollRef}
                            onScroll={(event) => { pickerScrollByPath.current.set(pickerPath, event.currentTarget.scrollTop); }}
                            className="flex-1 min-h-0 overflow-y-auto thin-scrollbar"
                            onContextMenu={(event) => { event.preventDefault(); setPickerMenu({ x: event.clientX, y: event.clientY, entry: null }); }}
                        >
                            {pickerLoading ? (
                                <div className="p-3 text-[11px] text-[#999]">{t('softwareRunMain.organizePickLoading')}</div>
                            ) : pickerError ? (
                                <div className="p-3 text-[11px] text-[#b03030]">{pickerError}</div>
                            ) : visiblePickerEntries.length === 0 ? (
                                <div className="p-3 text-[11px] text-[#aaa]">{t('softwareRunMain.organizePickEmpty')}</div>
                            ) : visiblePickerEntries.map((dir) => (
                                <div
                                    key={dir.name}
                                    onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setPickerMenu({ x: event.clientX, y: event.clientY, entry: dir }); }}
                                    className="flex items-center border-b border-[#f5f5f5] hover:bg-[#f5f9ff]"
                                >
                                    <button
                                        type="button"
                                        onClick={() => { if (dir.isDirectory) void loadPickerDir(`${pickerPath.replace(/\/+$/, '')}/${dir.name}`); }}
                                        className="min-w-0 flex-1 text-left px-3 py-1.5 text-[11px] text-[#444] flex items-center gap-2"
                                        title={dir.isDirectory ? `${t('softwareRunMain.organizePickOpen')}: ${dir.name}` : dir.name}
                                    >
                                        <span className="w-4 shrink-0 text-center">{dir.isDirectory ? '📁' : '📄'}</span>
                                        <span className="min-w-0 truncate">{dir.name}</span>
                                    </button>
                                </div>
                            ))}
                        </div>
                        <div className="h-10 shrink-0 px-3 flex items-center justify-end gap-2 border-t border-[#e5e5e5] bg-[#fafafa]">
                            <button type="button" onClick={() => setPickerOpen(false)} className="h-7 px-3 text-[11px] rounded border border-[#d0d0d0] bg-white text-[#666] hover:bg-[#f2f2f2]">{t('common.cancel')}</button>
                            <button
                                type="button"
                                disabled={!pickerPath || pickerPath === root}
                                onClick={() => {
                                    const nextTarget = pickerPath === root
                                        ? ''
                                        : (pickerPath.startsWith(`${root}/`) ? pickerPath.slice(root.length + 1) : pickerPath);
                                    setTargetDir(nextTarget);
                                    setTargetCheck(null);
                                    setPickerOpen(false);
                                    setPickerMenu(null);
                                    if (nextTarget) void validateTarget(nextTarget);
                                }}
                                className="h-7 px-3 text-[11px] rounded bg-[#4a90d9] text-white hover:bg-[#3a7bc8] disabled:opacity-40"
                            >{t('softwareRunMain.organizePickChoose')}</button>
                        </div>
                        {pickerMenu && (
                            <div
                                className="fixed z-[300] w-[160px] bg-white border border-[#d0d0d0] rounded shadow-2xl py-0"
                                style={{ left: Math.min(pickerMenu.x, window.innerWidth - 170), top: Math.min(pickerMenu.y, window.innerHeight - 190) }}
                                onMouseDown={(event) => event.stopPropagation()}
                            >
                                <button type="button" onClick={() => openPickerPrompt('create')} className="w-full text-left px-3 py-1.5 text-[11px] text-[#555] hover:bg-[#f2f2f2]" title={t('softwareRunMain.organizePickNewFolder')}>{t('softwareRunMain.organizePickNewFolder')}</button>
                                {pickerMenu.entry?.isDirectory && (
                                    <button type="button" onClick={() => { const target = `${pickerPath.replace(/\/+$/, '')}/${pickerMenu.entry.name}`; setPickerMenu(null); void loadPickerDir(target); }} className="w-full text-left px-3 py-1.5 text-[11px] text-[#555] hover:bg-[#f2f2f2]" title={t('softwareRunMain.organizePickOpen')}>{t('softwareRunMain.organizePickOpen')}</button>
                                )}
                                {pickerMenu.entry && (
                                    <button type="button" onClick={() => openPickerPrompt('rename', pickerMenu.entry)} className="w-full text-left px-3 py-1.5 text-[11px] text-[#555] hover:bg-[#f2f2f2]" title={t('softwareRunMain.organizePickRename')}>{t('softwareRunMain.organizePickRename')}</button>
                                )}
                                {pickerMenu.entry && (
                                    <button type="button" onClick={() => { setPickerConfirm(pickerMenu.entry); setPickerMenu(null); }} className="w-full text-left px-3 py-1.5 text-[11px] text-[#b03030] hover:bg-[#fdf0ee]" title={t('softwareRunMain.organizePickDelete')}>{t('softwareRunMain.organizePickDelete')}</button>
                                )}
                                <button type="button" onClick={() => { setPickerMenu(null); void loadPickerDir(pickerPath); }} className="w-full text-left px-3 py-1.5 text-[11px] text-[#555] hover:bg-[#f2f2f2]" title={t('softwareRunMain.organizePickRefresh')}>{t('softwareRunMain.organizePickRefresh')}</button>
                            </div>
                        )}
                        {pickerPrompt && (
                            <div className="absolute inset-0 z-[320] bg-black/25 flex items-center justify-center p-4">
                                <div className="w-[min(360px,92%)] bg-white rounded-lg border border-[#d0d0d0] shadow-2xl">
                                    <div className="h-8 px-3 flex items-center text-[12px] font-semibold text-[#444] border-b border-[#eee]">{pickerPrompt.mode === 'rename' ? t('softwareRunMain.organizePickRenameTitle') : t('softwareRunMain.organizePickNewFolderTitle')}</div>
                                    <div className="p-3">
                                        <input autoFocus value={pickerPrompt.value} onChange={(event) => setPickerPrompt((prev) => ({ ...prev, value: event.target.value }))} onKeyDown={(event) => { if (event.key === 'Enter') void submitPickerPrompt(); if (event.key === 'Escape') setPickerPrompt(null); }} className="w-full h-7 px-2 text-[11px] border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]" />
                                    </div>
                                    <div className="h-10 px-3 flex items-center justify-end gap-2 border-t border-[#eee] bg-[#fafafa]">
                                        <button type="button" onClick={() => setPickerPrompt(null)} className="h-7 px-3 text-[11px] rounded border border-[#d0d0d0] bg-white text-[#666]">{t('common.cancel')}</button>
                                        <button type="button" disabled={pickerBusy} onClick={() => { void submitPickerPrompt(); }} className="h-7 px-3 text-[11px] rounded bg-[#4a90d9] text-white disabled:opacity-40">{t('softwareRunMain.organizePickConfirm')}</button>
                                    </div>
                                </div>
                            </div>
                        )}
                        {pickerConfirm && (
                            <div className="absolute inset-0 z-[320] bg-black/25 flex items-center justify-center p-4">
                                <div className="w-[min(380px,92%)] bg-white rounded-lg border border-[#d0d0d0] shadow-2xl">
                                    <div className="h-8 px-3 flex items-center text-[12px] font-semibold text-[#444] border-b border-[#eee]">{t('softwareRunMain.organizePickDeleteTitle')}</div>
                                    <div className="p-3 text-[11px] text-[#555]">{t('softwareRunMain.organizePickDeleteMessage', { name: pickerConfirm.name })}</div>
                                    <div className="h-10 px-3 flex items-center justify-end gap-2 border-t border-[#eee] bg-[#fafafa]">
                                        <button type="button" onClick={() => setPickerConfirm(null)} className="h-7 px-3 text-[11px] rounded border border-[#d0d0d0] bg-white text-[#666]">{t('common.cancel')}</button>
                                        <button type="button" disabled={pickerBusy} onClick={() => { void deletePickerEntry(); }} className="h-7 px-3 text-[11px] rounded bg-[#c0392b] text-white disabled:opacity-40">{t('softwareRunMain.organizePickDeleteConfirm')}</button>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
