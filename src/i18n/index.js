import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import zhCN from './locales/zh-CN';
import enUS from './locales/en-US';
import zhTW from './locales/zh-TW';
import jaJP from './locales/ja-JP';
import koKR from './locales/ko-KR';
import deDE from './locales/de-DE';
import frFR from './locales/fr-FR';
import esES from './locales/es-ES';
import ruRU from './locales/ru-RU';
import ptBR from './locales/pt-BR';
import rail from './rail';
import fileManager from './fileManager';
import contextMenu from './contextMenu';
import fileDialogs from './fileDialogs';
import archiveDialogs from './archiveDialogs';
import newItemDialog from './newItemDialog';
import fileItems from './fileItems';
import fileSidebar from './fileSidebar';
import fileView from './fileView';
import permissionsDialog from './permissionsDialog';
import propertiesDialog from './propertiesDialog';
import propertiesModes from './propertiesModes';
import taskStatus from './taskStatus';
import clipboardStatus from './clipboardStatus';
import slurmConfig from './slurmConfig';
import settingsPage from './settingsPage';
import settingsSubpages from './settingsSubpages';
import databaseSetting from './databaseSetting';
import serverQueue from './serverQueue';
import serverConfigSections from './serverConfigSections';
import serverMetrics from './serverMetrics';
import serverMetricsMore from './serverMetricsMore';
import homePage from './homePage';
import runModeConfig from './runModeConfig';
import runProgress from './runProgress';
import runProgressTime from './runProgressTime';
import runProgressFiles from './runProgressFiles';
import runProgressExtra from './runProgressExtra';
import runHistory from './runHistory';
import runAudit from './runAudit';
import flowCleanup from './flowCleanup';
import serverSelect from './serverSelect';
import serverSelectExtra from './serverSelectExtra';
import serverEditor from './serverEditor';
import connection from './connection';
import serverCredentials from './serverCredentials';
import serverStats from './serverStats';
import commonDialogs from './commonDialogs';
import transferPanel from './transferPanel';
import transferChrome from './transferChrome';
import transferQueue from './transferQueue';
import transferFilePane from './transferFilePane';
import transferItem from './transferItem';
import transferDialog from './transferDialog';
import commandHistory from './commandHistory';
import commandHistoryExtra from './commandHistoryExtra';
import fileViewer from './fileViewer';
import fileViewerMore from './fileViewerMore';
import terminalContent from './terminalContent';
import desktopManager from './desktopManager';
import desktopConfig from './desktopConfig';
import codeToolbar from './codeToolbar';
import codeSettings from './codeSettings';
import navigatePanel from './navigatePanel';
import codeToolbarAce from './codeToolbarAce';
import codeShortcuts from './codeShortcuts';
import codeHistoryPanel from './codeHistoryPanel';
import codeHistoryPanelExtra from './codeHistoryPanelExtra';
import softwareDocker from './softwareDocker';
import softwareShared from './softwareShared';
import softwareCondaPython from './softwareCondaPython';
import softwareOther from './softwareOther';
import softwareOtherExtra from './softwareOtherExtra';
import softwareEmpty from './softwareEmpty';
import flowEditor from './flowEditor';
import flowEditorExtra from './flowEditorExtra';
import flowRouteSplit from './flowRouteSplit';
import flowPaletteMeta from './flowPaletteMeta';
import flowFileWindow from './flowFileWindow';
import flowSample from './flowSample';
import flowExtractor from './flowExtractor';
import flowIOSlots from './flowIOSlots';
import flowIOSlotsExtra from './flowIOSlotsExtra';
import flowCanvas from './flowCanvas';
import flowCanvasExtra from './flowCanvasExtra';
import commandEditor from './commandEditor';
import commandEditorExtra from './commandEditorExtra';
import workspaceTabs from './workspaceTabs';
import autoDetect from './autoDetect';
import activationFields from './activationFields';
import fileTaskQueue from './fileTaskQueue';
import fileTaskQueueExtra from './fileTaskQueueExtra';
import fileManagerActions from './fileManagerActions';
import transferHistory from './transferHistory';
import scriptCodeEditor from './scriptCodeEditor';
import editorChrome from './editorChrome';
import serverConfigPanel from './serverConfigPanel';
import codeManagerChrome from './codeManagerChrome';
import codeManagerChromeExtra from './codeManagerChromeExtra';
import codeFileTree from './codeFileTree';
import codeFileTreeExtra from './codeFileTreeExtra';
import localCodeManager from './localCodeManager';
import localCodeManagerExtra from './localCodeManagerExtra';
import fileTreeStore from './fileTreeStore';
import taskStore from './taskStore';
import transferHistoryExtra from './transferHistoryExtra';
import codeManagerMisc from './codeManagerMisc';
import softwareBaseUi from './softwareBaseUi';
import appShell from './appShell';
import editorCommon from './editorCommon';
import sharedUi from './sharedUi';
import miscUi from './miscUi';
import finalUi from './finalUi';
import finalUiExtra from './finalUiExtra';
import finalUiExtra2 from './finalUiExtra2';
import statusCodes from './statusCodes';
import codeEditorStatusBar from './codeEditorStatusBar';
import softwareRunInputs from './softwareRunInputs';
import softwareRunInputsExtra from './softwareRunInputsExtra';
import softwareRunStatus from './softwareRunStatus';
import softwareRunMain from './softwareRunMain';
import softwareRunMainExtra from './softwareRunMainExtra';
import softwareRunEditor from './softwareRunEditor';
import softwareRunEditorExtra from './softwareRunEditorExtra';
import softwareRunPicker from './softwareRunPicker';
import softwareRunMisc from './softwareRunMisc';
import commandFlowFilters from './commandFlowFilters';
import softwareInterfaceDetect from './softwareInterfaceDetect';
import softwareInterfaceDetectExtra from './softwareInterfaceDetectExtra';
import softwareInterfaceEditor from './softwareInterfaceEditor';
import softwareInterfaceUi from './softwareInterfaceUi';
import softwareInterfaceForm from './softwareInterfaceForm';
import softwareInterfaceFormExtra from './softwareInterfaceFormExtra';
import softwareInterfaceList from './softwareInterfaceList';
import softwareInterfaceActions from './softwareInterfaceActions';
import softwareInterfaceActionsExtra from './softwareInterfaceActionsExtra';
import codeEditorStore from './codeEditorStore';
import servicesCommon from './servicesCommon';
import commandEditorComponents from './commandEditorComponents';
import commandEditorComponentsExtra from './commandEditorComponentsExtra';
import paramVarList from './paramVarList';
import paramVarListExtra from './paramVarListExtra';

export const LANGUAGE_STORAGE_KEY = 'bioslurm_language';
export const FALLBACK_LANGUAGE = 'zh-CN';

export const LANGUAGES = [
    { code: 'zh-CN', label: '简体中文' },
    { code: 'zh-TW', label: '繁體中文' },
    { code: 'en-US', label: 'English' },
    { code: 'ja-JP', label: '日本語' },
    { code: 'ko-KR', label: '한국어' },
    { code: 'de-DE', label: 'Deutsch' },
    { code: 'fr-FR', label: 'Français' },
    { code: 'es-ES', label: 'Español' },
    { code: 'ru-RU', label: 'Русский' },
    { code: 'pt-BR', label: 'Português' },
];

const localeBases = {
    'zh-CN': zhCN,
    'en-US': enUS,
    'zh-TW': zhTW,
    'ja-JP': jaJP,
    'ko-KR': koKR,
    'de-DE': deDE,
    'fr-FR': frFR,
    'es-ES': esES,
    'ru-RU': ruRU,
    'pt-BR': ptBR,
};

const namespaces = {
    rail,
    fileManager,
    fileContextMenu: contextMenu,
    newItemDialog,
    fileItems,
    fileSidebar,
    fileView,
    permissionsDialog,
    taskStatus,
    clipboardStatus,
    slurmConfig,
    settingsPage,
    settingsSubpages,
    databaseSetting,
    serverQueue,
    serverConfigSections,
    serverMetrics,
    serverMetricsMore,
    homePage,
    runModeConfig,
    runProgress,
    runProgressTime,
    runProgressFiles,
    runProgressExtra,
    runHistory,
    runAudit,
    flowCleanup,
    serverSelect,
    serverSelectExtra,
    serverEditor,
    connection,
    serverCredentials,
    serverStats,
    commonDialogs,
    transferPanel,
    transferChrome,
    transferQueue,
    transferFilePane,
    transferItem,
    transferDialog,
    commandHistory,
    fileViewer,
    fileViewerMore,
    terminalContent,
    desktopManager,
    desktopConfig,
    codeToolbar,
    codeSettings,
    navigatePanel,
    codeToolbarAce,
    codeShortcuts,
    codeHistoryPanel,
    softwareDocker,
    softwareShared,
    softwareCondaPython,
    softwareOther,
    softwareEmpty,
    flowEditor,
    flowRouteSplit,
    flowPaletteMeta,
    flowFileWindow,
    flowSample,
    flowExtractor,
    flowIOSlots,
    flowCanvas,
    commandEditor,
    workspaceTabs,
    autoDetect,
    activationFields,
    fileTaskQueue,
    zhCN,
    enUS,
    zhTW,
    jaJP,
    koKR,
    deDE,
    frFR,
    esES,
    ruRU,
    ptBR,
    archiveDialogs,
    propertiesModes,
    commandHistoryExtra,
    codeHistoryPanelExtra,
    softwareOtherExtra,
    flowEditorExtra,
    flowIOSlotsExtra,
    flowCanvasExtra,
    commandEditorExtra,
    fileTaskQueueExtra,
    transferHistory,
    scriptCodeEditor,
    editorChrome,
    serverConfigPanel,
    codeManagerChromeExtra,
    codeFileTreeExtra,
    localCodeManagerExtra,
    fileTreeStore,
    taskStore,
    transferHistoryExtra,
    codeManagerMisc,
    softwareBaseUi,
    appShell,
    editorCommon,
    sharedUi,
    miscUi,
    finalUi,
    finalUiExtra,
    finalUiExtra2,
    codeEditorStatusBar,
    softwareRunInputsExtra,
    softwareRunStatus,
    softwareRunMainExtra,
    softwareRunEditorExtra,
    softwareRunPicker,
    softwareRunMisc,
    commandFlowFilters,
    softwareInterfaceDetectExtra,
    softwareInterfaceEditor,
    softwareInterfaceUi,
    softwareInterfaceFormExtra,
    softwareInterfaceList,
    softwareInterfaceActionsExtra,
    codeEditorStore,
    servicesCommon,
    commandEditorComponentsExtra,
    paramVarListExtra,
    statusCodes,
};

function buildTranslation(code) {
    const translation = { ...localeBases[code] };
    for (const [name, module] of Object.entries(namespaces)) {
        translation[name] = module[code];
    }
    translation.fileDialogs = { ...fileDialogs[code], ...archiveDialogs[code] };
    translation.propertiesDialog = { ...propertiesDialog[code], ...propertiesModes[code] };
    translation.commandHistory = { ...commandHistory[code], ...commandHistoryExtra[code] };
    translation.codeHistoryPanel = { ...codeHistoryPanel[code], ...codeHistoryPanelExtra[code] };
    translation.softwareOther = { ...softwareOther[code], ...softwareOtherExtra[code] };
    translation.flowEditor = { ...flowEditor[code], ...flowEditorExtra[code] };
    translation.flowIOSlots = { ...flowIOSlots[code], ...flowIOSlotsExtra[code] };
    translation.flowCanvas = { ...flowCanvas[code], ...flowCanvasExtra[code] };
    translation.commandEditor = { ...commandEditor[code], ...commandEditorExtra[code] };
    translation.fileTaskQueue = { ...fileTaskQueue[code], ...fileTaskQueueExtra[code] };
    translation.fileManagerActions = fileManagerActions[code];
    translation.codeFileTree = { ...codeFileTree[code], ...codeFileTreeExtra[code] };
    translation.codeManagerChrome = { ...codeManagerChrome[code], ...codeManagerChromeExtra[code] };
    translation.softwareRunInputs = { ...softwareRunInputs[code], ...softwareRunInputsExtra[code] };
    translation.softwareRunMain = { ...softwareRunMain[code], ...softwareRunMainExtra[code] };
    translation.softwareInterfaceDetect = { ...softwareInterfaceDetect[code], ...softwareInterfaceDetectExtra[code] };
    translation.softwareInterfaceForm = { ...softwareInterfaceForm[code], ...softwareInterfaceFormExtra[code] };
    translation.softwareInterfaceActions = { ...softwareInterfaceActions[code], ...softwareInterfaceActionsExtra[code] };
    translation.commandEditorComponents = { ...commandEditorComponents[code], ...commandEditorComponentsExtra[code] };
    translation.paramVarList = { ...paramVarList[code], ...paramVarListExtra[code] };
    translation.localCodeManager = { ...localCodeManager[code], ...localCodeManagerExtra[code] };
    translation.transferHistory = { ...transferHistory[code], ...transferHistoryExtra[code] };
    translation.finalUi = { ...finalUi[code], ...finalUiExtra[code], ...finalUiExtra2[code] };
    translation.softwareRunEditor = { ...softwareRunEditor[code], ...softwareRunEditorExtra[code] };
    return translation;
}

export const resources = Object.fromEntries(
    LANGUAGES.map(({ code }) => [code, { translation: buildTranslation(code) }])
);

function normalizeLanguage(value) {
    if (!value) return '';
    if (resources[value]) return value;
    const lower = String(value).toLowerCase();
    if (lower.startsWith('zh-tw') || lower.startsWith('zh-hk') || lower.startsWith('zh-hant')) return 'zh-TW';
    if (lower.startsWith('zh')) return 'zh-CN';
    if (lower.startsWith('en')) return 'en-US';
    if (lower.startsWith('ja')) return 'ja-JP';
    if (lower.startsWith('ko')) return 'ko-KR';
    if (lower.startsWith('de')) return 'de-DE';
    if (lower.startsWith('fr')) return 'fr-FR';
    if (lower.startsWith('es')) return 'es-ES';
    if (lower.startsWith('ru')) return 'ru-RU';
    if (lower.startsWith('pt')) return 'pt-BR';
    return '';
}

function initialLanguage() {
    try {
        const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY);
        const normalized = normalizeLanguage(saved);
        if (normalized) return normalized;
    } catch { /* ignore */ }

    try {
        const normalized = normalizeLanguage(navigator.language);
        if (normalized) return normalized;
    } catch { /* ignore */ }

    return FALLBACK_LANGUAGE;
}

i18n
    .use(initReactI18next)
    .init({
        resources,
        lng: initialLanguage(),
        fallbackLng: FALLBACK_LANGUAGE,
        interpolation: { escapeValue: false },
        returnNull: false,
    });

const applyDocumentLanguage = (language) => {
    try {
        document.documentElement.lang = language;
    } catch { /* ignore */ }
};

applyDocumentLanguage(i18n.language);

i18n.on('languageChanged', (language) => {
    applyDocumentLanguage(language);
    try {
        localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
    } catch { /* ignore */ }
});

export default i18n;
