import type { Response } from 'express';

/** Rust reads HTTP chunks until a complete JSON value arrives, with a 60s
 * socket read deadline. Whitespace is valid before JSON and resets that
 * deadline without inventing a progress response or changing the schema. */
export async function writeChatResponse(
  res: Response,
  run: (abortController: AbortController) => Promise<unknown>,
  heartbeatMs = 15_000,
): Promise<void> {
  const abort = new AbortController();
  const close = () => { if (!res.writableEnded) abort.abort(); };
  res.once('close', close);
  const timer = setInterval(() => {
    if (!res.destroyed && !res.writableEnded) {
      if (!res.headersSent) res.status(200).type('application/json');
      res.write(' ');
    }
  }, heartbeatMs);
  timer.unref();
  try {
    const result = await run(abort);
    if (res.destroyed || res.writableEnded) return;
    if (res.headersSent) res.end(JSON.stringify(result));
    else res.json(result);
  } catch (err) {
    if (res.destroyed || res.writableEnded) return;
    const error = { ok: false, error: err instanceof Error ? err.message : String(err) };
    if (res.headersSent) res.end(JSON.stringify(error));
    else res.status(500).json(error);
  } finally {
    clearInterval(timer);
    res.off('close', close);
  }
}
