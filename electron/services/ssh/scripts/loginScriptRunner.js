// electron/services/ssh/scripts/loginScriptRunner.js
//
// Production wiring for login scripts: pure logic lives in
// loginScriptManager.js (testable with injected config), this file connects it
// to the current SSH connection config/state.
//
// A login script runs once for every newly created shell when the saved site
// has loginScript.enabled + steps. See loginScriptManager.js for step/escape
// semantics and security notes. The engine never logs expect/send content.

import {
    getCurrentConnectionConfig,
    onConnectionStateChange,
} from '../SSHConnectionPool.js';
import { createLoginScriptManager } from './loginScriptManager.js';

export {
    decodeSendEscapes,
    prepareSendText,
    buildEngineSteps,
    createLoginScriptManager,
} from './loginScriptManager.js';

const manager = createLoginScriptManager({
    getConfig: getCurrentConnectionConfig,
    subscribe: onConnectionStateChange,
});

export const maybeStartLoginScript = manager.maybeStartLoginScript;
export const feedLoginScript = manager.feedLoginScript;
export const disposeLoginScript = manager.disposeLoginScript;
export const disposeAllLoginScripts = manager.disposeAllLoginScripts;
export const getActiveLoginScriptIds = manager.getActiveLoginScriptIds;
