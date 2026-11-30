# Third-Party Notices

BioSlurm is distributed with the following third-party software. This file
records the direct runtime components and their licenses. Transitive
dependencies retain their own license files in the installed application.

## Runtime dependencies

| Component | Version | License |
| --- | --- | --- |
| @tanstack/react-virtual | 3.14.x | MIT |
| ace-builds | 1.44.x | BSD-3-Clause |
| axios | 1.20.x | MIT |
| electron-updater | 6.8.x | MIT |
| monaco-editor | 0.56.x | MIT |
| pdfjs-dist | 4.7.x | Apache-2.0 |
| react / react-dom | 19.2.x | MIT |
| react-router-dom | 7.18.x | MIT |
| sqlite3 | 6.0.x | MIT |
| ssh2 | 1.17.x | MIT |
| xterm | 5.3.x | MIT |
| xterm-addon-fit | 0.8.x | MIT |
| xterm-addon-web-links | 0.9.x | MIT |
| zustand | 5.0.x | MIT |

## Runtime and bundled software

| Component | Version | License |
| --- | --- | --- |
| Electron | 34.5.x | MIT |
| Chromium | bundled with Electron | BSD-style and other licenses |
| Node.js | 20.18.x (remote agent runtime) | MIT and third-party licenses |
| SQLite | bundled with sqlite3 | Public Domain |

Electron and Chromium include additional third-party components. Their
license texts are available in the Electron distribution and in the
application resources.

## Apache-2.0 components

`pdfjs-dist` is licensed under the Apache License, Version 2.0. The full
Apache License text is included in the repository root as `LICENSE`.

## BSD-3-Clause component

`ace-builds` is licensed under the BSD 3-Clause License. Its license text is
available in `node_modules/ace-builds/LICENSE`.

## MIT components

The MIT-licensed components are distributed under the following notice:

```text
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
SOFTWARE.
```

Copyright notices for individual MIT components remain with their respective
authors. Refer to each package's `LICENSE` file for the exact copyright line.
