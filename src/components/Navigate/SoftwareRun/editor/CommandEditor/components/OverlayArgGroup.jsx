// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/components/OverlayArgGroup.jsx
import {
    ARG_GROUP_CONFIG,
    ARG_GROUP_NOTE_COLOR,
    ARG_GROUP_NOTE_TOP_OFFSET,
    ARG_GROUP_NOTE_FONT_SIZE,
    ARG_GROUP_NOTE_ALWAYS_MAX_WIDTH,
    ARG_GROUP_NOTE_TOOLTIP_MAX_WIDTH,
} from '../constants';
import i18n from '../../../../../../i18n';

export default function OverlayArgGroup({
    argGroups,
    groupHotzones,
    hoveredTagId,
    setHoveredTagId,
    editingArgGroupId,
    editingNoteValue,
    setEditingNoteValue,
    getGroupAnchor,
    startEditArgGroupNote,
    commitArgGroupNote,
    cancelArgGroupNote,
    deleteEditingArgGroup,
    deleteArgGroupDirect,
    updateTagField,
}) {
    if (!argGroups || argGroups.length === 0) return null;

    return (
        <>
            {argGroups.map(g => {
                const anchor = getGroupAnchor(g.id);
                if (!anchor) return null;
                const isHovered = hoveredTagId === g.id;
                const isEditing = editingArgGroupId === g.id;
                const hasNote = g.note && g.note.trim();
                const noteMode = g.noteMode || 'always';

                return (
                    <div key={`group_${g.id}`}>
                        {/* 下划线热区 */}
                        {(groupHotzones[g.id] || []).map((r, idx) => (
                            <div
                                key={`hz_${g.id}_${idx}`}
                                onMouseEnter={() => setHoveredTagId(g.id)}
                                onMouseLeave={() => setHoveredTagId(null)}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    if (isEditing) return;
                                    startEditArgGroupNote(g.id, g.note);
                                }}
                                style={{
                                    position: 'absolute',
                                    left: r.left,
                                    top: r.top + r.height,
                                    width: r.width,
                                    height: 8,
                                    backgroundColor: 'transparent',
                                    pointerEvents: 'auto',
                                    cursor: 'text',
                                    zIndex: isHovered ? 999 : 1,
                                }}
                            />
                        ))}

                        {/* ============================================================ */}
                        {/* 常显备注 */}
                        {/* ============================================================ */}
                        {!isEditing && hasNote && noteMode === 'always' && (
                            <span
                                className="absolute select-none group"
                                onMouseEnter={() => setHoveredTagId(g.id)}
                                onMouseLeave={() => setHoveredTagId(null)}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    startEditArgGroupNote(g.id, g.note);
                                }}
                                style={{
                                    left: anchor.left,
                                    top: anchor.top + ARG_GROUP_NOTE_TOP_OFFSET,
                                    fontSize: 11,
                                    lineHeight: 1.2,
                                    fontWeight: 400,
                                    maxWidth: ARG_GROUP_NOTE_ALWAYS_MAX_WIDTH,
                                    whiteSpace: 'nowrap',
                                    pointerEvents: 'auto',
                                    cursor: 'text',
                                    zIndex: isHovered ? 999 : 1,
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    padding: '1px 4px',
                                    borderRadius: 3,
                                    transition: 'background 0.15s, color 0.15s',
                                    color: isHovered ? '#4a90d9' : ARG_GROUP_NOTE_COLOR,
                                    background: isHovered ? '#f0f7ff' : 'transparent',
                                    border: isHovered ? '1px solid #d6e6fc' : '1px solid transparent',
                                }}
                                title={g.note}
                            >
                                <span
                                    style={{
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                        maxWidth: ARG_GROUP_NOTE_ALWAYS_MAX_WIDTH,
                                    }}
                                >
                                    {g.note}
                                </span>
                            </span>
                        )}

                        {/* ============================================================ */}
                        {/* 悬停显示备注 (🔥 改成了浅色主题，去掉了删除按钮和原生 title) */}
                        {/* ============================================================ */}
                        {!isEditing && hasNote && noteMode === 'auto' && isHovered && (
                            <span
                                className="absolute select-none"
                                onMouseEnter={() => setHoveredTagId(g.id)}
                                onMouseLeave={() => setHoveredTagId(null)}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    startEditArgGroupNote(g.id, g.note);
                                }}
                                style={{
                                    left: anchor.left,
                                    top: anchor.top + ARG_GROUP_NOTE_TOP_OFFSET,
                                    // 🔥 浅色主题样式
                                    color: ARG_GROUP_NOTE_COLOR,
                                    background: '#f6f8fa',
                                    border: '1px solid #d0d7de',
                                    padding: '4px 10px',                     // 🔥 顺便稍微增加一点内边距
                                    borderRadius: 4,
                                    fontSize: '11px',                        // 🔥 字号改大 (原来是变量，这里写死 13px)
                                    lineHeight: 1.4,
                                    fontWeight: 400,
                                    maxWidth: ARG_GROUP_NOTE_TOOLTIP_MAX_WIDTH,
                                    whiteSpace: 'normal',
                                    wordBreak: 'break-all',
                                    boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
                                    pointerEvents: 'auto',
                                    cursor: 'text',
                                    zIndex: 1001,
                                    display: 'block',
                                }}
                            >
                                {g.note}
                            </span>
                        )}

                        {/* ============================================================ */}
                        {/* 编辑态：两排布局 */}
                        {/* ============================================================ */}
                        {isEditing && (
                            <div
                                className="absolute flex flex-col gap-1 bg-white/95 p-1.5 rounded border border-[#d0d0d0] shadow-lg"
                                onMouseDown={(e) => e.stopPropagation()}
                                style={{
                                    left: anchor.left,
                                    top: anchor.top + ARG_GROUP_NOTE_TOP_OFFSET,
                                    pointerEvents: 'auto',
                                    zIndex: 1002,
                                }}
                            >
                                {/* 第一排 */}
                                <div className="flex items-center gap-1 text-[11px]">
                                    <span className="text-gray-500 shrink-0">{i18n.t('commandEditorComponents.noteDisplay')}</span>
                                    <button
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={() => updateTagField(g.id, 'noteMode', 'always')}
                                        className={`px-1.5 py-0.5 rounded ${
                                            noteMode === 'always'
                                                ? 'bg-[#006699] text-white'
                                                : 'bg-gray-200 text-gray-600 hover:bg-gray-300'
                                        }`}
                                    >
                                        {i18n.t('finalUi.alwaysShow')}
                                    </button>
                                    <button
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={() => updateTagField(g.id, 'noteMode', 'auto')}
                                        className={`px-1.5 py-0.5 rounded ${
                                            noteMode === 'auto'
                                                ? 'bg-[#006699] text-white'
                                                : 'bg-gray-200 text-gray-600 hover:bg-gray-300'
                                        }`}
                                    >
                                        {i18n.t('finalUi.hoverShow')}
                                    </button>

                                    <button
                                        onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                                        onClick={(e) => {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            deleteEditingArgGroup();
                                        }}
                                        className="ml-1 px-1.5 py-0.5 rounded
                                                   text-[#b03030] bg-transparent border border-transparent
                                                   hover:bg-[#f7e6e6] hover:border-[#e6c8c8] hover:text-[#8b1f1f]
                                                   transition-colors text-[10px] font-medium shrink-0"
                                        title={i18n.t('commandEditorComponents.deleteNoteTitle')}
                                    >
                                        {i18n.t('finalUi.deleteLabel')}
                                    </button>
                                </div>

                                {/* 第二排 */}
                                <div className="flex items-center gap-1">
                                    <input
                                        type="text"
                                        autoFocus
                                        value={editingNoteValue}
                                        onChange={(e) => setEditingNoteValue(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                commitArgGroupNote();
                                            } else if (e.key === 'Escape') {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                cancelArgGroupNote();
                                            }
                                        }}
                                        onBlur={() => {
                                            setTimeout(() => {
                                                if (!document.hasFocus()) return;
                                                commitArgGroupNote();
                                            }, 100);
                                        }}
                                        placeholder={i18n.t('commandEditorComponents.addNotePlaceholder')}
                                        className="border border-[#006699] rounded px-1.5 py-0.5 text-[13px]
                                                   text-[#006699] bg-white focus:outline-none"
                                        style={{ width: 200 }}
                                    />
                                    <button
                                        onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                                        onClick={(e) => {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            commitArgGroupNote();
                                        }}
                                        className="w-5 h-5 flex items-center justify-center rounded
                                                   bg-gray-200 hover:bg-gray-300 text-gray-600 text-[11px] font-bold shrink-0"
                                        title={i18n.t('commandEditorComponents.closeSave')}
                                    >
                                        ✕
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                );
            })}
        </>
    );
}