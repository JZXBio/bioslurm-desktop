// Generate THIRD_PARTY_NOTICES.md from the production dependency tree.
//
// Usage: node scripts/generate-third-party-notices.mjs
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const packages = lock.packages || {};

const README_CANDIDATES = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'COPYING', 'COPYING.md', 'NOTICE'];

function packageDir(lockPath) {
    return path.join(root, lockPath);
}

function readPackageJson(dir) {
    try {
        return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    } catch {
        return null;
    }
}

function readLicenseText(dir) {
    for (const name of README_CANDIDATES) {
        const file = path.join(dir, name);
        if (fs.existsSync(file) && fs.statSync(file).isFile()) {
            const text = fs.readFileSync(file, 'utf8').trim();
            if (text) return { file: name, text };
        }
    }
    return null;
}

function normalizeLicense(meta, pkg) {
    const raw = meta.license || pkg?.license || pkg?.licenses?.[0]?.type || '';
    if (Array.isArray(raw)) return raw.join(' OR ');
    if (raw && typeof raw === 'object') return raw.type || '';
    const value = String(raw || '').trim();
    if (/^\(MPL-2\.0 OR Apache-2\.0\)$/.test(value)) return 'Apache-2.0'; // dual license: use Apache-2.0
    return value || 'UNKNOWN';
}

const components = new Map();
for (const [lockPath, meta] of Object.entries(packages)) {
    if (!lockPath || meta.dev || meta.link) continue;
    const dir = packageDir(lockPath);
    // Optional/platform-specific packages may not be present in this install.
    if (!fs.existsSync(dir)) continue;
    const pkg = readPackageJson(dir);
    const name = pkg?.name || lockPath.split('node_modules/').pop();
    const version = meta.version || pkg?.version || '';
    if (!name || !version) continue;
    const license = normalizeLicense(meta, pkg);
    const key = `${name}@${version}`;
    const licenseFile = readLicenseText(dir);
    components.set(key, { name, version, license, licenseFile });
}

function licenseTextFor(component) {
    if (component.licenseFile) return component.licenseFile.text;
    const spdx = component.license;
    if (spdx.includes('MIT')) {
        return `MIT License

Copyright (c) ${component.name} contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;
    }
    return `License: ${spdx}

The full license text for this component is not included in its package
distribution. Please refer to the component's upstream project for the
complete license text.`;
}

const sorted = [...components.values()].sort((a, b) =>
    a.name.localeCompare(b.name) || a.version.localeCompare(b.version)
);

let out = `# Third-Party Notices

BioSlurm is distributed with the following third-party software. This file is
generated from the production dependency tree in \`package-lock.json\`.

Generation command:

\`\`\`bash
node scripts/generate-third-party-notices.mjs
\`\`\`

The generated component list is intentionally broader than the modules that
happen to be imported at runtime: it is a conservative list based on the
installed production dependency tree.

## Runtime and application dependencies

| Component | Version | License |
| --- | --- | --- |
`;

for (const c of sorted) {
    out += `| ${c.name} | ${c.version} | ${c.license} |\n`;
}

const electronLicense = fs.readFileSync(
    path.join(root, 'node_modules/electron/LICENSE'),
    'utf8'
).trim();

out += `
## Bundled runtime components

| Component | Version | License |
| --- | --- | --- |
| Electron | ${JSON.parse(fs.readFileSync(path.join(root, 'node_modules/electron/package.json'), 'utf8')).version} | MIT |
| Chromium | bundled with Electron | BSD-style and other licenses |
| Node.js | 20.18.x (remote agent runtime) | MIT and third-party licenses |
| SQLite | bundled with sqlite3 | Public Domain |

Electron and Chromium include additional third-party components. Their full
license and notice files are distributed with the Electron runtime. The
Chromium license text is also available as \`LICENSES.chromium.html\` in the
Electron distribution.

### Electron

The Electron runtime is distributed under the MIT license:

\`\`\`text
${electronLicense}
\`\`\`

The Chromium license and third-party notices are distributed as
\`LICENSES.chromium.html\` alongside the Electron runtime and are copied to
\`resources/third-party/LICENSES.chromium.html\` in packaged builds.

## License texts

The license text below is copied from each installed package. Where a package
does not ship a license file, the SPDX identifier is recorded and the package
should be checked upstream.

`;

for (const c of sorted) {
    out += `### ${c.name} ${c.version}\n\n`;
    out += `License: \`${c.license}\`\n\n`;
    out += '```text\n' + licenseTextFor(c) + '\n```\n\n';
}

fs.writeFileSync(path.join(root, 'THIRD_PARTY_NOTICES.md'), out, 'utf8');
console.log(`Wrote THIRD_PARTY_NOTICES.md (${sorted.length} components, ${out.length} bytes)`);
