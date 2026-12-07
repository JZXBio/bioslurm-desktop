// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/components/ParamVarList/ParamVarList.jsx
import { useEffect, useRef, useMemo } from 'react';
import i18n from '../../../../../../../i18n';
import { compareParamVars } from './utils';
import PlaceholderList from './PlaceholderList';
import ParamVarCard from './ParamVarCard';

export default function ParamVarList({
    paramVars,
    placeholders = [],
    hoveredTagId,
    setHoveredTagId,
    scrollToTagId,
    onScrollDone,
    onRemoveTag,
    onUpdateTagField,
    onUpdateDefault,
    onAddPlaceholder,
    onUpdatePlaceholderMode,
    onUpdatePlaceholderChoices,
    onRemovePlaceholder,
    onSetPlaceholderColor,
    onCommitPlaceholderColor,
    hidePlaceholderList = false, // 🔥 新增：是否隐藏全局占位符列表
}) {
    const cardRefs = useRef(new Map());

    const sortedParamVars = useMemo(
        () => [...paramVars].sort(compareParamVars),
        [paramVars]
    );

    useEffect(() => {
        if (!scrollToTagId) return;
        const el = cardRefs.current.get(scrollToTagId);
        if (el && typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
        onScrollDone?.();
    }, [scrollToTagId, onScrollDone]);

    return (
        <div className="flex flex-col">
            {/* 🔥 根据 hidePlaceholderList 决定是否渲染 */}
            {!hidePlaceholderList && (
                <PlaceholderList
                    placeholders={placeholders}
                    onAddPlaceholder={onAddPlaceholder}
                    onUpdatePlaceholderMode={onUpdatePlaceholderMode}
                    onUpdatePlaceholderChoices={onUpdatePlaceholderChoices}
                    onRemovePlaceholder={onRemovePlaceholder}
                    onSetPlaceholderColor={onSetPlaceholderColor}
                    onCommitPlaceholderColor={onCommitPlaceholderColor}
                />
            )}

            {sortedParamVars.length === 0 ? (
                <div className="text-[10px] text-gray-400 py-1 px-1">{i18n.t('paramVarList.empty')}</div>
            ) : (
                <div className="flex flex-col gap-1.5">
                    {sortedParamVars.map(tag => (
                        <div
                            key={tag.id}
                            ref={(el) => {
                                if (el) cardRefs.current.set(tag.id, el);
                                else cardRefs.current.delete(tag.id);
                            }}
                        >
                            <ParamVarCard
                                tag={tag}
                                isHovered={hoveredTagId === tag.id}
                                onMouseEnter={() => setHoveredTagId(tag.id)}
                                onMouseLeave={() => setHoveredTagId(null)}
                                onRemoveTag={onRemoveTag}
                                onUpdateTagField={onUpdateTagField}
                                onUpdateDefault={onUpdateDefault}
                                placeholders={placeholders}
                            />
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}