/**
 * Knowledge-graph background scheduler.
 *
 * Scheduling rules:
 * - one daily pass at/after `schedule.time` for the local (or configured IANA
 *   zone) day, once per day; it runs whenever the queue is non-empty, even below
 *   `ingest.minPending`, and catches up after a restart later that day;
 * - while the queue holds at least `ingest.minPending` items and the last run is
 *   older than `ingest.intervalMinutes`, an interval pass tops it up. This is a
 *   deliberate "daily first + rolling supplement" design, not a strict cron;
 * - a failure to persist last-daily.json is throttled in memory (30 min) and a
 *   paid attempt timestamp is kept in memory too, so a broken disk cannot turn
 *   into one paid model call per minute.
 */
import { kgFile, readJsonFile, readKgBudget, readKgConfig, readKgLastDaily, readKgQueue, writeJsonFile } from './kg-store.js';
import { dailyScheduleDue, kgLastAttemptAt, runKgExtraction } from './kg-extract.js';

const DAILY_RETRY_MS = 30 * 60 * 1000;
const INTERVAL_FLOOR_MS = 60 * 1000;

export function startKgScheduler(ctx) {
  let active = true;
  let running = false;
  let dailyAttempt = { day: '', at: 0 };
  const tick = async () => {
    if (!active || running) return;
    running = true;
    try {
      const config = await readKgConfig();
      if (config.enabled !== true || config.ingest.enabled !== true) return;
      const now = new Date();
      const lastDaily = await readKgLastDaily();
      const daily = dailyScheduleDue(config, now, lastDaily.day);
      if (daily.due) {
        const attemptFresh = dailyAttempt.day === daily.day && Date.now() - dailyAttempt.at < DAILY_RETRY_MS;
        if (attemptFresh) return;
        // The daily pass runs even when the pending queue is smaller than
        // ingest.minPending. A restart after the scheduled time catches up once
        // for that local day; with nothing pending the day stays "not yet
        // consolidated" so a batch queued later still gets its daily pass.
        const queue = await readKgQueue();
        if (queue.length === 0) return;
        dailyAttempt = { day: daily.day, at: Date.now() };
        // Persist a running marker before spending model tokens. If that write
        // fails, skip this attempt: otherwise a read-only/full disk would make
        // the minute timer retry the paid call forever.
        try {
          await writeJsonFile(kgFile('last-daily.json'), {
            day: daily.day,
            at: Date.now(),
            status: 'running',
            skipped: null,
            pending: queue.length,
            itemsProcessed: 0,
          });
        } catch (error) {
          return;
        }
        const result = await runKgExtraction(ctx, { manual: false, source: 'daily' });
        const nextDaily = {
          day: daily.day,
          at: Date.now(),
          status: result.ok === true ? (result.skipped ? 'skipped' : 'done') : 'error',
          skipped: typeof result.skipped === 'string' ? result.skipped : null,
          pending: typeof result.pending === 'number' ? result.pending : 0,
          itemsProcessed: typeof result.itemsProcessed === 'number' ? result.itemsProcessed : 0,
        };
        try {
          await writeJsonFile(kgFile('last-daily.json'), nextDaily);
        } catch (error) {
          /* the in-memory dailyAttempt still prevents a retry storm */
        }
        return;
      }
      const queue = await readKgQueue();
      if (queue.length < config.ingest.minPending) return;
      const lastJob = await readJsonFile(kgFile('last-job.json'), 1024 * 1024);
      const lastAt = lastJob && typeof lastJob.at === 'number' ? lastJob.at : 0;
      const lastAttempt = Math.max(lastAt, kgLastAttemptAt());
      if (Date.now() - lastAttempt < Math.max(INTERVAL_FLOOR_MS, config.ingest.intervalMinutes * 60000)) return;
      const budget = await readKgBudget();
      if (budget.inputTokens >= config.budget.maxInputTokens || budget.outputTokens >= config.budget.maxOutputTokens) return;
      if (budget.cny >= config.budget.dailyCny) return;
      await runKgExtraction(ctx, { manual: false });
    } catch (error) {
      /* the background pass stays silent; last-job / scheduler files record failures */
    } finally {
      running = false;
    }
  };
  const first = setTimeout(tick, 30000);
  const timer = setInterval(tick, 60000);
  return () => {
    active = false;
    clearTimeout(first);
    clearInterval(timer);
  };
}
