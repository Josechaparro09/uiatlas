// What one role found worth opening, for the others to open too: the same records have to be seen by
// every role, or a button that depends on a record's state is listed for some of them only. A role
// with nothing left to do waits for the rest, since one of them may still find a record.
export class Exchange {
  readonly items: { key: string; row: string }[] = [];
  private known = new Set<string>();
  private waiting: (() => void)[] = [];
  private roles: number;

  constructor(roles: number) {
    this.roles = roles;
  }

  publish(key: string, row: string) {
    const item = JSON.stringify([key, row]);
    if (this.known.has(item)) return;
    this.known.add(item);
    this.items.push({ key, row });
    this.wake();
  }

  // Whether there is more than the "seen" items, once there is or once every role is waiting.
  async more(seen: number): Promise<boolean> {
    while (this.items.length <= seen) {
      // Every other role is waiting already: nothing more can come.
      if (this.waiting.length >= this.roles - 1) {
        this.wake();
        return this.items.length > seen;
      }
      await new Promise<void>((done) => this.waiting.push(done));
      if (this.done) return this.items.length > seen;
    }
    return true;
  }

  // A role that stops, for one because it reached a limit, is waited for no longer.
  leave() {
    this.roles--;
    if (this.waiting.length >= this.roles) this.wake();
  }

  private done = false;

  private wake() {
    const woken = this.waiting;
    this.waiting = [];
    this.done = woken.length >= this.roles - 1;
    for (const resume of woken) resume();
  }
}
