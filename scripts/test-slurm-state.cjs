const assert = require('assert');

(async () => {
    const { normalizeSlurmState } = await import('../electron/modules/run/SlurmState.js');
    assert.strictEqual(normalizeSlurmState('PENDING').status, 'submitted');
    assert.strictEqual(normalizeSlurmState('RUNNING').status, 'running');
    assert.strictEqual(normalizeSlurmState('COMPLETED').status, 'completed');
    assert.strictEqual(normalizeSlurmState('FAILED').status, 'failed');
    assert.strictEqual(normalizeSlurmState('CANCELLED by 1000').status, 'canceled');
    assert.strictEqual(normalizeSlurmState('TIMEOUT').status, 'failed');
    assert.strictEqual(normalizeSlurmState('OUT_OF_MEMORY').status, 'failed');
    assert.strictEqual(normalizeSlurmState('').status, '');
    console.log('slurm state tests passed');
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
