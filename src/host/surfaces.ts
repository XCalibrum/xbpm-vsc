import type { FromHost } from "./protocol";
import { dispatch } from "./dispatch";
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

  add(surface: Surface): () => void {
    this.all.add(surface);
    this.last = surface;
    return () => {
      this.all.delete(surface);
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
      bridge.onShowRun((payload) => this.send({ type: "event", name: "showRun", payload })),
    ];
  }

  async receive(bridge: XbpmBridge, from: Surface, raw: unknown): Promise<void> {
    this.last = from;
    const answer = await dispatch(bridge, raw);
    if (answer) from.post(answer);
  }

  go(hash: string): void {
    this.last?.post({ type: "event", name: "go", payload: hash });
  }

  get visible(): boolean {
    return [...this.all].some((s) => s.visible());
  }

  /** Brings the last used surface to the front. False when there is none. */
  reveal(): boolean {
    this.last?.reveal();
    return this.last !== null;
  }
}
