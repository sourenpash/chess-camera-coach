// Talks to Stockfish, which runs in its own worker on the phone.

const SCRIPT = new URL('../vendor/stockfish/stockfish-19-lite-single.js', import.meta.url).href;
const WASM = SCRIPT.replace(/js$/, 'wasm');

/** Start a worker and wait until Stockfish says it is ready. */
function launch(script, wasm, patience = 40000) {
  return new Promise((ok, fail) => {
    // The engine takes the address of its WebAssembly file from the hash.
    const worker = new Worker(`${script}#${encodeURIComponent(wasm)}`);
    const timer = setTimeout(() => { worker.terminate(); fail(new Error('no answer')); }, patience);
    worker.onerror = (e) => { clearTimeout(timer); worker.terminate(); fail(new Error(e.message || 'did not load')); };
    worker.onmessage = (e) => { if (e.data === 'readyok') { clearTimeout(timer); worker.onerror = null; ok(worker); } };
    for (const line of ['uci', 'setoption name Hash value 32', 'isready']) worker.postMessage(line);
  });
}

/** Some web views will not load a worker's files, so fetch them here instead. */
async function launchFromMemory() {
  const [js, wasm] = await Promise.all([SCRIPT, WASM].map((u) => fetch(u).then((r) => r.arrayBuffer())));
  const url = (data, type) => URL.createObjectURL(new Blob([data], { type }));
  return launch(url(js, 'text/javascript'), url(wasm, 'application/wasm'));
}

/** The ordinary way first; the second joins in if that fails or drags on. */
function launchEither() {
  return new Promise((ok, fail) => {
    let won = false, backup = null;
    const win = (worker) => {
      if (won) { worker.terminate(); return; }
      won = true;
      clearTimeout(timer);
      ok(worker);
    };
    const second = () => (backup ||= launchFromMemory().then(win));
    const timer = setTimeout(() => second().catch(() => {}), 5000);
    launch(SCRIPT, WASM).then(win, () => second().catch(fail));
  });
}

export class Engine {
  constructor() {
    this.worker = null;
    this.searching = false;
    this.queued = null;
    this.current = null;
    this.ready = launchEither().then((w) => {
      this.worker = w;
      w.onmessage = (e) => this.#line(String(e.data));
      if (this.queued) { const next = this.queued; this.queued = null; this.#start(next); }
    });
  }

  #send(text) { this.worker.postMessage(text); }

  #line(text) {
    if (text.startsWith('bestmove')) {
      const job = this.current;
      this.searching = false; this.current = null;
      if (job && !job.dropped) job.done(text.split(' ')[1]);
      if (this.queued) { const next = this.queued; this.queued = null; this.#start(next); }
      return;
    }
    const job = this.current;
    if (!job || job.dropped || !text.startsWith('info') || !text.includes(' pv ') || /(upper|lower)bound/.test(text)) return;
    const depth = +/ depth (\d+)/.exec(text)[1];
    const [, kind, value] = / score (cp|mate) (-?\d+)/.exec(text);
    job.info({ depth, kind, value: +value, pv: text.split(' pv ')[1].trim().split(' ') });
  }

  #start(job) {
    this.current = job; this.searching = true;
    this.#send(`position fen ${job.start}${job.moves.length ? ` moves ${job.moves.join(' ')}` : ''}`);
    this.#send(`go movetime ${job.time}`);
  }

  /**
   * Think about a position, replacing whatever it was thinking about.
   * info is called as the search deepens; done once with the final move.
   */
  think({ start, moves = [], time = 3000, info, done = () => {} }) {
    const job = { start, moves, time, info, done, dropped: false };
    if (!this.worker) { this.queued = job; return; }
    if (!this.searching) { this.#start(job); return; }
    this.current.dropped = true;
    this.queued = job;
    this.#send('stop');
  }

  stop() {
    this.queued = null;
    if (this.searching) { this.current.dropped = true; this.#send('stop'); }
  }
}
