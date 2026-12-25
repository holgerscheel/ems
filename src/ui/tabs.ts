// Tabs with tables, and the windows opened from them.
import type { Format } from "./format.ts";
import { createPanel, openPanelWindow, type PanelContent } from "./panel.ts";

interface Tab {
  /** Creates the content anew, because the number format can change. */
  content: (format: Format) => PanelContent;
  button: HTMLButtonElement;
  panel: HTMLElement;
}

export class Tabs {
  private readonly list = document.getElementById("tabs")!;
  private readonly area = document.getElementById("content")!;
  private readonly windows = new Set<Window>();
  private readonly onBlocked: () => void;
  private tabs: Tab[] = [];
  private active: Tab | null = null;

  constructor(onBlocked: () => void) {
    this.onBlocked = onBlocked;
    // Tables in windows of their own need the code of this page.
    window.addEventListener("pagehide", () => this.windows.forEach(view => view.close()));
  }

  add(label: string, format: Format, content: Tab["content"], closable: boolean): void {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    const tab: Tab = { content, button, panel: document.createElement("section") };
    button.addEventListener("click", () => this.select(tab));
    if (closable) tab.button.dataset.closable = "";
    this.tabs.push(tab);
    this.list.append(button);
    this.area.append(tab.panel);
    this.fill(tab, format);
    this.select(tab);
  }

  /** Shows all tables with a new number format. Windows keep the format they were opened with. */
  reformat(format: Format): void {
    for (const tab of this.tabs) this.fill(tab, format);
    if (this.active) this.select(this.active);
  }

  closeAll(): void {
    this.tabs = [];
    this.active = null;
    this.list.replaceChildren();
    this.area.replaceChildren();
  }

  private fill(tab: Tab, format: Format): void {
    const content = tab.content(format);
    const openWindow = () => {
      const view = openPanelWindow(content);
      if (view) this.windows.add(view);
      else this.onBlocked();
    };
    const close = "closable" in tab.button.dataset ? () => this.close(tab) : undefined;
    const panel = createPanel(document, content, { diagnose: content.diagnose, openWindow, close });
    tab.panel.replaceWith(panel);
    tab.panel = panel;
  }

  private select(selected: Tab): void {
    this.active = selected;
    for (const tab of this.tabs) {
      tab.panel.hidden = tab !== selected;
      tab.button.setAttribute("aria-pressed", String(tab === selected));
    }
    selected.button.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  private close(tab: Tab): void {
    const index = this.tabs.indexOf(tab);
    this.tabs.splice(index, 1);
    tab.button.remove();
    tab.panel.remove();
    const neighbor = this.tabs[Math.min(index, this.tabs.length - 1)];
    if (neighbor) this.select(neighbor);
  }
}
