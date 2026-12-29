// Lets replays run side by side, one of them alone once it writes: a request that writes is held
// until no other replay is looking. With a reset, the data is put back before the next one looks, so
// that all see it as the reset left it.
export type Gate = <T>(work: (write: () => Promise<void>) => Promise<T>) => Promise<T>;

// Lets every replay write when it wants to, and puts the data back only when asked: for pages that go
// on from where they are, which do not stop for one another. What they recorded is walked again later.
export function openData(reset?: () => Promise<void>) {
  let dirty = reset !== undefined;
  let pending: Promise<void> | undefined;
  const gate: Gate = (work) =>
    work(async () => {
      await pending;
      dirty = reset !== undefined;
    });
  const clean = () =>
    (pending ??= dirty
      ? reset!()
          .then(() => void (dirty = false))
          .finally(() => (pending = undefined))
      : undefined) ?? Promise.resolve();
  return { gate, clean };
}

export function dataGate(limit: number, reset?: () => Promise<void>): Gate {
  let reading = 0;
  // Replays waiting to write, and whether one is writing or resetting now.
  let queued = 0;
  let writing = false;
  let dirty = reset !== undefined;
  const waiting: (() => void)[] = [];
  const wake = () => waiting.splice(0).forEach((resume) => resume());
  // Each caller tests its condition in a loop of its own and claims its turn in the same step: an
  // await between the two would let several through.
  const change = () => new Promise<void>((resume) => waiting.push(resume));
  const restore = async () => {
    if (!dirty || !reset) return;
    await reset!();
    dirty = false;
  };

  return async (work) => {
    while (writing || queued || reading >= limit || (dirty && reading > 0)) await change();
    if (dirty) {
      writing = true;
      try {
        await restore();
      } finally {
        writing = false;
        wake();
      }
    }
    reading++;

    let asked: Promise<void> | undefined;
    let holds = false;
    let over = false;
    async function acquire() {
      reading--;
      queued++;
      wake();
      while (!over && (writing || reading > 0)) await change();
      queued--;
      if (over) throw new Error('the replay ended before it could write');
      writing = holds = true;
      // A writer before this one changed the data; what this one saw so far is what a reset gives.
      await restore();
      dirty = reset !== undefined;
    }
    const write = () => (asked ??= acquire());

    try {
      return await work(write);
    } finally {
      over = true;
      if (!asked) reading--;
      if (holds) writing = false;
      wake();
    }
  };
}
