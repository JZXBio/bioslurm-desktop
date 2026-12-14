// electron/modules/run/RunValidation.js
export function validateRunRecord(record) {
    const errors = [];
    if (!record) return ['作业不存在'];
    const config = record.config || {};
    if (!record.command_flow_id) errors.push('未选择命令流程');
    if (!config.flow_snapshot || typeof config.flow_snapshot !== 'object') {
        errors.push('流程快照为空，请重新保存作业');
    }
    if (!config.intermediate_dir) errors.push('未设置中间目录');
    if (!['direct', 'background', 'slurm'].includes(config.run_mode || 'direct')) {
        errors.push('不支持的运行方式');
    }
    return errors;
}

export function validatePlan(plan) {
    if (!plan || !Array.isArray(plan.samples) || plan.samples.length === 0) {
        return ['没有生成任何样本'];
    }
    for (const sample of plan.samples) {
        if (!Array.isArray(sample.tasks) || sample.tasks.length === 0) {
            return [`样本 ${sample.sampleKey} 没有可执行任务`];
        }
        for (const task of sample.tasks) {
            if (!['branch', 'merge', 'extractor', 'reference', 'flow', 'output', 'cleanup'].includes(task.kind) && !task.command) return [`任务 ${task.logicalPath || task.nodeId} 命令为空`];
            if (!['branch', 'merge', 'extractor', 'reference', 'flow', 'output', 'cleanup'].includes(task.kind)) {
                const dynamicNames = new Set(Object.keys(task.dynamicValues || {}));
                for (const ref of Object.values(task.dynamicValues || {})) {
                    for (const value of [ref?.token, ...(ref?.tokens || []), ref?.extractorTaskKey, ref?.commandTaskKey]) {
                        const text = String(value || '');
                        if (text) {
                            dynamicNames.add(text);
                            dynamicNames.add(text.replace(/^\[|\]$/g, ''));
                            dynamicNames.add(`[${text.replace(/^\[|\]$/g, '')}]`);
                        }
                    }
                }
                for (const token of task.dynamicTokens || []) {
                    const text = String(token || '');
                    if (!text) continue;
                    dynamicNames.add(text);
                    dynamicNames.add(text.replace(/^\[|\]$/g, ''));
                }
                const unresolved = (task.unresolved || []).filter((name) => {
                    const text = String(name || '');
                    if (Object.keys(task.dynamicValues || {}).length > 0
                        && /^__EXTRACTOR_|^__MERGE_/.test(text)) return false;
                    return !task.dynamicValues?.[name] && !dynamicNames.has(text)
                        && !dynamicNames.has(text.replace(/^\[|\]$/g, ''))
                        && !dynamicNames.has(`[${text.replace(/^\[|\]$/g, '')}]`);
                });
                if (unresolved.length > 0) {
                    return [`任务 ${task.logicalPath || task.nodeId} 存在未解析占位符：${unresolved.join(', ')}`];
                }
            }
        }
    }
    if ((Number(plan.maxParallelSamples) || 1) < 1) return ['样本并发数必须大于 0'];
    return [];
}
