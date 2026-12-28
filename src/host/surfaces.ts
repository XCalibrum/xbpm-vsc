import type { FromHost } from "./protocol";
import { dispatch, type Services } from "./dispatch";
import type { XbpmBridge } from "@shared/bridge";

/** One place the windows are drawn in (the side bar view, an editor tab). */
export interface Surface {
  post(message: FromHost): void;
  visible(): boolean;
  reveal(): void;
}

/** The surfaces of one VS Code window: events go to all of them, a change of screen to the one that asked. */
export class Surfaces {
  private readonly all = new Set<Surface>();
  private last: Surface | null = null;
  private off: (() => void)[] = [];
  /** Pages that already talk. A screen asked for before that waits for the first of them. */
  private readonly ready = new Set<Surface>();
  private held: FromHost[] = [];

  add(surface: Surface): () => void {
    this.all.add(surface);
    this.last = surface;
    return () => {
      this.all.delete(surface);
      this.ready.delete(surface);
      if (this.last === surface) this.last = [...this.all][0] ?? null;
    };
  }

  private send(message: FromHost): void {
    this.all.forEach((s) => s.post(message));
  }

  follow(bridge: XbpmBridge): void {
    this.off.forEach((f) => f());
    this.off = [
      bridge.onState((payload) => this.send({ type: "event", name: "state", payload })),
      bridge.onChatEvent((payload) => this.send({ type: "event", name: "chat", payload })),
      bridge.onShowTask((payload) => this.send({ type: "event", name: "showTask", payload })),
      bridge.onShowRun((payload) => this.screen({ type: "event", name: "showRun", payload })),
    ];
  }

  async receive(services: Promise<Services> | Services, from: Surface, raw: unknown): Promise<void> {
    this.last = from;
    this.ready.add(from);
    const answer = await dispatch(await services, raw);
    if (answer) from.post(answer);
    this.held.splice(0).forEach((m) => from.post(m));
  }

  go(hash: string): void {
    this.screen({ type: "event", name: "go", payload: hash });
  }

  private screen(message: FromHost): void {
    const to = this.current;
    if (to && this.ready.has(to)) to.post(message);
    else this.held.push(message);
  }

  /** The surface to talk to: the one used last when it can be seen, otherwise any that can. */
  private get current(): Surface | null {
    if (this.last?.visible()) return this.last;
    return [...this.all].find((s) => s.visible()) ?? this.last;
  }

  /** Tells the page that a text, files or a form wait for it. The page takes them itself, also when it opens later. */
  nudge(name: "insert" | "form"): void {
    this.current?.post({ type: "event", name, payload: null });
  }

  get visible(): boolean {
    return [...this.all].some((s) => s.visible());
  }

  /** Brings the last used surface to the front. False when there is none. */
  reveal(): boolean {
    const surface = this.current;
    surface?.reveal();
    return surface !== null;
  }
}
