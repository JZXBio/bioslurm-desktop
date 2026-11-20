'use strict';

const fs = require('fs');
const path = require('path');

function ensureDir(dir) {
    fs.mkdirSync(dir, { recursive: true });
}

function readJson(file, fallback = null) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        return fallback;
    }
}

function writeJsonAtomic(file, value) {
    ensureDir(path.dirname(file));
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(value, null, 2));
    fs.renameSync(temp, file);
}

function appendLine(file, line) {
    ensureDir(path.dirname(file));
    fs.appendFileSync(file, `[${new Date().toISOString()}] ${line}\n`);
}

module.exports = { ensureDir, readJson, writeJsonAtomic, appendLine };
