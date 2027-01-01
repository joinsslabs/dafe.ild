/**
 * Dafeild Studio — background renders. Hosts often cut off requests that run for minutes, so a page
 * can ask for a job id instead and poll it. Also limits how many renders run at once.
 */
const { AsyncResource } = require("async_hooks");
const crypto = require("crypto");
const { currentUser } = require("./paths");

const MAX_RUNNING = Math.max(1, Number(process.env.DAFEILD_MAX_RENDERS) || 2);
const MAX_PER_OWNER = 10;
const KEEP_MS = 60 * 60000;
const jobs = new Map();
const queue = [];
let running = 0;

function next() {
  while (running < MAX_RUNNING && queue.length) {
    running++;
    queue.shift()().finally(() => {
      running--;
      next();
    });
  }
}

const owner = () => currentUser()?.id || "local";

/** Queues work() (resolving to {status, body}) and returns its id, or null when this user has too many. */
function start(work) {
  for (const [id, job] of jobs) if (job.finishedAt && Date.now() - job.finishedAt > KEEP_MS) jobs.delete(id);
  const who = owner();
  if ([...jobs.values()].filter((j) => j.owner === who && !j.finishedAt).length >= MAX_PER_OWNER) return null;
  const id = crypto.randomBytes(12).toString("hex");
  const job = { owner: who };
  jobs.set(id, job);
  // bind() keeps the signed-in user's folders while the job waits its turn
  queue.push(
    AsyncResource.bind(async () => {
      try {
        job.result = await work();
      } catch (err) {
        job.result = { status: err.statusCode || 500, body: { error: err.message } };
      }
      job.finishedAt = Date.now();
    })
  );
  next();
  return id;
}

/** {done:false}, {done:true, status, body}, or null for a job that is unknown or someone else's. */
function get(id) {
  const job = jobs.get(id);
  if (!job || job.owner !== owner()) return null;
  return job.result ? { done: true, ...job.result } : { done: false };
}

module.exports = { start, get };
