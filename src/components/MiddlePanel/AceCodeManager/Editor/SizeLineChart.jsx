// src/components/MiddlePanel/AceCodeManager/Editor/SizeLineChart.jsx
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../../../i18n';

const SOURCE_COLOR = {
    initial: '#6a4ca8',        // 紫
    save: '#2d6a9e',           // 蓝
    'pre-restore': '#c47a2a',  // 橙
    restore: '#2d7a2d',        // 绿（恢复）
};

const SOURCE_LABEL = {
    initial: i18n.t('codeManagerChrome.initialVersion'),
    save: i18n.t('codeManagerChrome.saveVersion'),
    'pre-restore': i18n.t('codeManagerChrome.preRestore'),
    restore: i18n.t('codeManagerChrome.restoreVersion'),
};

/**
 * 纯 SVG 折线图 + 竖列 bin
 * records: [{ id, hash, size, source, created_at }] —— 已按时间倒序（最新在前）
 *
 * - 折线真正穿过每个点（坐标共用 xAt/yAt + padding 偏移）
 * - 每个点一个透明竖列 bin，负责 hover / click 命中
 * - hoveredId      ：外部 hover 联动
 * - activeId       ：鼠标按下期间
 * - highlightHash  ：同 hash 的多个点一起高亮（淡黄）
 * - onHoverPoint(record|null) / onSelectPoint(record, 'down'|'up')
 */
function SizeLineChart({
    records,
    width = 280,
    height = 220,
    onHoverPoint,
    onSelectPoint,
    hoveredId,
    activeId,
    highlightHash,
}) {
    const { t } = useTranslation();
    const [localHoverIdx, setLocalHoverIdx] = useState(-1);

    // 数据：按时间正序（旧 → 新）
    const points = useMemo(() => {
        if (!records || records.length === 0) return [];
        // 🔥 records 已是正序（旧→新），直接用
        return records.map((r, i) => ({
            idx: i,
            id: r.id,
            hash: r.hash,
            size: r.size || 0,
            source: r.source || 'save',
            created_at: r.created_at,
            raw: r,
        }));
    }, [records]);

    const padding = { top: 16, right: 16, bottom: 28, left: 56 };
    const innerW = width - padding.left - padding.right;
    const innerH = height - padding.top - padding.bottom;

    // Y 轴范围：只取数据 min/max，上下各留 8% 边距
    const { maxSize, minSize, xAt, yAt } = useMemo(() => {
        if (points.length === 0) {
            return { maxSize: 1, minSize: 0, xAt: () => 0, yAt: () => 0 };
        }

        const sizes = points.map((p) => p.size);
        let dataMax = Math.max(...sizes);
        let dataMin = Math.min(...sizes);

        if (dataMax === dataMin) {
            const v = dataMax;
            if (v === 0) {
                dataMax = 1;
                dataMin = 0;
            } else {
                dataMax = v * 1.1;
                dataMin = v * 0.9;
            }
        } else {
            const span = dataMax - dataMin;
            const pad = span * 0.08;
            dataMax = dataMax + pad;
            dataMin = Math.max(0, dataMin - pad);
        }

        const range = Math.max(1, dataMax - dataMin);
        const n = points.length;
        const xAt = (i) => (n === 1 ? innerW / 2 : (i / (n - 1)) * innerW);
        const yAt = (v) => innerH - ((v - dataMin) / range) * innerH;

        return { maxSize: dataMax, minSize: dataMin, xAt, yAt };
    }, [points, innerW, innerH]);

    // Y 轴刻度：4 档
    const yTicks = useMemo(() => {
        if (points.length === 0) return [];
        const range = Math.max(1, maxSize - minSize);
        const step = range / 3;
        return [0, 1, 2, 3].map((i) => {
            const v = minSize + step * i;
            return { v, y: yAt(v) };
        });
    }, [points, maxSize, minSize, yAt]);

    const formatSize = (bytes) => {
        if (!bytes || bytes <= 0) return '0 B';
        if (bytes < 1024) return `${Math.round(bytes)} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
    };

    // 🔥 折线坐标加 padding 偏移，与点重合
    const polyline = points
        .map((p) => `${padding.left + xAt(p.idx)},${padding.top + yAt(p.size)}`)
        .join(' ');

    // 每个点的 bin 半宽
    const binHalf = useMemo(() => {
        if (points.length <= 1) return innerW / 2;
        return innerW / (points.length - 1) / 2;
    }, [points.length, innerW]);

    if (points.length === 0) {
        return (
            <div
                className="flex items-center justify-center text-xs text-[#888888]"
                style={{ width, height }}
            >
                {t('codeManagerChrome.noData')}
            </div>
        );
    }

    // 外部 hoveredId 对应的点索引
    const externalHoverIdx = hoveredId
        ? points.findIndex((p) => p.id === hoveredId)
        : -1;

    // 当前高亮索引：优先外部 hover，其次本地 hover
    const hoverIdx = externalHoverIdx >= 0 ? externalHoverIdx : localHoverIdx;

    const activeIdx = activeId
        ? points.findIndex((p) => p.id === activeId)
        : -1;

    return (
        <svg
            width={width}
            height={height}
            className="select-none"
            onMouseLeave={() => {
                setLocalHoverIdx(-1);
                onHoverPoint?.(null);
            }}
        >
            {/* 网格横线 + Y 轴标签 */}
            {yTicks.map((t, i) => (
                <g key={i}>
                    <line
                        x1={padding.left}
                        y1={padding.top + t.y}
                        x2={padding.left + innerW}
                        y2={padding.top + t.y}
                        stroke="#e0e0e0"
                        strokeWidth="1"
                        strokeDasharray="3 3"
                    />
                    <text
                        x={padding.left - 6}
                        y={padding.top + t.y + 3}
                        textAnchor="end"
                        fontSize="9"
                        fill="#999999"
                    >
                        {formatSize(t.v)}
                    </text>
                </g>
            ))}

            {/* 竖列 bin */}
            {points.map((p) => {
                const cx = padding.left + xAt(p.idx);
                const bx = Math.max(padding.left, cx - binHalf);
                const bw = Math.min(padding.left + innerW, cx + binHalf) - bx;

                const isHover = hoverIdx === p.idx;
                const isActive = activeIdx === p.idx;
                const isHighlight = !!highlightHash && p.hash === highlightHash;

                let fill = 'transparent';
                let opacity = 0;
                if (isActive) {
                    fill = '#4a90d9';
                    opacity = 0.18;
                } else if (isHover) {
                    fill = '#4a90d9';
                    opacity = 0.08;
                } else if (isHighlight) {
                    fill = '#e6c34a';
                    opacity = 0.12;
                }

                return (
                    <rect
                        key={`bin_${p.id}`}
                        x={bx}
                        y={padding.top}
                        width={Math.max(1, bw)}
                        height={innerH}
                        fill={fill}
                        opacity={opacity}
                        style={{ cursor: 'pointer' }}
                        onMouseEnter={() => {
                            setLocalHoverIdx(p.idx);
                            onHoverPoint?.(p.raw);
                        }}
                        onMouseDown={(e) => {
                            e.preventDefault();
                            onSelectPoint?.(p.raw, 'down');
                        }}
                        onMouseUp={() => {
                            onSelectPoint?.(p.raw, 'up');
                        }}
                    />
                );
            })}

            {/* 折线（穿点） */}
            <polyline
                points={polyline}
                fill="none"
                stroke="#4a90d9"
                strokeWidth="1.5"
                strokeLinejoin="round"
                strokeLinecap="round"
                pointerEvents="none"
            />

            {/* 数据点 */}
            {points.map((p) => {
                const cx = padding.left + xAt(p.idx);
                const cy = padding.top + yAt(p.size);
                const isHover = hoverIdx === p.idx;
                const isActive = activeIdx === p.idx;
                const isHighlight = !!highlightHash && p.hash === highlightHash;
                const color = SOURCE_COLOR[p.source] || '#4a90d9';

                const r = isActive ? 5.5 : (isHover || isHighlight) ? 4.5 : 3;

                return (
                    <circle
                        key={`dot_${p.id}`}
                        cx={cx}
                        cy={cy}
                        r={r}
                        fill={color}
                        stroke={isHighlight ? '#e6c34a' : '#ffffff'}
                        strokeWidth={isHighlight ? 2 : 1.5}
                        pointerEvents="none"
                    />
                );
            })}

            {/* X 轴标签 */}
            <text x={padding.left} y={height - 8} textAnchor="start" fontSize="9" fill="#999999">
                {i18n.t('finalUi.earliest')}
            </text>
            <text x={padding.left + innerW} y={height - 8} textAnchor="end" fontSize="9" fill="#999999">
                {i18n.t('finalUi.latest')}
            </text>

            {/* hover tooltip */}
            {hoverIdx >= 0 && (() => {
                const p = points[hoverIdx];
                const cx = padding.left + xAt(p.idx);
                const cy = padding.top + yAt(p.size);

                const tw = 130;
                const th = 46;
                let tx = cx + 8;
                let ty = cy - th / 2;
                if (tx + tw > width - 4) tx = cx - tw - 8;
                if (ty < 4) ty = 4;
                if (ty + th > height - 4) ty = height - th - 4;

                return (
                    <g pointerEvents="none">
                        <line
                            x1={cx}
                            y1={padding.top}
                            x2={cx}
                            y2={padding.top + innerH}
                            stroke="#4a90d9"
                            strokeWidth="1"
                            strokeDasharray="2 2"
                            opacity="0.5"
                        />
                        <rect
                            x={tx}
                            y={ty}
                            width={tw}
                            height={th}
                            rx="4"
                            fill="#2d2d30"
                            stroke="#3d3d3d"
                            strokeWidth="1"
                            opacity="0.98"
                        />
                        <text x={tx + 8} y={ty + 15} fontSize="10" fill="#d0d0d0">
                            {SOURCE_LABEL[p.source] || p.source}
                        </text>
                        <text x={tx + 8} y={ty + 29} fontSize="10" fill="#4a90d9" fontWeight="600">
                            {formatSize(p.size)}
                        </text>
                        <text x={tx + 8} y={ty + 41} fontSize="9" fill="#888888">
                            {p.created_at ? new Date(p.created_at).toLocaleString('zh-CN', {
                                month: '2-digit', day: '2-digit',
                                hour: '2-digit', minute: '2-digit',
                            }) : ''}
                        </text>
                    </g>
                );
            })()}
        </svg>
    );
}

export { SOURCE_COLOR, SOURCE_LABEL };
export default SizeLineChart;