// src/components/MiddlePanel/FileViewer/DelimitedTableView.jsx
//
// Auto-detects common text table delimiters and renders the aligned grid.
// Read-only: switch back to text/edit mode to change the raw content.
// Rows are virtualized with fixed heights/column widths so large tables stay
// responsive; the text editor remains mounted (suspended) underneath the table
// overlay in FileViewerContent so switching modes is lossless.
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DELIMITER_LABELS, detectDelimitedTable, MAX_TABLE_ROWS } from './delimitedTable';

const NUMERIC_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?%?$/;
const ROW_HEIGHT = 28;
const OVERSCAN = 8;
const FALLBACK_VIEWPORT_HEIGHT = 480;
const CONTENT_PAGE_ROWS = 100;
const EMPTY_COLUMN_WIDTH = 36;

const DelimitedTableView = memo(function DelimitedTableView({
    text,
    startLineNo = 1,
    table: tableProp = null,
    delimiter = 'auto',
    onDelimiterChange,
    searchMatches = [],
    activeMatchIndex = -1,
}) {
    const { t } = useTranslation();
    const scrollRef = useRef(null);
    const pendingSearchScrollRef = useRef(false);
    const [headerRow, setHeaderRow] = useState(true);
    const [scrollTop, setScrollTop] = useState(0);
    const [viewportHeight, setViewportHeight] = useState(FALLBACK_VIEWPORT_HEIGHT);

    const table = useMemo(
        () => tableProp || detectDelimitedTable(text, startLineNo, delimiter),
        [tableProp, text, startLineNo, delimiter]
    );
    const headerActive = headerRow && table.rows.length > 1;
    const dataStartIndex = headerActive ? 1 : 0;
    const headerHeight = headerActive ? ROW_HEIGHT : 0;

    const numericColumns = useMemo(() => {
        const result = [];
        for (let col = 0; col < table.columns; col += 1) {
            let nonEmpty = 0;
            let numericCount = 0;
            for (let rowIndex = dataStartIndex; rowIndex < table.rows.length; rowIndex += 1) {
                const value = table.rows[rowIndex].cells[col];
                if (!value) continue;
                nonEmpty += 1;
                if (NUMERIC_RE.test(value)) numericCount += 1;
            }
            result.push(nonEmpty > 0 && numericCount >= Math.ceil(nonEmpty * 0.6));
        }
        return result;
    }, [table, dataStartIndex]);

    const rowNumberWidth = useMemo(() => {
        let maxLineNo = startLineNo;
        for (const row of table.rows) {
            if (row.lineNo > maxLineNo) maxLineNo = row.lineNo;
        }
        return Math.max(44, String(maxLineNo).length * 8 + 20);
    }, [table, startLineNo]);

    const bodyRows = useMemo(
        () => (headerActive ? table.rows.slice(1) : table.rows),
        [table, headerActive]
    );
    const totalBody = bodyRows.length;
    const startIndex = Math.min(
        totalBody,
        Math.max(0, Math.floor((scrollTop - headerHeight) / ROW_HEIGHT) - OVERSCAN)
    );
    const endIndex = Math.max(
        startIndex,
        Math.min(totalBody, Math.ceil((scrollTop + viewportHeight - headerHeight) / ROW_HEIGHT) + OVERSCAN)
    );
    const visibleRows = bodyRows.slice(startIndex, endIndex);
    const topSpacer = startIndex * ROW_HEIGHT;
    const bottomSpacer = Math.max(0, (totalBody - endIndex) * ROW_HEIGHT);

    // Only size columns from the current content page (100 rows) plus the
    // sticky header. A long value elsewhere in the file must not make an
    // empty column on this page unnecessarily wide; columns that stay empty
    // on the current page collapse to a narrow placeholder width.
    const widthPageStart = Math.floor(startIndex / CONTENT_PAGE_ROWS) * CONTENT_PAGE_ROWS;
    const columnWidths = useMemo(() => {
        const widths = [];
        const bodyStartTable = dataStartIndex + widthPageStart;
        const bodyEndTable = Math.min(table.rows.length, bodyStartTable + CONTENT_PAGE_ROWS);
        for (let col = 0; col < table.columns; col += 1) {
            let maxLength = 0;
            if (headerActive) {
                maxLength = (table.rows[0]?.cells[col] || '').length;
            }
            for (let rowIndex = bodyStartTable; rowIndex < bodyEndTable; rowIndex += 1) {
                const len = (table.rows[rowIndex].cells[col] || '').length;
                if (len > maxLength) maxLength = len;
            }
            if (maxLength === 0) widths.push(EMPTY_COLUMN_WIDTH);
            else widths.push(Math.round(Math.min(600, Math.max(64, maxLength * 7.4 + 24))));
        }
        return widths;
    }, [table, headerActive, dataStartIndex, widthPageStart]);

    const totalWidth = useMemo(
        () => rowNumberWidth + columnWidths.reduce((sum, width) => sum + width, 0),
        [rowNumberWidth, columnWidths]
    );

    const matchesByCell = useMemo(() => {
        const map = new Map();
        for (const match of searchMatches || []) {
            const key = `${match.rowIndex}:${match.colIndex}`;
            const list = map.get(key);
            if (list) list.push(match);
            else map.set(key, [match]);
        }
        return map;
    }, [searchMatches]);

    const renderCellContent = (rowIndex, colIndex, cell) => {
        const matches = matchesByCell.get(`${rowIndex}:${colIndex}`);
        if (!matches || matches.length === 0) return cell;
        const parts = [];
        let cursor = 0;
        for (const match of matches) {
            if (match.start > cursor) parts.push(cell.slice(cursor, match.start));
            const isActive = match.index === activeMatchIndex;
            parts.push(
                <mark
                    key={match.index}
                    data-search-match-active={isActive ? 'true' : undefined}
                    className={isActive
                        ? 'bg-[#ffb74d] text-[#1a1a1a] rounded-[2px]'
                        : 'bg-[#ffe58f] text-[#1a1a1a] rounded-[2px]'}
                >
                    {cell.slice(match.start, match.end)}
                </mark>
            );
            cursor = match.end;
        }
        if (cursor < cell.length) parts.push(cell.slice(cursor));
        return parts;
    };

    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return undefined;
        const update = () => setViewportHeight(el.clientHeight || FALLBACK_VIEWPORT_HEIGHT);
        update();
        let observer = null;
        if (typeof ResizeObserver !== 'undefined') {
            observer = new ResizeObserver(update);
            observer.observe(el);
        }
        window.addEventListener('resize', update);
        return () => {
            if (observer) observer.disconnect();
            window.removeEventListener('resize', update);
        };
    }, []);

    // Changing the alignment starts the new table from the top so the first
    // rows are immediately comparable.
    useEffect(() => {
        setScrollTop(0);
        pendingSearchScrollRef.current = false;
        if (scrollRef.current) scrollRef.current.scrollTop = 0;
    }, [delimiter]);

    // Bring the active match row into the virtualized viewport first.
    useEffect(() => {
        if (activeMatchIndex < 0 || !searchMatches || searchMatches.length === 0) {
            pendingSearchScrollRef.current = false;
            return;
        }
        const root = scrollRef.current;
        const match = searchMatches[activeMatchIndex];
        if (!root || !match) return;
        const bodyIndex = match.rowIndex - dataStartIndex;
        const rootHeight = root.clientHeight || viewportHeight;
        if (bodyIndex >= 0) {
            const rowTop = headerHeight + bodyIndex * ROW_HEIGHT;
            const viewTop = root.scrollTop + headerHeight;
            const viewBottom = root.scrollTop + rootHeight;
            if (rowTop < viewTop || rowTop + ROW_HEIGHT > viewBottom) {
                const nextTop = Math.max(0, rowTop - Math.max(headerHeight, (rootHeight - ROW_HEIGHT) / 2));
                root.scrollTop = nextTop;
                setScrollTop(nextTop);
            }
        }
        pendingSearchScrollRef.current = true;
    }, [activeMatchIndex, searchMatches, dataStartIndex, headerHeight, viewportHeight]);

    // Once the active row is rendered, scroll horizontally so the highlighted
    // cell is visible inside the wide table.
    useEffect(() => {
        if (!pendingSearchScrollRef.current) return;
        const root = scrollRef.current;
        if (!root) return;
        const active = root.querySelector('[data-search-match-active="true"]');
        if (!active) return;
        pendingSearchScrollRef.current = false;
        const rootRect = root.getBoundingClientRect();
        const rect = active.getBoundingClientRect();
        if (
            rect.left < rootRect.left + rowNumberWidth + 8
            || rect.right > rootRect.right - 8
        ) {
            active.scrollIntoView({ block: 'nearest', inline: 'center' });
        }
    }, [scrollTop, activeMatchIndex, searchMatches, rowNumberWidth]);

    const cellBase = 'h-7 px-2.5 py-0 align-middle border-b border-r border-[#e7e7e7] leading-5 whitespace-nowrap overflow-hidden text-ellipsis';
    const cellClass = (col) => `${cellBase} ${numericColumns[col] ? 'text-right tabular-nums' : 'text-left'}`;
    const renderBodyRow = (row, visibleIndex) => {
        const rowIndex = dataStartIndex + startIndex + visibleIndex;
        return (
            <tr key={row.lineNo} data-line-no={row.lineNo} className="group hover:bg-[#f5f9ff]">
                <td
                    className="sticky left-0 z-[1] h-7 bg-white group-hover:bg-[#f5f9ff] border-b border-r border-[#e7e7e7] px-2 py-0 text-right align-middle text-[#4a90d9] select-none tabular-nums leading-5 overflow-hidden"
                >
                    {row.lineNo}
                </td>
                {row.cells.map((cell, col) => (
                    <td
                        key={col}
                        data-text-content="true"
                        className={cellClass(col)}
                        title={cell}
                    >
                        {renderCellContent(rowIndex, col, cell)}
                    </td>
                ))}
            </tr>
        );
    };

    const delimiterOptions = [
        { value: 'auto', label: t('fileViewer.tableDelimiterAuto') },
        ...['tab', 'comma', 'semicolon', 'pipe', 'spaces', 'whitespace'].map((id) => ({
            value: id,
            label: DELIMITER_LABELS[id],
        })),
        { value: 'single', label: t('fileViewer.tableDelimiterSingle') },
    ];

    return (
        <div className="w-full h-full flex flex-col bg-white min-h-0">
            <div className="flex items-center gap-2 px-3 py-1.5 border-b border-[#e0e0e0] bg-[#f7f7f7] text-[11px] text-[#555] flex-shrink-0 select-none min-w-0">
                <span className="truncate">
                    {table.delimiter
                        ? t('fileViewer.tableDetected', {
                            delimiter: table.delimiterLabel,
                            rows: table.totalRows,
                            cols: table.columns,
                        })
                        : t('fileViewer.tableNoDelimiter')}
                </span>
                {table.preambleRows > 0 && (
                    <span
                        className="text-[#888888] truncate flex-shrink-0"
                        title={t('fileViewer.tablePreambleSkipped', { count: table.preambleRows })}
                    >
                        {t('fileViewer.tablePreambleSkipped', { count: table.preambleRows })}
                    </span>
                )}
                {table.truncated && (
                    <span className="text-[#b7791f] truncate flex-shrink-0">
                        {t('fileViewer.tableTruncated', { count: MAX_TABLE_ROWS })}
                    </span>
                )}
                <div className="ml-auto flex items-center gap-2 flex-shrink-0">
                    <label className="flex items-center gap-1 text-[#555]">
                        <span className="text-[#888888]">{t('fileViewer.tableDelimiter')}</span>
                        <select
                            value={delimiter}
                            onChange={(e) => onDelimiterChange?.(e.target.value)}
                            title={t('fileViewer.tableDelimiter')}
                            aria-label={t('fileViewer.tableDelimiter')}
                            className="h-5 max-w-[108px] cursor-pointer rounded border border-[#c8c8c8] bg-white px-1 text-[11px] text-[#333] outline-none focus:border-[#4a90d9]"
                        >
                            {delimiterOptions.map((option) => (
                                <option key={option.value} value={option.value}>{option.label}</option>
                            ))}
                        </select>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer text-[#555] flex-shrink-0">
                        <input
                            type="checkbox"
                            checked={headerRow}
                            onChange={(e) => setHeaderRow(e.target.checked)}
                            className="accent-[#4a90d9] w-3 h-3"
                        />
                        {t('fileViewer.tableHeader')}
                    </label>
                </div>
            </div>
            {table.rows.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-xs text-[#888888]">
                    {t('fileViewer.tableEmpty')}
                </div>
            ) : (
                <div
                    ref={scrollRef}
                    data-text-container="true"
                    tabIndex={-1}
                    onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
                    className="fv-scrollbar-cursor select-text flex-1 min-h-0 overflow-auto bg-white outline-none
                               [&::-webkit-scrollbar]:w-3
                               [&::-webkit-scrollbar]:h-3
                               [&::-webkit-scrollbar-track]:bg-transparent
                               [&::-webkit-scrollbar-thumb]:bg-[#b8b8b8]
                               [&::-webkit-scrollbar-thumb]:rounded-none
                               [&::-webkit-scrollbar-thumb:hover]:bg-[#989898]
                               [&::-webkit-scrollbar-corner]:bg-transparent"
                >
                    <table
                        className="border-separate border-spacing-0 font-mono text-[12px] leading-5 text-[#333333]"
                        style={{ width: totalWidth, tableLayout: 'fixed' }}
                    >
                        <colgroup>
                            <col style={{ width: rowNumberWidth }} />
                            {columnWidths.map((width, col) => (
                                <col key={col} style={{ width }} />
                            ))}
                        </colgroup>
                        {headerActive && (
                            <thead>
                                <tr data-line-no={table.rows[0].lineNo} style={{ height: ROW_HEIGHT }}>
                                    <th className="sticky left-0 top-0 z-20 h-7 bg-[#f0f0f0] border-b border-r border-[#d8d8d8] px-2 py-0 text-right align-middle font-normal text-[#4a90d9] select-none overflow-hidden">
                                        #
                                    </th>
                                    {table.rows[0].cells.map((cell, col) => (
                                        <th
                                            key={col}
                                            data-text-content="true"
                                            title={cell}
                                            className={`sticky top-0 z-10 h-7 bg-[#f0f0f0] border-b border-r border-[#d8d8d8] px-2.5 py-0 align-middle font-semibold text-[#333333] overflow-hidden text-ellipsis whitespace-nowrap leading-5 ${numericColumns[col] ? 'text-right' : 'text-left'}`}
                                        >
                                            {renderCellContent(0, col, cell)}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                        )}
                        <tbody>
                            {topSpacer > 0 && (
                                <tr aria-hidden="true" style={{ height: topSpacer }}>
                                    <td colSpan={table.columns + 1} style={{ padding: 0, border: 0 }} />
                                </tr>
                            )}
                            {visibleRows.map((row, visibleIndex) => renderBodyRow(row, visibleIndex))}
                            {bottomSpacer > 0 && (
                                <tr aria-hidden="true" style={{ height: bottomSpacer }}>
                                    <td colSpan={table.columns + 1} style={{ padding: 0, border: 0 }} />
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
});

export default DelimitedTableView;
