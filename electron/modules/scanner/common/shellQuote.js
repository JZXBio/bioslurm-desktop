// electron/modules/scanner/common/shellQuote.js

const shellQuote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

export { shellQuote };