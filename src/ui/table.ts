// A table that can be sorted, filtered and selected. Only the visible rows are in the document,
// which keeps it fast with 10,000 DMUs.

export type Cell = string | number;

export interface Column {
  title: string;
  hint?: string;
  /** Text shown for a number. Text cells are shown as they are. */
  format?(value: number): string;
}

export interface Row {
  cells: Cell[];
  highlight?: boolean;
  /** Results only: index of the DMU, if it was evaluated */
  dmu?: number;
  /** Results only: the solver gave up on this DMU */
  solverFailed?: boolean;
}

const ROW_HEIGHT = 28; // must match --row-height in style.css
const EXTRA_ROWS = 10;
const MAX_COLUMN_CHARS = 44;

export class TableView {
  readonly element: HTMLElement;
  /** Called when the selection or the filter has changed */
  onChange: () => void = () => {};
  private readonly body: HTMLElement;
  private readonly headers: HTMLElement[];
  private readonly columns: Column[];
  private readonly rows: Row[];
  private readonly numeric: boolean[];
  private visible: Row[];
  private sort: { column: number; descending: boolean } | null = null;
  private filter = "";
  private readonly selected = new Set<Row>();
  private anchor = 0;

  /** `doc` is the document of the window in which the table will appear. */
  constructor(doc: Document, columns: Column[], rows: Row[]) {
    this.columns = columns;
    this.rows = rows;
    this.numeric = columns.map((_, c) => rows.some(row => typeof row.cells[c] === "number"));
    this.visible = rows;
    this.element = doc.createElement("div");
    this.element.className = "table-scroll";
    this.element.tabIndex = 0;

    const table = doc.createElement("table");
    const widths = columns.map((_, c) => this.columnWidth(c));
    table.style.width = `${widths.reduce((a, b) => a + b, 0)}ch`;
    const group = table.appendChild(doc.createElement("colgroup"));
    for (const width of widths) group.appendChild(doc.createElement("col")).style.width = `${width}ch`;

    const headRow = table.createTHead().insertRow();
    this.headers = columns.map((column, c) => {
      const th = headRow.appendChild(doc.createElement("th"));
      th.scope = "col";
      if (this.numeric[c]) th.className = "number";
      const button = th.appendChild(doc.createElement("button"));
      button.type = "button";
      button.textContent = column.title;
      button.title = column.hint ?? column.title;
      button.addEventListener("click", () => this.toggleSort(c));
      return th;
    });
    this.body = table.appendChild(doc.createElement("tbody"));
    this.body.addEventListener("click", event => this.selectByClick(event));
    this.element.append(table);
    this.element.addEventListener("scroll", () => this.render());
    // The observer has to come from the same window as the table.
    const { ResizeObserver } = doc.defaultView as Window & typeof globalThis;
    new ResizeObserver(() => this.render()).observe(this.element);
  }

  get visibleCount(): number { return this.visible.length; }
  get selectedCount(): number { return this.selected.size; }
  get selectedRows(): Row[] { return [...this.selected]; }

  setFilter(text: string): void {
    this.filter = text.trim().toLocaleLowerCase();
    this.selected.clear();
    this.update();
  }

  selectAll(): void {
    this.visible.forEach(row => this.selected.add(row));
    this.changed();
  }

  /** The selected rows, or all visible ones if none is selected, with tabs between the columns. */
  toText(): string {
    const rows = this.selected.size > 0 ? this.visible.filter(row => this.selected.has(row)) : this.visible;
    return [this.columns.map(c => c.title), ...rows.map(row => row.cells.map((cell, c) => this.show(cell, c)))]
      .map(line => line.map(text => text.replace(/[\t\r\n]+/g, " ")).join("\t")).join("\r\n") + "\r\n";
  }

  /** Click selects one row, Ctrl+click adds or removes one, Shift+click selects a range. */
  private selectByClick(event: MouseEvent): void {
    const tr = (event.target as Element).closest<HTMLElement>("tr[data-row]");
    if (!tr) return;
    const index = Number(tr.dataset.row);
    const row = this.visible[index];
    if (event.shiftKey) {
      this.selected.clear();
      const [from, to] = [Math.min(this.anchor, index), Math.max(this.anchor, index)];
      this.visible.slice(from, to + 1).forEach(r => this.selected.add(r));
    } else {
      const wasSelected = this.selected.has(row);
      if (!event.ctrlKey && !event.metaKey) this.selected.clear();
      if (wasSelected) this.selected.delete(row);
      else this.selected.add(row);
      this.anchor = index;
    }
    this.changed();
  }

  private changed(): void {
    this.render();
    this.onChange();
  }

  private toggleSort(column: number): void {
    const descending = this.sort?.column === column && !this.sort.descending;
    this.sort = { column, descending };
    this.headers.forEach((th, c) =>
      c === column ? th.setAttribute("aria-sort", descending ? "descending" : "ascending") : th.removeAttribute("aria-sort"));
    this.update();
  }

  private update(): void {
    const { filter, sort } = this;
    let rows = this.rows;
    if (filter)
      rows = rows.filter(row => row.cells.some(cell => typeof cell === "string" && cell.toLocaleLowerCase().includes(filter)));
    if (sort) {
      const direction = sort.descending ? -1 : 1;
      rows = [...rows].sort((a, b) => direction * compare(a.cells[sort.column], b.cells[sort.column]));
    }
    this.visible = rows;
    this.anchor = 0;
    this.element.scrollTop = 0;
    this.changed();
  }

  private render(): void {
    const doc = this.element.ownerDocument;
    const first = Math.max(0, Math.floor(this.element.scrollTop / ROW_HEIGHT) - EXTRA_ROWS);
    const last = Math.min(this.visible.length, first + Math.ceil(this.element.clientHeight / ROW_HEIGHT) + 2 * EXTRA_ROWS);

    const spacer = (rowCount: number) => {
      const tr = doc.createElement("tr");
      tr.style.height = `${rowCount * ROW_HEIGHT}px`;
      return tr;
    };
    const rows = this.visible.slice(first, last).map((row, k) => {
      const tr = doc.createElement("tr");
      tr.dataset.row = String(first + k);
      if (row.highlight) tr.classList.add("efficient");
      if (this.selected.has(row)) tr.classList.add("selected");
      row.cells.forEach((cell, c) => {
        const td = tr.insertCell();
        td.textContent = this.show(cell, c);
        if (this.numeric[c]) td.className = "number";
        else td.title = td.textContent;
      });
      return tr;
    });
    this.body.replaceChildren(spacer(first), ...rows, spacer(this.visible.length - last));
  }

  private show(cell: Cell, c: number): string {
    return typeof cell === "number" ? this.columns[c].format?.(cell) ?? String(cell) : cell;
  }

  private columnWidth(c: number): number {
    const longest = this.rows.reduce((max, row) => Math.max(max, this.show(row.cells[c], c).length), this.columns[c].title.length + 2);
    return Math.min(longest, MAX_COLUMN_CHARS) + 3;
  }
}

/** Numbers by size, texts alphabetically with "DMU 2" before "DMU 10", numbers before texts. */
function compare(a: Cell, b: Cell): number {
  if (typeof a === "number" && typeof b === "number") return a === b ? 0 : a - b;
  if (typeof a !== typeof b) return typeof a === "number" ? -1 : 1;
  return collator.compare(String(a), String(b));
}
const collator = new Intl.Collator(undefined, { numeric: true });
