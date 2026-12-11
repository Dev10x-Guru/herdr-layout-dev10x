import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { closeOverlay, home, openOverlay, pickFolder, props, run, theme } from "herdr";
import {
  BUS_INSTALL, OBSIDIAN_DOWNLOAD, checkSetup, createVault, loadSettings, openOrchestrator, orchestratorSpace, saveSettings,
} from "./orchestrator.js";

// Herdr's Settings has fixed sections a mod cannot add to, so Dev10x keeps its own: the
// gear in the sidebar opens this, with Herdr's Settings one click away.
export const openSettings = () =>
  openOverlay({ mod: "dev10x", kind: "popup", at: "top", offset: 40, width: 560, height: 470, props: { role: "settings" } });

const short = (path) => (path.startsWith(`${home()}/`) ? `~${path.slice(home().length)}` : path);

export class Settings {
  init(cx) {
    this.kb = "";
    this.setup = null;
    this.note = "";
    this.error = "";
    this.input = InputState.new({ placeholder: "Folder of your knowledge base (an Obsidian vault)" });
    this.input.on("change", (_e, cx) => { this.error = ""; this.note = ""; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.save(cx));
    cx.spawn(async (cx) => {
      this.kb = (await loadSettings()).kb;
      this.input.set_value(this.kb);
      await this.check(cx);
    });
    this.input.focus();
  }

  async check(cx) {
    this.setup = await checkSetup(this.kb);
    cx.notify();
  }

  act(cx, work) {
    this.error = "";
    cx.spawn(async (cx) => {
      try {
        await work();
      } catch (e) {
        this.error = String(e.message ?? e);
      }
      await this.check(cx);
    });
  }

  // `prepare` runs first, e.g. to make the vault; the folder is saved only if it succeeds.
  useFolder(cx, path, note, prepare = async () => {}) {
    this.act(cx, async () => {
      await prepare(path);
      await saveSettings({ ...(await loadSettings()), kb: path });
      this.kb = path;
      this.input.set_value(path);
      this.note = note;
    });
  }

  save(cx) {
    this.useFolder(cx, this.input.value().trim().replace(/\/+$/, ""), "Saved");
  }

  button(t, id, label, onClick, strong = false) {
    return div().id(id).flex_none().h(28).px(11).flex().items_center().rounded(6).border(1)
      .border_color(strong ? t.accent : t.border).when(strong, (el) => el.bg(t.selected))
      .text_color(t.foreground).cursor_pointer().hover((s) => s.border_color(t.accent))
      .on_click((_e, cx) => onClick(cx))
      .child(label);
  }

  line(t, ok, text) {
    return h_flex().gap(8).items_center()
      .child(div().w(14).flex_none().text_color(ok ? t.working ?? t.accent : t.blocked).child(ok ? "✓" : "!"))
      .child(div().flex_1().min_w(0).text_color(t.foreground).child(text));
  }

  // With no folder yet: get Obsidian, and make a vault on a cloud drive so it follows you.
  proposals(t, s) {
    const places = s.clouds.length ? s.clouds.map((c) => `${c}/KB`) : [`${home()}/KB`];
    return v_flex().gap(7)
      .child(s.obsidian
        ? this.line(t, true, "Obsidian is installed (the obsidian command works)")
        : h_flex().gap(8).items_center()
          .child(div().flex_1().child(this.line(t, false, "Obsidian is not installed. Its app brings the obsidian command.")))
          .child(this.button(t, "dx-get-obsidian", "Download page", (cx) => cx.open_url(OBSIDIAN_DOWNLOAD))))
      .child(div().text_color(t.muted).child(s.clouds.length
        ? "Make a new vault on a cloud drive, so it follows you to other computers:"
        : "No cloud drive found in your home folder. Make a new vault here:"))
      .child(h_flex().flex_wrap().gap(6).children(places.map((p, i) =>
        this.button(t, `dx-vault-${i}`, `Create ${short(p)}`, (cx) => this.useFolder(cx, p, `Created ${short(p)}`, createVault)))));
  }

  render() {
    const t = theme();
    const s = this.setup;
    const head = (text) => div().pt(6).text_size(11).font_semibold().text_color(t.dim).child(text);
    const running = orchestratorSpace();
    const folder = s?.folder === "vault" ? "An Obsidian vault"
      : s?.folder === "folder" ? "A folder (not an Obsidian vault yet; it works as it is)" : null;
    return v_flex().size_full().bg(t.popover).p(12).gap(8).text_size(12.8)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(11).font_semibold().text_color(t.dim).child("DEV10X SETTINGS"))
        .child(this.button(t, "dx-herdr-settings", "Herdr settings…", () => {
          closeOverlay(props().overlay);
          run("app.settings");
        })))
      .child(head("KNOWLEDGE BASE (where the Orchestrator works)"))
      .child(h_flex().gap(6).items_center()
        .child(Input.new(this.input).flex_1().h(30).px(10).items_center().rounded(6).border(1)
          .border_color(t.accent).bg(t.background).text_color(t.foreground))
        .child(this.button(t, "dx-kb-pick", "Choose…", (cx) => cx.spawn(async (cx) => {
          const picked = await pickFolder({ prompt: "Knowledge base folder" });
          if (picked) this.useFolder(cx, picked, "Saved");
        })))
        .child(this.button(t, "dx-kb-save", "Save", (cx) => this.save(cx), true)))
      .child(!s ? div().text_color(t.dim).child("Checking…")
        : folder ? this.line(t, true, `${folder}: ${short(this.kb)}`)
        : v_flex().gap(7)
          .child(this.line(t, false, this.kb ? `No folder at ${short(this.kb)}` : "No knowledge base set"))
          .child(this.proposals(t, s)))
      .child(head("ORCHESTRATOR"))
      .child(!s ? div() : s.bus
        ? this.line(t, true, "dev10x bus is installed; the Orchestrator joins it as orchestrator")
        : h_flex().gap(8).items_center()
          .child(div().flex_1().child(this.line(t, false, "dev10x bus is not installed. The Orchestrator offers to install it.")))
          .child(this.button(t, "dx-bus-copy", "Copy commands", (cx) => {
            cx.write_to_clipboard(BUS_INSTALL);
            this.note = "Install commands copied";
            cx.notify();
          })))
      .child(h_flex().gap(8).items_center()
        .child(this.button(t, "dx-orchestrator-open", running ? "Show the Orchestrator" : "Start the Orchestrator", (cx) => {
          if (!running && !s?.folder) {
            this.error = "Set a knowledge base folder first";
            return cx.notify();
          }
          this.act(cx, async () => {
            await openOrchestrator(this.kb);
            closeOverlay(props().overlay);
          });
        }, true))
        .child(div().flex_1().text_color(this.error ? t.ansi1 : t.dim).child(this.error || this.note)));
  }
}
