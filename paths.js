/**
 * Dafeild Studio — on-disk locations. Override with env vars (the test suite does, so it
 * never touches your real studio data).
 */
const fs = require("fs");
const path = require("path");

const RENDERS_DIR = path.resolve(process.env.DAFEILD_RENDERS_DIR || path.join(__dirname, "public", "renders"));
const DATA_DIR = path.resolve(process.env.DAFEILD_DATA_DIR || path.join(__dirname, "data"));
fs.mkdirSync(RENDERS_DIR, { recursive: true });

module.exports = { RENDERS_DIR, DATA_DIR, STATE_FILE: path.join(DATA_DIR, "studio-state.json") };
