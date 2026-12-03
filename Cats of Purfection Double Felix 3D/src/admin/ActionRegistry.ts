/**
 * ActionRegistry (task 9 — robust dev admin panel): the command bus that
 * game systems self-register into. Commands are grouped into SECTIONS and
 * live READOUTS are polled by the panel; both the on-screen AdminPanel and
 * the headless `window.__cop` bridge execute through here, so every command
 * works identically from the GUI, the keyboard line, or plain JS.
 */

export interface RegistryCommand {
  name: string;
  /** Short line for the panel list and `help`. */
  desc: string;
  /** Optional usage hint. Tokens after the name make the panel prefill the
   *  input line (for the args) instead of firing the command on a click. */
  usage?: string;
  run: (args: string[]) => string;
}

export interface RegistryReadout {
  name: string;
  get: () => string;
}

export interface SectionCommand extends RegistryCommand {
  section: string;
}

interface SectionReadout extends RegistryReadout {
  section: string;
}

export class ActionRegistry {
  private commandMap = new Map<string, SectionCommand>();
  private readouts: SectionReadout[] = [];
  /** Section insertion order — panel layout and help output follow it. */
  private sections: string[] = [];

  registerCommand(section: string, cmd: RegistryCommand): void {
    if (!this.sections.includes(section)) this.sections.push(section);
    this.commandMap.set(cmd.name.toLowerCase(), { ...cmd, section });
  }

  registerReadout(section: string, ro: RegistryReadout): void {
    if (!this.sections.includes(section)) this.sections.push(section);
    this.readouts.push({ ...ro, section });
  }

  /** Section names in registration order. */
  get sectionOrder(): string[] {
    return [...this.sections];
  }

  hasCommand(name: string): boolean {
    return this.commandMap.has(name.toLowerCase());
  }

  /** All commands in registration order (the panel list is built from this). */
  commands(): SectionCommand[] {
    return [...this.commandMap.values()];
  }

  /** Parse + execute one raw command line. Returns the response text ('' = none). */
  run(line: string): string {
    const trimmed = line.trim();
    if (!trimmed) return '';
    const [raw, ...args] = trimmed.split(/\s+/);
    const name = raw.toLowerCase();
    if (name === 'help') return this.help();
    const cmd = this.commandMap.get(name);
    if (!cmd) return `Unknown command: ${name}. Type "help".`;
    try {
      return cmd.run(args);
    } catch (e) {
      return `error in '${name}': ${(e as Error).message}`;
    }
  }

  /** Grouped help text (section headers + one line per command). */
  help(): string {
    const lines: string[] = ['commands by section:'];
    for (const section of this.sections) {
      const cmds = [...this.commandMap.values()].filter((c) => c.section === section);
      if (!cmds.length) continue;
      lines.push(`  [${section}]`);
      for (const c of cmds) lines.push(`    ${c.usage ?? c.name} — ${c.desc}`);
    }
    lines.push('  (builtins: help | clear)');
    return lines.join('\n');
  }

  /** name -> current value (headless telemetry snapshots). */
  readoutMap(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const ro of this.readouts) {
      try {
        out[ro.name] = ro.get();
      } catch {
        out[ro.name] = '(readout error)';
      }
    }
    return out;
  }

  /** Panel column lines with section headers. */
  readoutLines(): string[] {
    const lines: string[] = [];
    for (const section of this.sections) {
      const ros = this.readouts.filter((r) => r.section === section);
      if (!ros.length) continue;
      lines.push(`── ${section.toUpperCase()} ──`);
      for (const ro of ros) {
        let v: string;
        try {
          v = ro.get();
        } catch {
          v = '(readout error)';
        }
        lines.push(`${ro.name}: ${v}`);
      }
    }
    return lines;
  }
}
