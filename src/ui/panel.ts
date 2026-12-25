// A table with its buttons. The same component is used in a tab and in a window of its own.
import { utils, write } from "xlsx";
import { TableView } from "./table.ts";
import type { Table } from "./resultTable.ts";

export interface PanelContent extends Table {
  title: string;
  /** Short facts below the table */
  summary: string;
  /** Shows how the solver computes a DMU. Missing if no solver is involved. */
  diagnose?: (dmu: number) => void;
}

export interface PanelActions {
  diagnose?: (dmu: number) => void;
  openWindow?: () => void;
  close?: () => void;
}

export function createPanel(doc: Document, content: PanelContent, actions: PanelActions = {}): HTMLElement {
  const table = new TableView(doc, content.columns, content.rows);
  const panel = doc.createElement("section");
  panel.className = "panel";

  const status = doc.createElement("p");
  status.className = "summary";
  status.setAttribute("role", "status");
  const filter = doc.createElement("input");
  filter.type = "search";
  filter.placeholder = "Filter by DMU, status or benchmark";
  filter.setAttribute("aria-label", "Filter the table");
  filter.addEventListener("input", () => table.setFilter(filter.value));

  const button = (label: string, action: () => void) => {
    const element = doc.createElement("button");
    element.type = "button";
    element.textContent = label;
    element.addEventListener("click", action);
    return element;
  };
  const copy = async () => {
    const count = table.selectedCount || table.visibleCount;
    const copied = await copyText(doc, table.toText());
    status.textContent = copied ? `${count} rows copied. Paste them into your spreadsheet.` : "The browser did not allow copying.";
  };
  const copyButton = button("Copy all", copy);
  const saveText = () => {
    // The byte order mark makes Excel recognize the encoding.
    save(doc, new Blob(["\ufeff", table.toText()], { type: "text/plain" }), `${content.title}.txt`);
  };

  // Only a small link, and only for a selected DMU: the log helps with solver problems, but says
  // nothing about the efficiency of the DMU.
  const selectedResult = () => (table.selectedCount === 1 && table.selectedRows[0].dmu !== undefined ? table.selectedRows[0] : undefined);
  const solverLogLink = button("Solver log …", () => actions.diagnose?.(selectedResult()!.dmu!));
  solverLogLink.title = "Technical details of the calculation, for checking solver problems";

  const showState = () => {
    const parts = [content.summary];
    if (table.visibleCount !== content.rows.length) parts.unshift(`${table.visibleCount} of ${content.rows.length} rows shown`);
    if (table.selectedCount > 0) parts.unshift(`${table.selectedCount} ${table.selectedCount === 1 ? "row" : "rows"} selected`);
    status.textContent = parts.join(" · ");
    copyButton.textContent = table.selectedCount > 0 ? "Copy selection" : "Copy all";
    const result = selectedResult();
    solverLogLink.hidden = !actions.diagnose || !result;
    solverLogLink.className = result?.solverFailed ? "link attention" : "link";
  };
  table.onChange = showState;
  showState();

  const toolbar = doc.createElement("div");
  toolbar.className = "toolbar";
  toolbar.append(filter, copyButton, button("Save as Excel", () => save(doc, excelFile(content), `${content.title}.xlsx`)), button("Save as text", saveText));
  if (actions.openWindow) toolbar.append(button("Open in window", actions.openWindow));
  if (actions.close) toolbar.append(button("Close", actions.close));

  panel.addEventListener("keydown", event => {
    if (!(event.ctrlKey || event.metaKey) || event.target === filter) return;
    const action = { a: () => table.selectAll(), c: copy }[event.key.toLowerCase()];
    if (!action) return;
    event.preventDefault();
    void action();
  });
  const footer = doc.createElement("div");
  footer.className = "footer";
  footer.append(status, solverLogLink);
  panel.append(toolbar, table.element, footer);
  return panel;
}

/** Opens the table in a window of its own. Returns null if the browser blocks it. */
export function openPanelWindow(content: PanelContent): Window | null {
  const view = window.open("", "", "popup,width=1100,height=640");
  if (!view) return null;
  const doc = view.document;
  doc.documentElement.lang = "en";
  doc.title = content.title;
  for (const element of document.querySelectorAll("style, link[rel=icon]")) doc.head.append(doc.importNode(element, true));
  const heading = doc.createElement("h1");
  heading.textContent = content.title;
  doc.body.className = "result-window";
  doc.body.append(heading, createPanel(doc, content));
  return view;
}

async function copyText(doc: Document, text: string): Promise<boolean> {
  try {
    await doc.defaultView!.navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older browsers and some pages opened from disk only allow this way.
    const area = doc.createElement("textarea");
    area.value = text;
    doc.body.append(area);
    area.select();
    const copied = doc.execCommand("copy");
    area.remove();
    return copied;
  }
}

/** The whole table with unrounded numbers. */
function excelFile(content: PanelContent): Blob {
  const cells = content.rows.map(row => row.cells.map(cell => (cell === Infinity ? "big" : cell)));
  const workbook = utils.book_new();
  utils.book_append_sheet(workbook, utils.aoa_to_sheet([content.columns.map(c => c.title), ...cells]), "Result");
  const bytes: ArrayBuffer = write(workbook, { type: "array", bookType: "xlsx", compression: true });
  return new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

export function save(doc: Document, content: Blob, fileName: string): void {
  const url = URL.createObjectURL(content);
  const link = doc.createElement("a");
  link.href = url;
  link.download = fileName.replace(/[\\/:*?"<>|]/g, "_");
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
