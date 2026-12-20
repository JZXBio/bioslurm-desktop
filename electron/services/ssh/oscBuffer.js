// Keeps only a bounded, incomplete OSC 633/133 prefix between terminal chunks.
//
// The shell-integration parser used to keep ALL trailing non-OSC text as "pending".
// With continuous output (e.g. Python progress prints using '\r'), that buffer grew
// without bound and was re-scanned for every chunk → O(n²) CPU + memory growth that
// froze the main process. Regular output must never be buffered; only a possible
// partial introducer/payload at the very end of a chunk is retained.
const OSC_PREFIXES = ['\u001b]633;', '\u001b]133;'];
export const MAX_PENDING_OSC_LENGTH = 64 * 1024;

export function retainOscCarryover(tail, maxLength = MAX_PENDING_OSC_LENGTH) {
    if (!tail || typeof tail !== 'string') return '';
    if (tail.length > maxLength) return '';

    // An incomplete OSC that already has its \x1b] introducer (possibly including
    // a trailing \x1b that is the first half of the ST terminator) or a partial
    // introducer such as "\x1b]63".
    const baseIntroducer = tail.lastIndexOf('\u001b]');
    if (baseIntroducer >= 0) {
        const candidate = tail.slice(baseIntroducer);
        if (OSC_PREFIXES.some((prefix) => prefix.startsWith(candidate) || candidate.startsWith(prefix))) {
            return candidate.length <= maxLength ? candidate : '';
        }
    }

    // A chunk may end in the middle of the introducer before "]" arrives:
    // "\x1b", "\x1b]" (handled above), etc.
    const lastEsc = tail.lastIndexOf('\u001b');
    if (lastEsc >= 0) {
        const candidate = tail.slice(lastEsc);
        if (candidate.length <= maxLength && OSC_PREFIXES.some((prefix) => prefix.startsWith(candidate))) {
            return candidate;
        }
    }

    return '';
}
