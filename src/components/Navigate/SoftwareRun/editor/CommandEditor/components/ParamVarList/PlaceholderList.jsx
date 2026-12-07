// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/components/ParamVarList/PlaceholderList.jsx
import PlaceholderRow from './PlaceholderRow';
import i18n from '../../../../../../../i18n';

function PlaceholderList({
    placeholders,
    onAddPlaceholder,
    onUpdatePlaceholderMode,
    onUpdatePlaceholderChoices,
    onUpdatePlaceholderDisplay,
    onRemovePlaceholder,
    onSetPlaceholderColor,
    onCommitPlaceholderColor,
}) {
    return (
        <div className="flex flex-col gap-1.5 pb-2">
            {placeholders.length === 0 ? (
                <div className="text-[10px] text-gray-400 py-1 px-1">
                    {i18n.t('paramVarList.none')}
                </div>
            ) : (
                <div className="flex flex-col gap-1">
                    {placeholders.map((p) => (
                        <PlaceholderRow
                            key={p.id} // 🔥 必须是 p.id，绝不能用 index
                            item={p}
                            onUpdatePlaceholderMode={onUpdatePlaceholderMode}
                            onUpdatePlaceholderChoices={onUpdatePlaceholderChoices}
                            onUpdatePlaceholderDisplay={onUpdatePlaceholderDisplay}
                            onRemovePlaceholder={onRemovePlaceholder}
                            onSetPlaceholderColor={onSetPlaceholderColor}
                            onCommitPlaceholderColor={onCommitPlaceholderColor}
                        />
                    ))}
                </div>
            )}
        </div>
    );
}

export default PlaceholderList;