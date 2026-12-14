import { useCallback, useEffect, useMemo, useState } from 'react';

const STORAGE_PREFIX = 'bioslurm_run_sample_names:';
const CHANGE_EVENT = 'bioslurm-sample-names-changed';
const SAMPLE_FILE_EXT = /\.(?:fastq|fq|fastq\.gz|fq\.gz|bam|sam|sra|fa|fasta|fna|gff3?|gtf|txt|csv|tsv)$/i;

const sampleBaseName = (value) => {
    const base = String(value || '').replace(/\\/g, '/').split('/').pop() || '';
    return base.replace(SAMPLE_FILE_EXT, '');
};

const longestCommonPrefix = (values) => {
    if (values.length === 0) return '';
    let prefix = values[0];
    for (const value of values.slice(1)) {
        let index = 0;
        while (index < prefix.length && index < value.length && prefix[index] === value[index]) index += 1;
        prefix = prefix.slice(0, index);
        if (!prefix) break;
    }
    return prefix.replace(/[_\-.\s]+$/, '');
};

export function sampleKeyOf(sample) {
    return String(sample?.sampleKey || sample?.key || sample?.sample_key || sample?.label || '');
}

export function readSampleNames(runId) {
    if (!runId) return {};
    try {
        const parsed = JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}${runId}`) || '{}');
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

export function writeSampleName(runId, sampleKey, name) {
    if (!runId || !sampleKey) return;
    const current = readSampleNames(runId);
    const value = String(name || '').trim();
    if (value) current[sampleKey] = value;
    else delete current[sampleKey];
    try {
        if (Object.keys(current).length === 0) localStorage.removeItem(`${STORAGE_PREFIX}${runId}`);
        else localStorage.setItem(`${STORAGE_PREFIX}${runId}`, JSON.stringify(current));
    } catch { /* ignore */ }
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { runId } }));
}

export function inferSampleNames(samples) {
    const list = (samples || []).filter(Boolean);
    const maps = list.map((sample) => sample.inputs || {});
    const keys = [...new Set(maps.flatMap((inputs) => Object.keys(inputs)))];
    const variableKeys = keys.filter((key) => new Set(maps.map((inputs) => String(inputs[key] ?? ''))).size > 1);
    const explicitKeys = variableKeys.filter((key) => /sample.*name|name.*sample|sample$|^name$|^id$/i.test(key));
    const info = {};
    for (const sample of list) {
        const inputs = sample.inputs || {};
        const explicitValues = explicitKeys.map((key) => sampleBaseName(inputs[key])).filter(Boolean);
        const variableValues = variableKeys.map((key) => sampleBaseName(inputs[key])).filter(Boolean);
        const allValues = variableKeys.length > 0
            ? variableValues
            : Object.values(inputs).map(sampleBaseName).filter(Boolean);
        const common = longestCommonPrefix(allValues);
        const candidates = [
            ...explicitValues,
            common,
            ...variableValues,
            ...allValues,
        ].filter((value) => value && value.length >= 2);
        const key = sampleKeyOf(sample);
        info[key] = {
            candidates: [...new Set(candidates)],
            inferred: candidates[0] || key,
        };
    }
    return info;
}

export function useRunSampleNames(runId, samples) {
    const [overrides, setOverrides] = useState(() => readSampleNames(runId));

    useEffect(() => {
        setOverrides(readSampleNames(runId));
        const onChange = () => setOverrides(readSampleNames(runId));
        window.addEventListener(CHANGE_EVENT, onChange);
        return () => window.removeEventListener(CHANGE_EVENT, onChange);
    }, [runId]);

    const info = useMemo(() => inferSampleNames(samples), [samples]);

    const getSampleName = useCallback((sampleOrKey) => {
        const key = typeof sampleOrKey === 'string' ? sampleOrKey : sampleKeyOf(sampleOrKey);
        return overrides[key] || info[key]?.inferred || key;
    }, [info, overrides]);

    const getCandidates = useCallback((sampleOrKey) => {
        const key = typeof sampleOrKey === 'string' ? sampleOrKey : sampleKeyOf(sampleOrKey);
        return info[key]?.candidates || [];
    }, [info]);

    const setSampleName = useCallback((sampleKey, name) => {
        writeSampleName(runId, sampleKey, name);
    }, [runId]);

    return { getSampleName, getCandidates, setSampleName };
}
