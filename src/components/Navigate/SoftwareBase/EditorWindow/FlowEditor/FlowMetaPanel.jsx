// src/components/Navigate/softwareBase/EditorWindow/FlowEditor/FlowMetaPanel.jsx
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import SectionBox from '../CommandEditor/components/SectionBox';
import ListEditor from '../CommandEditor/components/ListEditor';
import PlaceholderList from '../CommandEditor/components/ParamVarList/PlaceholderList';

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

const PH_MIN = 120;
const INPUT_MIN = 90;
const OUTPUT_MIN = 110;

/**
 * Flow 右侧栏：全局占位符 / 输入列表 / 输出列表
 * 内容保存在当前 flow 这一层（content_json.placeholders / inputList / outputList）
 * 两条横线都可以上下拖动，调整三个区块的高度
 */
export default function FlowMetaPanel({
    placeholders = [],
    inputList = [],
    outputList = [],
    onAddPlaceholder,
    onAddInputNode,
    onAddOutputNode,
    onUpdatePlaceholderMode,
    onUpdatePlaceholderChoices,
    onUpdatePlaceholderDisplay,
    onRemovePlaceholder,
    onSetPlaceholderColor,
    onCommitPlaceholderColor,
    onListAdd,
    onListRemove,
    onListUpdate,
    width = 260,
}) {
    const { t } = useTranslation();
    const panelRef = useRef(null);
    const [panelH, setPanelH] = useState(0);
    const [phH, setPhH] = useState(210);
    const [inputH, setInputH] = useState(null);

    useEffect(() => {
        const el = panelRef.current;
        if (!el) return undefined;
        const measure = () => setPanelH(el.clientHeight);
        measure();
        let ro = null;
        if (typeof ResizeObserver !== 'undefined') {
            ro = new ResizeObserver(measure);
            ro.observe(el);
        }
        window.addEventListener('resize', measure);
        return () => {
            if (ro) ro.disconnect();
            window.removeEventListener('resize', measure);
        };
    }, []);

    const total = panelH || 640;
    const maxPhH = Math.max(PH_MIN, total - (INPUT_MIN + OUTPUT_MIN) - 20);
    const effPhH = clamp(phH, PH_MIN, maxPhH);
    const effInputH = inputH != null
        ? clamp(inputH, INPUT_MIN, Math.max(INPUT_MIN, total - effPhH - OUTPUT_MIN - 20))
        : Math.max(INPUT_MIN, Math.round((total - effPhH - 20) / 2));

    const startDrag = (which) => (e) => {
        e.preventDefault();
        e.stopPropagation();
        const startY = e.clientY;
        const startPh = effPhH;
        const startInput = effInputH;
        const totalH = panelRef.current?.clientHeight || total;

        const onMove = (ev) => {
            const dy = ev.clientY - startY;
            if (which === 'ph') {
                setPhH(clamp(startPh + dy, PH_MIN, Math.max(PH_MIN, totalH - INPUT_MIN - OUTPUT_MIN - 20)));
            } else {
                setInputH(clamp(
                    startInput + dy,
                    INPUT_MIN,
                    Math.max(INPUT_MIN, totalH - effPhH - OUTPUT_MIN - 20)
                ));
            }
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

    const Splitter = ({ which }) => (
        <div
            onMouseDown={startDrag(which)}
            className="h-[6px] flex-shrink-0 cursor-row-resize group relative select-none"
            title={t('flowPaletteMeta.heightHint')}
        >
            <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-px bg-[#e5e5e5] group-hover:bg-[#4a90d9]" />
        </div>
    );

    return (
        <div
            ref={panelRef}
            className="flex-shrink-0 border-l border-[#e0e0e0] bg-[#f7f7f7] flex flex-col min-h-0 thin-scrollbar"
            style={{ width }}
        >
            <div style={{ height: effPhH }} className="flex-shrink-0 min-h-0 px-2 pt-2 flex flex-col">
                <SectionBox
                    title={t('flowPaletteMeta.placeholders')}
                    count={placeholders.length}
                    onAdd={onAddPlaceholder}
                    addTitle={t('flowPaletteMeta.addPlaceholder')}
                    className="flex-1 min-h-0"
                >
                    <PlaceholderList
                        placeholders={placeholders}
                        onAddPlaceholder={onAddPlaceholder}
                        onUpdatePlaceholderMode={onUpdatePlaceholderMode}
                        onUpdatePlaceholderChoices={onUpdatePlaceholderChoices}
                        onUpdatePlaceholderDisplay={onUpdatePlaceholderDisplay}
                        onRemovePlaceholder={onRemovePlaceholder}
                        onSetPlaceholderColor={onSetPlaceholderColor}
                        onCommitPlaceholderColor={onCommitPlaceholderColor}
                    />
                </SectionBox>
            </div>

            <Splitter which="ph" />

            <div style={{ height: effInputH }} className="flex-shrink-0 min-h-0 px-2 pt-1 flex flex-col">
                <SectionBox
                    title={t('flowPaletteMeta.inputList')}
                    count={inputList.length}
                    onAdd={() => onListAdd?.('inputList', { type: 'literal', value: '' })}
                    addTitle={t('flowPaletteMeta.addInput')}
                    badge={(
                        <button
                            onClick={() => onAddInputNode?.()}
                            className="flex items-center gap-0.5 rounded px-1 text-[10px] text-[#4a90d9] hover:bg-[#e8f0fe] transition-colors whitespace-nowrap"
                            title={t('flowPaletteMeta.addInputHint')}
                        >
                            {t('flowPaletteMeta.canvasComponent')}
                        </button>
                    )}
                    className="flex-1 min-h-0"
                >
                    <ListEditor
                        listKey="inputList"
                        list={inputList}
                        placeholders={placeholders}
                        onAdd={onListAdd}
                        onRemove={onListRemove}
                        onUpdate={onListUpdate}
                        onPlaceholderValueChange={(name, value) => {
                            const ph = (placeholders || []).find((p) => p.name === name);
                            if (ph) onUpdatePlaceholderChoices?.(ph.id, value);
                        }}
                        onPlaceholderChoicesChange={onUpdatePlaceholderChoices}
                        onPlaceholderDisplayChange={onUpdatePlaceholderDisplay}
                        onPlaceholderModeChange={onUpdatePlaceholderMode}
                        onPlaceholderColorChange={onSetPlaceholderColor}
                        onRemovePlaceholder={onRemovePlaceholder}
                    />
                </SectionBox>
            </div>

            <Splitter which="input" />

            <div className="flex-1 min-h-0 px-2 pt-1 pb-2 flex flex-col">
                <SectionBox
                    title={t('flowPaletteMeta.outputList')}
                    count={outputList.length}
                    onAdd={() => onListAdd?.('outputList', { type: 'literal', value: '' })}
                    addTitle={t('flowPaletteMeta.addOutput')}
                    badge={(
                        <button
                            onClick={() => onAddOutputNode?.()}
                            className="flex items-center gap-0.5 rounded px-1 text-[10px] text-[#4a90d9] hover:bg-[#e8f0fe] transition-colors whitespace-nowrap"
                            title={t('flowPaletteMeta.addOutputHint')}
                        >
                            {t('flowPaletteMeta.canvasComponent')}
                        </button>
                    )}
                    className="flex-1 min-h-0"
                >
                    <ListEditor
                        listKey="outputList"
                        list={outputList}
                        placeholders={placeholders}
                        onAdd={onListAdd}
                        onRemove={onListRemove}
                        onUpdate={onListUpdate}
                        onPlaceholderValueChange={(name, value) => {
                            const ph = (placeholders || []).find((p) => p.name === name);
                            if (ph) onUpdatePlaceholderChoices?.(ph.id, value);
                        }}
                        onPlaceholderChoicesChange={onUpdatePlaceholderChoices}
                        onPlaceholderDisplayChange={onUpdatePlaceholderDisplay}
                        onPlaceholderModeChange={onUpdatePlaceholderMode}
                        onPlaceholderColorChange={onSetPlaceholderColor}
                        onRemovePlaceholder={onRemovePlaceholder}
                    />
                </SectionBox>
            </div>
        </div>
    );
}
