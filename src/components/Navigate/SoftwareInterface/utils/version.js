export function normalizeVersionLabel(value) {
    return String(value || '')
        .trim()
        .replace(/^v(?=\d)/i, '')
        .replace(/[-_.](?:centos|rhel|ubuntu|debian|fedora|alpine|linux|darwin|macos|osx|windows?)\d*(?:[-_.].*)?$/i, '');
}
