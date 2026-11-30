// src/components/icons/FileTypes/index.jsx
import FolderIcon from './FolderIcon';
import EmptyDirectoryIcon from './EmptyDirectoryIcon';
import LinkIcon from './LinkIcon';
import SymlinkIcon from './SymlinkIcon';      // 🔥 新增
import FileDefaultIcon from './FileDefaultIcon';
import ImageIcon from './ImageIcon';
import VideoIcon from './VideoIcon';
import AudioIcon from './AudioIcon';
import ArchiveIcon from './ArchiveIcon';
import CodeIcon from './CodeIcon';
import HtmlIcon from './HtmlIcon';
import CssIcon from './CssIcon';
import ConfigIcon from './ConfigIcon';
import DocIcon from './DocIcon';
import ExcelIcon from './ExcelIcon';
import PptIcon from './PptIcon';
import PdfIcon from './PdfIcon';
import MarkdownIcon from './MarkdownIcon';
import TextIcon from './TextIcon';
import LogIcon from './LogIcon';
import ShellIcon from './ShellIcon';

export {
    FolderIcon,
    EmptyDirectoryIcon,
    LinkIcon,
    SymlinkIcon,           // 🔥 新增
    FileDefaultIcon,
    ImageIcon,
    VideoIcon,
    AudioIcon,
    ArchiveIcon,
    CodeIcon,
    HtmlIcon,
    CssIcon,
    ConfigIcon,
    DocIcon,
    ExcelIcon,
    PptIcon,
    PdfIcon,
    MarkdownIcon,
    TextIcon,
    LogIcon,
    ShellIcon,
};

// ============================================================
// 🔥 扩展名 → 图标组件 映射表
// ============================================================
export const EXT_ICON_MAP = {
    // 图片
    png: ImageIcon,
    jpg: ImageIcon,
    jpeg: ImageIcon,
    gif: ImageIcon,
    svg: ImageIcon,
    webp: ImageIcon,
    ico: ImageIcon,
    bmp: ImageIcon,
    tiff: ImageIcon,

    // 视频
    mp4: VideoIcon,
    avi: VideoIcon,
    mkv: VideoIcon,
    mov: VideoIcon,
    wmv: VideoIcon,
    flv: VideoIcon,
    webm: VideoIcon,
    m4v: VideoIcon,

    // 音频
    mp3: AudioIcon,
    wav: AudioIcon,
    flac: AudioIcon,
    aac: AudioIcon,
    ogg: AudioIcon,
    m4a: AudioIcon,
    wma: AudioIcon,

    // 压缩包
    zip: ArchiveIcon,
    tar: ArchiveIcon,
    gz: ArchiveIcon,
    bz2: ArchiveIcon,
    '7z': ArchiveIcon,
    rar: ArchiveIcon,
    xz: ArchiveIcon,
    zst: ArchiveIcon,
    tgz: ArchiveIcon,
    tbz2: ArchiveIcon,

    // 代码
    js: CodeIcon,
    ts: CodeIcon,
    jsx: CodeIcon,
    tsx: CodeIcon,
    py: CodeIcon,
    java: CodeIcon,
    c: CodeIcon,
    cpp: CodeIcon,
    go: CodeIcon,
    rs: CodeIcon,
    php: CodeIcon,
    rb: CodeIcon,
    swift: CodeIcon,
    kt: CodeIcon,

    // HTML
    html: HtmlIcon,
    htm: HtmlIcon,
    xhtml: HtmlIcon,

    // CSS
    css: CssIcon,
    scss: CssIcon,
    sass: CssIcon,
    less: CssIcon,
    styl: CssIcon,

    // 配置
    json: ConfigIcon,
    yaml: ConfigIcon,
    yml: ConfigIcon,
    toml: ConfigIcon,
    ini: ConfigIcon,
    conf: ConfigIcon,
    env: ConfigIcon,
    xml: ConfigIcon,

    // Word
    doc: DocIcon,
    docx: DocIcon,
    rtf: DocIcon,
    odt: DocIcon,

    // Excel
    xls: ExcelIcon,
    xlsx: ExcelIcon,
    csv: ExcelIcon,
    ods: ExcelIcon,

    // PPT
    ppt: PptIcon,
    pptx: PptIcon,
    odp: PptIcon,

    // PDF
    pdf: PdfIcon,

    // Markdown
    md: MarkdownIcon,
    markdown: MarkdownIcon,
    mdx: MarkdownIcon,

    // 纯文本
    txt: TextIcon,
    text: TextIcon,

    // 日志
    log: LogIcon,
    out: LogIcon,
    err: LogIcon,

    // Shell + 可执行（合并）
    sh: ShellIcon,
    bash: ShellIcon,
    zsh: ShellIcon,
    fish: ShellIcon,
    bat: ShellIcon,
    cmd: ShellIcon,
    ps1: ShellIcon,
    exe: ShellIcon,
    bin: ShellIcon,
    msi: ShellIcon,
    app: ShellIcon,
    dmg: ShellIcon,
    deb: ShellIcon,
    rpm: ShellIcon,
    appimage: ShellIcon,
};

// ============================================================
// 🔥 统一入口：根据 file 对象返回图标组件
//   file: { name, isDirectory, isLink }
//
//   优先级：
//     1. 目录     → FolderIcon
//     2. 软链接   → SymlinkIcon      ← 新增
//     3. 有扩展名 → EXT_ICON_MAP[ext]
//     4. 兜底     → FileDefaultIcon
// ============================================================
export function getFileIcon(file) {
    if (!file) return FileDefaultIcon;

    if (file.isDirectory) return FolderIcon;
    if (file.isLink) return SymlinkIcon;      // 🔥 用新图标

    const name = file.name || '';
    const dotIndex = name.lastIndexOf('.');
    if (dotIndex <= 0 || dotIndex === name.length - 1) {
        return FileDefaultIcon;
    }

    const ext = name.slice(dotIndex + 1).toLowerCase();
    return EXT_ICON_MAP[ext] || FileDefaultIcon;
}