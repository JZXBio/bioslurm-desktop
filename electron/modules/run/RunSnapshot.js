// electron/modules/run/RunSnapshot.js
const ACTIVE_STATUSES = new Set(['preparing', 'running', 'pausing', 'paused', 'resuming', 'unknown']);

function deepClone(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
}

export function buildRunSnapshot(record) {
    const config = record?.config || {};
    const flow = config.flow_snapshot || record?.content_json || null;
    if (!flow || typeof flow !== 'object') {
        throw new Error('该作业没有可用的流程快照，请重新保存作业');
    }
    return {
        version: 1,
        runRecordId: record.id,
        flowId: record.command_flow_id || '',
        flowName: record.command_flow_name || '',
        flow: deepClone(flow),
        inputs: deepClone(config.inputs || {}),
        inputMeta: deepClone(config.input_meta || {}),
        preSelections: deepClone(config.pre_selection_values || config.pre_selections || {}),
        resources: deepClone(config.resources || {}),
        commands: deepClone(config.commands || []),
        note: config.note || '',
        frozenAt: Date.now(),
    };
}

export function isActiveStatus(status) {
    return ACTIVE_STATUSES.has(status);
}
