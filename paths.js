/**
 * Dafeild Studio — on-disk locations. Override with env vars (the test suite does, so it
 * never touches your real studio data). With accounts on, each signed-in user gets their own
 * library and renders folder, chosen by runAs() for the duration of a request.
 */
const fs = require("fs");
const path = require("path");
const { AsyncLocalStorage } = require("async_hooks");

const RENDERS_DIR = path.resolve(process.env.DAFEILD_RENDERS_DIR || path.join(__dirname, "public", "renders"));
// Hosting panels don't expand "~", so do it here
const expandHome = (dir) => dir.replace(/^~(?=$|[\\/])/, require("os").homedir());
const DATA_DIR = path.resolve(expandHome(process.env.DAFEILD_DATA_DIR || path.join(__dirname, "data")));
fs.mkdirSync(RENDERS_DIR, { recursive: true });

const context = new AsyncLocalStorage();
const currentUser = () => context.getStore() || null;
const userDir = () => (currentUser() ? path.join(DATA_DIR, "users", currentUser().id) : null);
// Private renders live under data/, never under public/
const rendersDir = () => (userDir() ? path.join(userDir(), "renders") : RENDERS_DIR);
const stateFile = () => path.join(userDir() || DATA_DIR, "studio-state.json");
function runAs(user, fn) {
  return context.run(user, () => {
    fs.mkdirSync(rendersDir(), { recursive: true });
    return fn();
  });
}
/** The owner's paid provider keys are shared with single-user installs and paying accounts only. */
const serverEnv = () => (currentUser()?.plan === "free" ? {} : process.env);

module.exports = { RENDERS_DIR, DATA_DIR, rendersDir, stateFile, currentUser, runAs, serverEnv };
