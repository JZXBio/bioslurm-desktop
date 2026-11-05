// src/components/Transfer/index.jsx

// 传输模块统一出口
// 默认导出 TransferPanel，其余组件具名导出，方便按需引用

// 传输主面板（默认导出）
export { default } from './TransferPanel';

// 文件面板（左/右两侧的文件列表容器）
export { default as FilePane } from './FilePane';

// 路径面包屑 + 工具栏（回退/刷新/新建/向上/快捷跳转）
export { default as PaneBreadcrumb } from './PaneBreadcrumb';

// 文件列表单项（图标 + 名称 + 大小 + 时间，支持重命名编辑）
export { default as FileListItem } from './FileListItem';

// 传输队列容器（过滤标签 + 任务列表）
export { default as TransferQueue } from './TransferQueue';

// 传输队列单项（进度、速度、剩余时间、文件级状态）
export { default as TransferItem } from './TransferItem';