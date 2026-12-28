import type { PickedFile } from "@shared/bridge";
import type { Insertion, SourceText } from "../shared/editor";
import type { Client } from "./client";

/** What the page knows about the editor: the texts taken from it, and the field that takes what a command sends. */

let client: Client | null = null;
export const setClient = (c: Client): void => void (client = c);
export const editor = () => client!.editor;
export const actions = () => client!.actions;

// --- texts taken from the editor --------------------------------------------------------------------------

const KEEP = 40;
let taken: SourceText[] = [];

export function remember(s: SourceText): void {
  taken = [s, ...taken.filter((x) => x.id !== s.id)].slice(0, KEEP);
}

/** The pieces of the editor a text still holds. A piece inside another one is not told apart. */
export function piecesIn(value: string): SourceText[] {
  const out: SourceText[] = [];
  for (const s of taken) if (value.includes(s.text) && !out.some((o) => o.text.includes(s.text))) out.push(s);
  return out;
}

// --- the field in use -------------------------------------------------------------------------------------

type Taker = (i: Insertion) => void;
let takers: Taker[] = [];
let held: Insertion | null = null;

async function pull(): Promise<void> {
  const got = held ?? (await editor().takeInsertion());
  held = null;
  if (!got) return;
  const taker = takers[takers.length - 1];
  if (taker) taker(got);
  else held = got; // the field went away meanwhile, the next one takes it
}

/** Makes a field the one that takes what commands send. Returns how to stop. */
export function takeFor(taker: Taker): () => void {
  takers.push(taker);
  void pull();
  return () => void (takers = takers.filter((t) => t !== taker));
}

/** A command sent something. False when no field is on screen, so the panel has to open its list first. */
export function arrived(): boolean {
  if (!takers.length) return false;
  void pull();
  return true;
}

export const toFiles = (picked: PickedFile[]): File[] => picked.filter((f) => f.data).map((f) => new File([f.data as unknown as ArrayBuffer], f.name, { type: f.type }));
