// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/components/Toolbar.jsx
import { SOFT_TAG_TYPES, ARG_GROUP_CONFIG } from '../constants';

export default function Toolbar({
    isScript,
    selectionInfo,
    onAddNormalTag,
    onAddParamVar,
    onAddArgGroup,
}) {
    return (
        <div className="flex items-center gap-4 mb-1 flex-wrap">
            <label className="block text-xs text-gray-500 shrink-0">
                {isScript
                    ? '调用参数（选中字段后点击右侧按钮标记）'
                    : '命令输入区（选中字段后点击右侧按钮标记）'}
            </label>

            <div className="flex items-center gap-1.5">
                {SOFT_TAG_TYPES.map(t => {
                    const disabled = !selectionInfo.validSingle;
                    return (
                        <button
                            key={t.type}
                            onClick={() => t.type === 'param_var' ? onAddParamVar() : onAddNormalTag(t.type)}
                            disabled={disabled}
                            className={`px-2 py-0.5 text-xs rounded text-white transition-opacity ${
                                disabled ? 'opacity-40 cursor-not-allowed' : 'hover:opacity-90'
                            }`}
                            style={{ backgroundColor: t.color }}
                            title={disabled ? '请选中一个完整的、不含空白的字段（且不在 # 注释行）' : t.hint}
                        >
                            {t.label}
                        </button>
                    );
                })}
            </div>

            <div className="flex items-center gap-1.5">
                <button
                    onClick={onAddArgGroup}
                    disabled={!selectionInfo.validArgGroup}
                    className={`px-2 py-0.5 text-xs rounded text-white transition-opacity ${
                        !selectionInfo.validArgGroup
                            ? 'opacity-40 cursor-not-allowed'
                            : 'hover:opacity-90'
                    }`}
                    style={{ backgroundColor: ARG_GROUP_CONFIG.color }}
                    title={
                        !selectionInfo.validArgGroup
                            ? '请选中一段连续的单行文本（两端不在单词内部，不在 # 注释行，且不与已有参数组重叠）'
                            : ARG_GROUP_CONFIG.hint
                    }
                >
                    {ARG_GROUP_CONFIG.label}
                </button>
            </div>
        </div>
    );
}