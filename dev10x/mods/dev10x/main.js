// One mod, one part per layout block: props().role picks it.
//   sidebar: projects > sessions (tabs with agents)   pane: each pane's header
//   work / question: the stack in the right column     switch: its pills
//   tabs: the bar above the terminals                  status: the bar below them
//   settings: the Dev10x settings popup (knowledge base folder, Orchestrator)
//   board: a tab with every session as a card in kanban columns
//   closed: the History tab beside it, ended and suspended sessions to bring back
// Anywhere in the window the mouse's back and forward buttons walk the sessions shown; the
// status bar, always on screen, is the one part that listens.

import { View, div } from "gpui-kit";
import { props } from "herdr";
import { Board } from "./board.js";
import { Closed } from "./closed.js";
import { historyButtons } from "./history.js";
import { PaneHeader } from "./pane.js";
import { Question } from "./question.js";
import { Settings } from "./settings.js";
import { Sidebar } from "./sidebar.js";
import { Status } from "./status.js";
import { Switch } from "./switch.js";
import { Tabs } from "./tabs.js";
import { Work } from "./work.js";

const HISTORY_ROLE = "status";

const PARTS = {
  sidebar: Sidebar,
  pane: PaneHeader,
  work: Work,
  question: Question,
  switch: Switch,
  tabs: Tabs,
  status: Status,
  settings: Settings,
  board: Board,
  closed: Closed,
};

export default class Dev10x extends View {
  init(_props, cx) {
    const Part = PARTS[props()?.role];
    this.part = Part ? new Part() : null;
    this.part?.init?.(cx);
  }

  async close(cx) {
    await this.part?.close?.(cx);
  }

  render(cx) {
    const el = this.part ? this.part.render(cx) : div();
    return props()?.role === HISTORY_ROLE ? historyButtons(el) : el;
  }
}
