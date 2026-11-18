// electron/ipc/index.js
import { registerWindowIpc } from './window.js';
import { registerTerminalIpc } from './terminal.js';
import { registerSettingsIpc } from './settings.js';
import { registerFileSelectorIpc } from './fileSelector.js';
import { registerClipboardIpc } from './clipboard.js';
import { registerServerConnectIpc } from './serverConnect/index.js';
import { registerServerUserIpc } from './serverUser/index.js';
import { registerServerUserFavoriteIpc } from './serverUserFavorite/index.js';
import { registerCommandHistoryIpc } from './commandHistory/index.js';
import { registerCommandHistory2Ipc } from './commandHistory2/index.js';
import { registerSshIpc } from './ssh/index.js';
import { registerLocalFsModule } from '../modules/localFs/index.js';
import { registerTransferModule } from '../modules/transfer/index.js';
import { registerFileViewerIpc } from './fileViewer.js';
import { registerCodeFileHistoryIpc } from './codeFileHistory/index.js';
import { registerLocalCodeFileHistoryIpc } from './localCodeFileHistory/index.js';
import { registerTransferHistoryIpc } from './transferHistory/index.js';
import { registerDbManagerIpc } from './dbManager/index.js';
import { registerScannerModule } from '../modules/scanner/index.js';
import { registerSoftwareCommandIpc } from './softwareCommand/index.js';
import { registerSoftwareInterfaceIpc } from './softwareInterface/index.js';
import { registerSoftwareRunIpc } from './softwareRun/index.js';

export function registerAllIpc() {
    registerWindowIpc();
    registerTerminalIpc();
    registerSettingsIpc();
    registerFileSelectorIpc();
    registerClipboardIpc();
    registerServerConnectIpc();
    registerServerUserIpc();
    registerServerUserFavoriteIpc();
    registerCommandHistoryIpc();
    registerCommandHistory2Ipc();
    registerSshIpc();
    registerLocalFsModule();
    registerTransferModule();
    registerScannerModule();
    registerFileViewerIpc();
    registerCodeFileHistoryIpc();
    registerLocalCodeFileHistoryIpc();
    registerTransferHistoryIpc();
    registerDbManagerIpc();
    registerSoftwareCommandIpc();
    registerSoftwareInterfaceIpc();
    registerSoftwareRunIpc();
}