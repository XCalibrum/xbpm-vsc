import * as vscode from "vscode";
import type { PinnedAction } from "../shared/actions";
import { bulbHints, lensHints, type Hint } from "./hintRules";
import { isDocument, pathOf, symbolsOf, toSpan } from "./vscodeEditor";

const KIND = vscode.CodeActionKind.Refactor.append("xbpm");

/** The pinned actions in the light bulb and, when turned on, above classes and methods. */
export class Hints implements vscode.CodeActionProvider, vscode.CodeLensProvider, vscode.Disposable {
  private readonly changes = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.changes.event;
  private readonly own: vscode.Disposable[];

  constructor(
    private readonly actions: () => PinnedAction[],
    private readonly lens: () => boolean,
  ) {
    this.own = [
      this.changes,
      vscode.languages.registerCodeActionsProvider("*", this, { providedCodeActionKinds: [KIND] }),
      vscode.languages.registerCodeLensProvider("*", this),
    ];
  }

  dispose(): void {
    this.own.forEach((d) => d.dispose());
  }

  refresh(): void {
    this.changes.fire();
  }

  private command(doc: vscode.TextDocument, { action, at }: Hint): vscode.Command {
    return { command: "xbpm.runAction", title: `XBPM: ${action.name}`, arguments: [action.id, doc.uri, at ?? undefined] };
  }

  async provideCodeActions(doc: vscode.TextDocument, range: vscode.Range, context: vscode.CodeActionContext): Promise<vscode.CodeAction[]> {
    const actions = this.actions();
    if (!actions.length || !isDocument(doc)) return [];
    if (context.only && !context.only.contains(KIND)) return [];
    const symbols = actions.some((a) => a.source === "class" || a.source === "method") ? await symbolsOf(doc) : [];
    const asked = context.triggerKind === vscode.CodeActionTriggerKind.Invoke;
    return bulbHints(actions, pathOf(doc.uri), toSpan(range), symbols, asked).map((hint) => {
      const command = this.command(doc, hint);
      const found = new vscode.CodeAction(command.title, KIND);
      found.command = command;
      return found;
    });
  }

  async provideCodeLenses(doc: vscode.TextDocument): Promise<vscode.CodeLens[]> {
    if (!this.lens() || !isDocument(doc)) return [];
    const actions = this.actions();
    if (!actions.some((a) => a.source === "class" || a.source === "method")) return [];
    return lensHints(actions, pathOf(doc.uri), await symbolsOf(doc)).map((hint) => new vscode.CodeLens(new vscode.Range(hint.at.line, 0, hint.at.line, 0), this.command(doc, hint)));
  }
}
