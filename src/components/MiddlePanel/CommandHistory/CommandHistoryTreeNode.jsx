// src/components/MiddlePanel/CommandHistory/CommandHistoryTreeNode.jsx
import React, { useMemo } from 'react';
import { ServerBootIcon } from '../../icons/system';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatTimeWithTimezoneSync } from '../../../services/timezoneService';
import { useTranslation } from 'react-i18next';

const SESSION_ROW_HEIGHT = 34;

const GROUP_PADDING_LEFT = 28;
const V_LINE_LEFT = 14;
const H_LINE_START = 15;
const CONTENT_START = 28;

const H_LINE_LEFT = H_LINE_START - CONTENT_START;      // -13
const H_LINE_WIDTH = CONTENT_START - H_LINE_START;     // 13

// 🔥 统一激活色（深一点的浅蓝）
const ACTIVE_BG = 'bg-[#c8ddf2] text-[#1a1a1a]';

function CommandHistoryTreeNode({
    boot,
    isExpanded,
    onToggle,
    hasAnySelection,
    selectedBootId,
    selectedSessionId,
    onSelectBoot,
    onSelectSession,
}) {
    const { t } = useTranslation();
    // 🔥 订阅时区
    const tz = useTimezone();

    // 这个 boot 是否是"当前激活的范围"
    const isBootActive = selectedBootId === boot.bootId;

    // 🔥 底色逻辑：
    //   - 激活（选了自己 / 选了它下面的 session）→ ACTIVE_BG
    //   - 未选任何东西 且 展开 → ACTIVE_BG（也用同色）
    //   - 其它 → 白
    let bootBgClass;
    if (isBootActive) {
        bootBgClass = ACTIVE_BG;
    } else if (isExpanded && !hasAnySelection) {
        bootBgClass = ACTIVE_BG;
    } else {
        bootBgClass = 'text-[#444444] hover:bg-[#ececec]';
    }

    const selectedIdx = boot.sessions.findIndex(
        (s) => s.sessionId === selectedSessionId
    );
    const hasSelected = selectedIdx >= 0;
    const sessionsCount = boot.sessions.length;

    const rowH = SESSION_ROW_HEIGHT;
    const totalHeight = (sessionsCount - 0.5) * rowH;

    const blueHeight = hasSelected
        ? selectedIdx * rowH + rowH / 2
        : 0;

    const grayHeight = hasSelected
        ? totalHeight - blueHeight
        : totalHeight;

    const activeSessionId = useMemo(() => {
        const connectedOnes = boot.sessions.filter(
            (s) => s.status === 'connected'
        );
        if (connectedOnes.length === 0) return null;

        connectedOnes.sort((a, b) => {
            const ta = a.connectedAt ? new Date(a.connectedAt).getTime() : 0;
            const tb = b.connectedAt ? new Date(b.connectedAt).getTime() : 0;
            return tb - ta;
        });

        return connectedOnes[0].sessionId;
    }, [boot.sessions]);

    const handleBootClick = (e) => {
        e.stopPropagation();
        onSelectBoot(boot.bootId);
    };

    const handleBootDoubleClick = (e) => {
        e.stopPropagation();
        e.preventDefault();
        onToggle();
    };

    return (
        <div className="tree-node-boot">
            {/* ============ boot 行 ============ */}
            <div
                className={`flex items-center gap-2 px-2 py-1.5 cursor-pointer transition-colors select-none ${bootBgClass}`}
                onClick={handleBootClick}
                onDoubleClick={handleBootDoubleClick}
                title={isExpanded ? t('commandHistory.selectCollapse') : t('commandHistory.selectExpand')}
            >
                <span className="w-5 h-5 flex items-center justify-center flex-shrink-0">
                    <ServerBootIcon className="w-5 h-5" />
                </span>

                <div className="flex-1 min-w-0 ml-1">
                    <div className="text-sm font-medium truncate">
                        {boot.sessions[0]?.host || t('commandHistory.unknownHost')}
                    </div>
                </div>

                <span className="text-[10px] text-[#666666] bg-[#ffffffaa] px-1.5 rounded flex-shrink-0">
                    {boot.totalCount}
                </span>
            </div>

            {/* ============ session 列表 ============ */}
            {isExpanded && (
                <div
                    className="relative"
                    style={{ paddingLeft: `${GROUP_PADDING_LEFT}px` }}
                >
                    {/* 🔵 蓝段 */}
                    {hasSelected && blueHeight > 0 && (
                        <div
                            className="absolute pointer-events-none"
                            style={{
                                left: `${V_LINE_LEFT}px`,
                                top: 0,
                                width: '2px',
                                height: `${blueHeight}px`,
                                background: '#4a90d9',
                                zIndex: 2,
                            }}
                        />
                    )}

                    {/* ⚪ 灰段 */}
                    {grayHeight > 0 && (
                        <div
                            className="absolute pointer-events-none"
                            style={{
                                left: `${V_LINE_LEFT}px`,
                                top: `${blueHeight}px`,
                                width: '1px',
                                height: `${grayHeight}px`,
                                background: '#d8d8d8',
                                zIndex: 2,
                            }}
                        />
                    )}

                    {boot.sessions.map((session) => {
                        const isSelected = selectedSessionId === session.sessionId;
                        const hColor = isSelected ? '#4a90d9' : '#d8d8d8';
                        const hThickness = isSelected ? 2 : 1;

                        const isActive = session.sessionId === activeSessionId;

                        return (
                            <div
                                key={session.sessionId}
                                className={`relative flex items-center gap-1 cursor-pointer transition-colors ${
                                    isSelected
                                        ? ACTIVE_BG
                                        : 'text-[#555555] hover:bg-[#ececec]'
                                }`}
                                style={{
                                    height: `${rowH}px`,
                                    paddingRight: '8px',
                                }}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onSelectSession(boot.bootId, session.sessionId);
                                }}
                            >
                                <div
                                    className="absolute pointer-events-none"
                                    style={{
                                        left: `${H_LINE_LEFT}px`,
                                        top: `${rowH / 2 - Math.ceil(hThickness / 2)}px`,
                                        width: `${H_LINE_WIDTH}px`,
                                        height: `${hThickness}px`,
                                        background: hColor,
                                        zIndex: 1,
                                    }}
                                />

                                <span className={`text-xs flex-shrink-0 ${
                                    isActive ? 'text-green-500' : 'text-[#aaaaaa]'
                                }`}>
                                    {isActive ? '●' : '○'}
                                </span>

                                <div className="flex-1 min-w-0 ml-1">
                                    <div className="text-[12px] truncate">
                                        {formatTimeWithTimezoneSync(session.connectedAt, tz)}
                                    </div>
                                </div>

                                {session.totalCount > 0 && (
                                    <span className="text-[10px] text-[#888888] bg-[#e8e8e8] px-1.5 rounded flex-shrink-0">
                                        {session.totalCount}
                                    </span>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}

export default CommandHistoryTreeNode;