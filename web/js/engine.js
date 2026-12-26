// Talks to Stockfish, which runs in its own worker on the phone.

export class Engine {
  constructor(url = new URL('../vendor/stockfish/stockfish-19-lite-single.js', import.meta.url)) {
    this.worker = new Worker(url);
    this.worker.onmessage = (e) => this.#line(String(e.data));
    this.worker.onerror = () => this.onfail?.();
    this.searching = false;
    this.queued = null;
    this.current = null;
    this.ready = new Promise((ok) => { this.onready = ok; });
    this.#send('uci');
    this.#send('setoption name Hash value 32');
    this.#send('isready');
  }

  #send(text) { this.worker.postMessage(text); }

  #line(text) {
    if (text === 'readyok') { this.onready(); return; }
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
