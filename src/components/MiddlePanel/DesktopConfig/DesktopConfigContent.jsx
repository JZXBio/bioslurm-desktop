// src/components/MiddlePanel/DesktopConfig/DesktopConfigContent.jsx
import { useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import useDesktopConfigStore, { PRESET_WALLPAPERS } from '../../../store/desktopConfigStore';

import {
    CondaIcon,
    PythonIcon,
    RIcon,
    SifIcon,
    ModuleIcon,
    DockerIcon
} from '../../icons/System/software_scanner';

const APP_CONFIGS = [
    { id: 'conda',  labelKey: 'desktopConfig.conda',       Icon: CondaIcon },
    { id: 'python', labelKey: 'desktopConfig.python',      Icon: PythonIcon },
    { id: 'r',      labelKey: 'desktopConfig.r',             Icon: RIcon },
    { id: 'module', labelKey: 'desktopConfig.module',      Icon: ModuleIcon },
    { id: 'sif',    label: 'Apptainer (.sif)', Icon: SifIcon },
    { id: 'docker', labelKey: 'desktopConfig.docker',      Icon: DockerIcon },
];

const FONT_COLOR_PRESETS = [
    { value: '#ffffff', labelKey: 'desktopConfig.white' },
    { value: '#1a1a1a', labelKey: 'desktopConfig.black' },
    { value: '#4a90d9', labelKey: 'desktopConfig.blue' },
    { value: '#4ade80', labelKey: 'desktopConfig.green' },
    { value: '#fbbf24', labelKey: 'desktopConfig.yellow' },
    { value: '#f87171', labelKey: 'desktopConfig.red' },
];

function WallpaperCard({ wallpaper, isActive, onClick, onRemove }) {
    const { t } = useTranslation();
    const currentColor = useDesktopConfigStore(
        (s) => s.fontColors[wallpaper.id] || '#ffffff'
    );
    const setFontColor = useDesktopConfigStore((s) => s.setFontColor);

    let previewStyle = {};
    if (wallpaper.type === 'color') previewStyle = { backgroundColor: wallpaper.value };
    else if (wallpaper.type === 'gradient') previewStyle = { background: wallpaper.value };
    else if (wallpaper.type === 'image') {
        previewStyle = {
            backgroundImage: `url(${wallpaper.thumb || wallpaper.value})`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
        };
    } else if (wallpaper.url) {
        previewStyle = {
            backgroundImage: `url(${wallpaper.thumb || wallpaper.url})`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
        };
    }

    return (
        <div className="relative group">
            <div
                onClick={onClick}
                className={`cursor-pointer rounded-lg overflow-hidden border-2 transition-all aspect-video relative ${
                    isActive ? 'border-[#4a90d9] shadow-md' : 'border-[#d0d0d0] hover:border-[#4a90d9]/50'
                }`}
                style={previewStyle}
            >
                <div
                    className="absolute top-0 inset-x-0 text-white text-[10px] py-0.5 text-center truncate px-1 z-10"
                    style={{ textShadow: '0 1px 2px rgba(0,0,0,0.8)' }}
                >
                    {wallpaper.label || wallpaper.name}
                </div>

                {isActive && (
                    <div className="absolute top-6 right-2 bg-[#4a90d9] text-white rounded-full w-5 h-5 flex items-center justify-center text-xs z-10">
                        ✓
                    </div>
                )}

                {wallpaper.id.startsWith('custom_') && (
                    <button
                        onClick={(e) => { e.stopPropagation(); onRemove(wallpaper.id); }}
                        className="absolute top-6 left-1 w-5 h-5 flex items-center justify-center rounded-full bg-red-500 hover:bg-red-600 text-white opacity-0 group-hover:opacity-100 transition-opacity z-10"
                        title={t('desktopConfig.delete')}
                    >
                        ✕
                    </button>
                )}

                <div className="absolute bottom-1 left-1 right-1 flex justify-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity bg-black/40 rounded px-1 py-0.5 z-10">
                    {FONT_COLOR_PRESETS.map((c) => (
                        <button
                            key={c.value}
                            onClick={(e) => { e.stopPropagation(); setFontColor(wallpaper.id, c.value); }}
                            className={`w-3.5 h-3.5 rounded-full border border-white/50 transition-transform hover:scale-125 ${
                                currentColor === c.value ? 'ring-2 ring-white' : ''
                            }`}
                            style={{ backgroundColor: c.value }}
                            title={t('desktopConfig.fontLabel', { label: t(c.labelKey) })}
                        />
                    ))}
                </div>
            </div>
        </div>
    );
}

// Build a small preview for custom wallpapers so opening the settings window
// does not decode the original full-resolution image every time.
function createThumbnailFromFile(file, maxWidth = 480, maxHeight = 270) {
    return new Promise((resolve) => {
        if (!file || !String(file.type || '').startsWith('image/')) {
            resolve('');
            return;
        }
        const objectUrl = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            try {
                const scale = Math.min(
                    maxWidth / img.naturalWidth,
                    maxHeight / img.naturalHeight,
                    1
                );
                const width = Math.max(1, Math.round(img.naturalWidth * scale));
                const height = Math.max(1, Math.round(img.naturalHeight * scale));
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, width, height);
                resolve(canvas.toDataURL('image/jpeg', 0.82));
            } catch (_) {
                resolve('');
            } finally {
                URL.revokeObjectURL(objectUrl);
            }
        };
        img.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            resolve('');
        };
        img.src = objectUrl;
    });
}

function DesktopConfigContent({
    // props
    onMinimize,
    onClose,
    onWindowDragStart,
    onWindowDoubleClick,
    onWindowMaximize,
}) {
    const { t } = useTranslation();
    const {
        wallpaperId,
        customWallpapers,
        visibleApps,
        desktopBlur,
        setWallpaper, addCustomWallpaper, removeCustomWallpaper,
        toggleAppVisible, setDesktopBlur, reset,
        initConfig,
    } = useDesktopConfigStore();

    useEffect(() => {
        initConfig();
    }, [initConfig]);

    const fileInputRef = useRef(null);

    const handleFileUpload = (e) => {
        const files = Array.from(e.target.files || []);
        if (files.length === 0) return;

        const remaining = 5 - customWallpapers.length;
        const toProcess = files.slice(0, remaining);

        toProcess.forEach((file) => {
            const ext = file.name.split('.').pop() || 'png';
            const reader = new FileReader();

            reader.onload = async (ev) => {
                const buffer = ev.target.result;
                if (window.electronAPI?.saveWallpaper) {
                    const res = await window.electronAPI.saveWallpaper({ buffer, ext });
                    if (res.success) {
                        const thumb = await createThumbnailFromFile(file);
                        // 🔥 用 Query 参数传绝对路径，并进行 URL 编码，防止特殊字符出错
                        const encodedPath = encodeURIComponent(res.filePath);
                        const localUrl = `bioslurm-wallpaper://local/?path=${encodedPath}`;
                        addCustomWallpaper(localUrl, file.name, res.filePath, thumb);
                    } else {
                        alert(t('desktopConfig.saveFailed', { error: res.error }));
                    }
                }
            };
            reader.readAsArrayBuffer(file); 
        });

        e.target.value = '';
    };

    return (
        <div className="flex-1 flex flex-col overflow-hidden h-full bg-[#fafafa]">
            {/* 标题栏 */}
            <div
                className="flex items-center justify-between h-9 px-3 bg-[#f0f0f0] border-b border-[#d0d0d0] select-none flex-shrink-0 cursor-default" data-window-titlebar="true"
                onMouseDown={onWindowDragStart}
                onDoubleClick={onWindowDoubleClick}
            >
                <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-[#333333]">{t('desktopConfig.title')}</span>
                </div>
                <div className="flex items-center gap-1 flex-shrink-0 no-drag">
                    <button onClick={(e) => { e.stopPropagation(); onMinimize?.(); }} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#666666] transition-colors" title={t('desktopConfig.minimize')}>
                        <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor"><rect width="10" height="1" y="4.5" /></svg>
                    </button>
                    <button onClick={(e) => { e.stopPropagation(); onWindowMaximize?.(); }} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#666666] transition-colors" title={t('desktopConfig.maximize')}>
                        <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="0.5" y="0.5" width="9" height="9" /></svg>
                    </button>
                    <button onClick={(e) => { e.stopPropagation(); onClose?.(); }} className="w-6 h-6 flex items-center justify-center rounded hover:bg-red-500 hover:text-white text-[#666666] transition-colors" title={t('desktopConfig.close')}>
                        <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.5" fill="none"><line x1="1.5" y1="1.5" x2="8.5" y2="8.5" /><line x1="8.5" y1="1.5" x2="1.5" y2="8.5" /></svg>
                    </button>
                </div>
            </div>

            {/* 内容区 */}
            <div className="flex-1 overflow-auto p-4" onDoubleClick={(e) => e.stopPropagation()}>
                <div className="max-w-[800px] mx-auto space-y-6">
                    {/* 预设壁纸 */}
                    <div>
                        <h3 className="text-sm font-semibold text-[#333333] mb-2 flex items-center justify-between">
                            <span>{t('desktopConfig.presetWallpapers')}</span>
                            <span className="text-[10px] text-[#999999] font-normal">{t('desktopConfig.hoverFontHint')}</span>
                        </h3>
                        <div className="grid grid-cols-5 gap-3">
                            {PRESET_WALLPAPERS.map((p) => (
                                <WallpaperCard
                                    key={p.id}
                                    wallpaper={p}
                                    isActive={wallpaperId === p.id}
                                    onClick={() => setWallpaper(p.id)}
                                />
                            ))}
                        </div>
                    </div>

                    {/* 自定义壁纸 */}
                    <div>
                        <h3 className="text-sm font-semibold text-[#333333] mb-2 flex items-center justify-between">
                            <span>{t('desktopConfig.customWallpapers', { count: customWallpapers.length })}</span>
                            <button
                                onClick={() => fileInputRef.current?.click()}
                                disabled={customWallpapers.length >= 5}
                                className={`text-xs px-2 py-1 rounded transition-colors ${
                                    customWallpapers.length >= 5
                                        ? 'bg-[#e8e8e8] text-[#999999] cursor-not-allowed'
                                        : 'bg-[#4a90d9] hover:bg-[#3a7bc8] text-white'
                                }`}
                            >
                                {t('desktopConfig.upload')}
                            </button>
                        </h3>
                        <div className="grid grid-cols-5 gap-3">
                            {customWallpapers.map((w) => (
                                <WallpaperCard
                                    key={w.id}
                                    wallpaper={{ ...w, label: w.name }}
                                    isActive={wallpaperId === w.id}
                                    onClick={() => setWallpaper(w.id)}
                                    onRemove={removeCustomWallpaper}
                                />
                            ))}
                            {Array.from({ length: Math.max(0, 5 - customWallpapers.length) }).map((_, i) => (
                                <div
                                    key={`placeholder_${i}`}
                                    className="aspect-video rounded-lg border-2 border-dashed border-[#d0d0d0] flex items-center justify-center text-[#cccccc] text-xs"
                                >
                                    {customWallpapers.length + i === 0 ? t('desktopConfig.clickUpload') : ''}
                                </div>
                            ))}
                        </div>
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept="image/*"
                            multiple
                            className="hidden"
                            onChange={handleFileUpload}
                        />
                    </div>

                    {/* 桌面虚化 */}
                    <div>
                        <div className="mb-2 border-b border-[#e0e0e0] pb-2 flex items-center gap-6">
                            <div className="flex items-center gap-2 flex-1 min-w-0">
                                <span className="text-sm font-semibold text-[#333333] flex-shrink-0">{t('desktopConfig.blur')}</span>
                                <input
                                    type="range"
                                    min={0}
                                    max={20}
                                    step={1}
                                    value={desktopBlur}
                                    onChange={(e) => setDesktopBlur(parseInt(e.target.value, 10))}
                                    className="flex-1 h-1.5 bg-[#e0e0e0] rounded-lg appearance-none cursor-pointer accent-[#4a90d9]"
                                    style={{
                                        background: `linear-gradient(to right, #4a90d9 0%, #4a90d9 ${(desktopBlur / 20) * 100}%, #e0e0e0 ${(desktopBlur / 20) * 100}%, #e0e0e0 100%)`,
                                    }}
                                />
                                <span className="text-xs text-[#4a90d9] font-medium flex-shrink-0 w-8 text-right">
                                    {desktopBlur}px
                                </span>
                            </div>
                        </div>
                    </div>

                    {/* 软件入口 */}
                    <div>
                        <h3 className="text-sm font-semibold text-[#333333] mb-2 border-b border-[#e0e0e0] pb-2">
                            {t('desktopConfig.showShortcuts')}
                        </h3>
                        <div className="grid grid-cols-3 gap-3">
                            {APP_CONFIGS.map(({ id, labelKey, Icon }) => (
                                <label
                                    key={id}
                                    className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                                        visibleApps.includes(id)
                                            ? 'bg-[#e8f0fa] border-[#4a90d9]'
                                            : 'bg-white border-[#e0e0e0] hover:border-[#d0d0d0]'
                                    }`}
                                >
                                    <input
                                        type="checkbox"
                                        checked={visibleApps.includes(id)}
                                        onChange={() => toggleAppVisible(id)}
                                        className="w-4 h-4 accent-[#4a90d9] flex-shrink-0"
                                    />
                                    <span className="w-5 h-5 flex items-center justify-center flex-shrink-0">
                                        <Icon className="w-5 h-5" />
                                    </span>
                                    <span className="text-sm text-[#333333] select-none">{t(labelKey)}</span>
                                </label>
                            ))}
                        </div>
                    </div>
                </div>
            </div>

            {/* 底部操作 */}
            <div className="flex justify-between items-center px-6 py-3 border-t border-[#e0e0e0] bg-[#f7f7f7] flex-shrink-0">
                <button
                    onClick={reset}
                    className="px-4 py-1.5 text-sm text-[#666666] hover:text-[#d33] transition-colors"
                >
                    {t('desktopConfig.resetDefaults')}
                </button>
                <button
                    onClick={onClose}
                    className="px-6 py-2 text-sm bg-[#4a90d9] hover:bg-[#3a7bc8] text-white rounded transition-colors"
                >
                    {t('desktopConfig.done')}
                </button>
            </div>
        </div>
    );
}

export default DesktopConfigContent;
