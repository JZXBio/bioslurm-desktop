// src/components/MiddlePanel/CommandHistory/CommandHistoryItem.jsx
import React, { useState, memo } from 'react';
import {
    OPERATION_LABELS,
    OPERATION_ICONS,
    STATUS_LABELS,
    STATUS_COLORS,
    formatTimeWithTimezoneSync,
    formatDuration,
    formatSize,
} from '../../../services/commandHistory';
import { TerminalIcon } from '../../icons/system';
import { useTimezone } from '../../../hooks/useTimezone';
import { useToast } from './hooks/useToast';
import { useTranslation } from 'react-i18next';

const CMD_SEPARATOR = '@2j0z2x6fqq;';

const OPERATION_TKEY = {
    rename: 'fileContextMenu.rename',
    delete: 'fileContextMenu.delete',
    copy: 'fileContextMenu.copyAction',
    move: 'commandHistory.move',
    compress: 'fileContextMenu.compress',
    extract: 'fileContextMenu.extract',
    change_permission: 'commandHistory.changePermission',
    upload: 'commandHistory.upload',
    download: 'fileContextMenu.download',
    new_folder: 'fileContextMenu.newFolder',
    new_file: 'fileContextMenu.newFile',
};

const STATUS_TKEY = {
    pending: 'commandHistory.pending',
    running: 'commandHistory.running',
    success: 'commandHistory.success',
    failed: 'commandHistory.failed',
    cancelled: 'commandHistory.cancelled',
    partial: 'commandHistory.partial',
};

function dispatchEvent(name, detail) {
    window.dispatchEvent(new CustomEvent(name, { detail }));
}

async function copyText(text) {
    const value = String(text || '');
    if (!value) return false;
    try {
        if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(value);
            return true;
        }
    } catch { /* fallback below */ }
    try {
        const area = document.createElement('textarea');
        area.value = value;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        const copied = document.execCommand('copy');
        document.body.removeChild(area);
        return copied;
    } catch {
        return false;
    }
}

function parentPath(value) {
    const text = String(value || '').replace(/\/+$/, '');
    const index = text.lastIndexOf('/');
    return index > 0 ? text.slice(0, index) : '/';
}

function HistoryAction({ label, disabled = false, onClick }) {
    return (
        <button
            type="button"
            disabled={disabled}
            onClick={(event) => {
                event.stopPropagation();
                onClick?.();
            }}
            className="text-xs text-[#2c3e6b] hover:text-[#1a2a4a] hover:underline disabled:text-[#b8b8b8] disabled:no-underline disabled:cursor-default"
        >
            {label}
        </button>
    );
}

function CommandHistoryItem({ record }) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    // 🔥 订阅时区
    const tz = useTimezone();
    const isH1 = record.__kind === 'h1';

    const handleHeaderClick = (e) => {
        const t = e.target;
        if (t instanceof Element) {
            if (t.closest('button') || t.closest('a')) return;
        }
        setExpanded((v) => !v);
    };

    return (
        <div
            className={`bg-white rounded-lg border transition-all duration-200 ${
                expanded
                    ? 'border-[#4a90d9] shadow-md'
                    : 'border-[#e0e0e0] hover:shadow-md'
            }`}
        >
            <div className="p-3">
                {/* 🔥 头部：可点击展开/收起 */}
                <div
                    className="flex items-start justify-between gap-2 cursor-pointer select-none"
                    onClick={handleHeaderClick}
                    title={expanded ? t('commandHistory.collapse') : t('commandHistory.expand')}
                >
                    <div className="flex items-start gap-2 flex-1 min-w-0">
                        {isH1 ? <H1Head record={record} /> : <H2Head record={record} />}
                    </div>

                    <div className="flex items-center gap-2 flex-shrink-0 ml-2">
                        {isH1 && <StatusBadge status={record.status} />}
                        <span className="text-xs text-[#888888] whitespace-nowrap">
                            {formatTimeWithTimezoneSync(record.created_at, tz)}
                        </span>

                        {/* 🔥 小三角指示器（可选） */}
                        <svg
                            viewBox="0 0 16 16"
                            className={`w-3 h-3 text-[#888888] transition-transform duration-200 ${
                                expanded ? 'rotate-90' : ''
                            }`}
                            fill="currentColor"
                        >
                            <path d="M6 4l4 4-4 4V4z" />
                        </svg>
                    </div>
                </div>

                {/* 🔥 详情：用 grid-template-rows 动画 */}
                <div
                    className="grid transition-[grid-template-rows] duration-200 ease-out"
                    style={{
                        gridTemplateRows: expanded ? '1fr' : '0fr',
                    }}
                >
                    <div className="overflow-hidden">
                        <DetailPanel record={record} isH1={isH1} tz={tz} />
                    </div>
                </div>
            </div>
        </div>
    );
}

// ============================================================
// history1 头部
// ============================================================
function H1Head({ record }) {
    const { t } = useTranslation();
    const icon = OPERATION_ICONS[record.operation_type] || '📄';
    const label = OPERATION_TKEY[record.operation_type] ? t(OPERATION_TKEY[record.operation_type]) : record.operation_type;

    return (
        <>
            <span className="text-xl flex-shrink-0">{icon}</span>
            <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-medium text-[#333333]">
                        {label}
                    </span>
                    <span className="text-xs text-[#888888]">
                        {record.operation_name}
                    </span>
                    <span className="text-[10px] text-[#4a90d9] bg-[#e8f0fe] px-1.5 rounded">
                        {t('commandHistory.fileOp')}
                    </span>
                </div>
                <div className="flex items-center gap-2 text-xs text-[#888888] mt-0.5 flex-wrap">
                    {record.source_path && (
                        <button
                            type="button"
                            onClick={(event) => {
                                event.stopPropagation();
                                dispatchEvent('bioslurm-open-new-filemanager', {
                                    cwd: parentPath(record.source_path),
                                });
                            }}
                            className="truncate max-w-[280px] text-left hover:text-[#1a2a4a] hover:underline"
                            title={t('commandHistory.openInFM', { path: parentPath(record.source_path) })}
                        >
                            📁 {record.source_path}
                        </button>
                    )}
                    {record.target_path && (
                        <button
                            type="button"
                            onClick={(event) => {
                                event.stopPropagation();
                                dispatchEvent('bioslurm-open-new-filemanager', {
                                    cwd: parentPath(record.target_path),
                                });
                            }}
                            className="truncate max-w-[280px] text-left hover:text-[#1a2a4a] hover:underline"
                            title={t('commandHistory.openInFM', { path: parentPath(record.target_path) })}
                        >
                            → {record.target_path}
                        </button>
                    )}
                </div>
            </div>
        </>
    );
}

// ============================================================
// history2 头部
// ============================================================
function H2Head({ record }) {
    const { t } = useTranslation();
    const exitCode = record.exit_code;
    const exitOk = exitCode === 0 || exitCode === null || exitCode === undefined;
    const exitColor = exitOk ? 'text-green-600' : 'text-red-600';
    const exitText = exitCode === null || exitCode === undefined
        ? '—'
        : exitCode;

    const displayId = record.display_id || record.terminal_id;

    return (
        <>
            <span className="w-6 h-6 flex items-center justify-center flex-shrink-0">
                <TerminalIcon className="w-5 h-5" />
            </span>

            <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-mono text-[#1a1a1a] break-all">
                        {record.command || t('commandHistory.emptyCommand')}
                    </span>
                    {displayId && (
                        <span className="text-[10px] text-[#666666] bg-[#f0f0f0] px-1.5 rounded flex-shrink-0">
                            {t('commandHistory.terminal', { id: displayId })}
                        </span>
                    )}
                </div>
                <div className="flex items-center gap-3 text-xs text-[#888888] mt-0.5 flex-wrap">
                    {record.cwd && (
                        <button
                            type="button"
                            onClick={(event) => {
                                event.stopPropagation();
                                dispatchEvent('bioslurm-open-new-filemanager', { cwd: record.cwd });
                            }}
                            className="truncate max-w-[280px] text-left hover:text-[#1a2a4a] hover:underline"
                            title={t('commandHistory.openInFM', { path: record.cwd })}
                        >
                            📂 {record.cwd}
                        </button>
                    )}
                    <span className={`flex-shrink-0 ${exitColor}`}>
                        exit {exitText}
                    </span>
                </div>
            </div>
        </>
    );
}

// ============================================================
// 状态徽标
// ============================================================
function StatusBadge({ status }) {
    const { t } = useTranslation();
    if (!status) return null;
    const color = STATUS_COLORS[status] || 'text-gray-400';
    const label = STATUS_TKEY[status] ? t(STATUS_TKEY[status]) : status;
    return <span className={`text-xs whitespace-nowrap ${color}`}>{label}</span>;
}

// ============================================================
// 展开详情
// ============================================================
function DetailPanel({ record, isH1, tz }) {
    const { t } = useTranslation();
    const toast = useToast();
    const rows = [];

    if (isH1) {
        rows.push({ label: t('commandHistory.op'), isActions: true });
        if (record.file_count) {
            rows.push({ label: t('commandHistory.fileCount'), value: record.file_count });
        }
        if (record.total_size) {
            rows.push({ label: t('commandHistory.totalSize'), value: formatSize(record.total_size) });
        }
        if (record.duration_ms) {
            rows.push({ label: t('commandHistory.duration'), value: formatDuration(record.duration_ms) });
        }
        if (record.pid) {
            rows.push({ label: 'PID', value: record.pid, mono: true });
        }
        if (record.started_at) {
            rows.push({
                label: t('commandHistory.start'),
                value: formatTimeWithTimezoneSync(record.started_at, tz),
            });
        }
        if (record.completed_at) {
            rows.push({
                label: t('commandHistory.end'),
                value: formatTimeWithTimezoneSync(record.completed_at, tz),
            });
        }
        if (record.message) {
            rows.push({
                label: t('commandHistory.message'),
                value: record.message,
                selectable: true,
                multiline: true,
            });
        }
        if (record.error) {
            rows.push({
                label: t('commandHistory.error'),
                value: record.error,
                danger: true,
                selectable: true,
                multiline: true,
            });
        }
        if (record.command) {
            const cmdList = String(record.command)
                .split(CMD_SEPARATOR)
                .map((s) => s.trim())
                .filter(Boolean);

            if (cmdList.length > 0) {
                rows.push({
                    label: t('commandHistory.command'),
                    isCommandList: true,
                    cmdList,
                });
            }
        }
    } else {
        // ============================================================
        // 🔥 h2（终端命令）：操作 / 耗时 / 开始 / 结束 / 命令
        // ============================================================
        rows.push({ label: t('commandHistory.op'), isActions: true });
        if (record.duration_ms) {
            rows.push({ label: t('commandHistory.duration'), value: formatDuration(record.duration_ms) });
        }
        if (record.started_at) {
            rows.push({
                label: t('commandHistory.start'),
                value: formatTimeWithTimezoneSync(record.started_at, tz),
            });
        }
        if (record.finished_at) {
            rows.push({
                label: t('commandHistory.endShort'),
                value: formatTimeWithTimezoneSync(record.finished_at, tz),
            });
        }

        // 🔥 新增：命令栏，鼠标可选中复制
        if (record.command) {
            const cmd = String(record.command).trim();
            if (cmd) {
                rows.push({
                    label: t('commandHistory.command'),
                    isCommandList: true,
                    cmdList: [cmd],
                });
            }
        }
    }

    const actionCwd = isH1
        ? parentPath(record.source_path || record.target_path)
        : record.cwd;
    const handleCopyCommand = async () => {
        if (await copyText(record.command)) toast.success(t('commandHistory.copied'));
    };

    if (rows.length === 0) {
        return null;
    }

    return (
        <div className="mt-3 pt-3 border-t border-[#e8e8e8] space-y-1.5 text-sm">
            {rows.map((r, i) => (
                <div key={i} className="flex items-start gap-2">
                    <span className="text-[#888888] w-20 flex-shrink-0 text-xs pt-0.5">
                        {r.label}
                    </span>

                    {r.isCommandList ? (
                        <div className="flex-1 min-w-0 space-y-1">
                            {r.cmdList.map((cmd, idx) => (
                                <div
                                    key={idx}
                                    className="select-text text-xs font-mono text-[#555555]
                                               bg-[#f7f7f7] border border-[#ececec] rounded
                                               px-2 py-1 break-all whitespace-pre-wrap
                                               cursor-text"
                                >
                                    {cmd}
                                </div>
                            ))}
                        </div>
                    ) : r.isActions ? (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
                            <HistoryAction
                                label={t('commandHistory.copyCommand')}
                                disabled={!record.command}
                                onClick={handleCopyCommand}
                            />
                            <HistoryAction
                                label={t('commandHistory.openDir')}
                                disabled={!actionCwd}
                                onClick={() => dispatchEvent('bioslurm-open-new-filemanager', { cwd: actionCwd })}
                            />
                            <HistoryAction
                                label={t('commandHistory.rerun')}
                                disabled={!record.command}
                                onClick={() => dispatchEvent('bioslurm-open-terminal', {
                                    cwd: actionCwd,
                                    command: record.command,
                                    execute: true,
                                })}
                            />
                            <HistoryAction
                                label={t('commandHistory.copyToTerminal')}
                                disabled={!record.command}
                                onClick={() => dispatchEvent('bioslurm-open-terminal', {
                                    cwd: actionCwd,
                                    command: record.command,
                                    execute: false,
                                })}
                            />
                        </div>
                    ) : (
                        <span
                            className={`flex-1 min-w-0 text-xs ${
                                r.danger
                                    ? 'text-red-500'
                                    : 'text-[#555555]'
                            } ${
                                r.mono ? 'font-mono' : ''
                            } ${
                                r.multiline
                                    ? 'whitespace-pre-wrap break-all select-text'
                                    : 'truncate'
                            } ${
                                r.selectable ? 'select-text' : ''
                            }`}
                            title={
                                r.multiline
                                    ? undefined
                                    : (typeof r.value === 'string' ? r.value : '')
                            }
                        >
                            {r.value}
                        </span>
                    )}
                </div>
            ))}
        </div>
    );
}

// ============================================================
// 🔥 React.memo 自定义比较
//   只有真正影响显示的字段变化时才重渲染
// ============================================================
export default memo(CommandHistoryItem, (prevProps, nextProps) => {
    const pr = prevProps.record;
    const nr = nextProps.record;

    // 引用相同 → 直接跳过
    if (pr === nr) return true;

    // record 变了，逐字段比较
    if (pr?.id !== nr?.id) return false;
    if (pr?.__kind !== nr?.__kind) return false;
    if (pr?.status !== nr?.status) return false;
    if (pr?.command !== nr?.command) return false;
    if (pr?.message !== nr?.message) return false;
    if (pr?.error !== nr?.error) return false;
    if (pr?.exit_code !== nr?.exit_code) return false;
    if (pr?.updated_at !== nr?.updated_at) return false;

    // h1 专属字段
    if (pr?.operation_type !== nr?.operation_type) return false;
    if (pr?.operation_name !== nr?.operation_name) return false;
    if (pr?.source_path !== nr?.source_path) return false;
    if (pr?.target_path !== nr?.target_path) return false;

    // h2 专属字段
    if (pr?.cwd !== nr?.cwd) return false;
    if (pr?.display_id !== nr?.display_id) return false;
    if (pr?.terminal_id !== nr?.terminal_id) return false;

    // 时间字段（用于展示）
    if (pr?.created_at !== nr?.created_at) return false;
    if (pr?.started_at !== nr?.started_at) return false;
    if (pr?.finished_at !== nr?.finished_at) return false;
    if (pr?.completed_at !== nr?.completed_at) return false;
    if (pr?.duration_ms !== nr?.duration_ms) return false;

    // 数字字段
    if (pr?.file_count !== nr?.file_count) return false;
    if (pr?.total_size !== nr?.total_size) return false;
    if (pr?.pid !== nr?.pid) return false;

    // 都一样 → 跳过渲染
    return true;
});