export interface MidiHit { note: number; step: number }

export function midiClip(hits: MidiHit[]): string {
  const steps = Array.from({ length: 16 }, () => new Set<number>());
  for (const { note, step } of hits) {
    if (Number.isInteger(note) && note >= 0 && note <= 127) steps[step]?.add(note);
  }
  if (!steps.some(step => step.size)) return "";
  const pattern = steps.map(step => step.size > 1 ? `[${[...step].join(",")}]` : [...step][0] ?? "~");
  return `note("${pattern.join(" ")}").s("sawtooth").gain(0.24)`;
}

// M arms one bar after the next downbeat. Keyboard input works without Web MIDI.
export function createMidiInput(position: () => number, status: (msg: string) => void, emit: (clip: string) => void) {
  let timer: number | undefined;
  let access: MIDIAccess | undefined;
  let start = Infinity;
  let hits: MidiHit[] = [];
  function hit(note: number) {
    const phase = position() - start;
    if (phase >= 0 && phase < 1) hits.push({ note, step: Math.round(phase * 16) % 16 });
  }
  function message(event: MIDIMessageEvent) {
    const [command, note, velocity] = event.data ?? [];
    if (command !== undefined && (command & 240) === 144 && velocity && note !== undefined) hit(note);
  }
  function connect() {
    access?.inputs.forEach(port => { port.onmidimessage = message; });
  }
  function cancel() {
    window.clearInterval(timer);
    timer = undefined;
    start = Infinity;
    if (access) {
      access.onstatechange = null;
      access.inputs.forEach(port => { port.onmidimessage = null; });
      access = undefined;
    }
  }
  function arm() {
    cancel();
    hits = [];
    start = Math.ceil(position()) + 1;
    let last = "";
    timer = window.setInterval(() => {
      const phase = position() - start;
      if (phase >= 1) {
        cancel();
        emit(midiClip(hits));
        return;
      }
      const label = phase < -1 ? "MIDI armed" : phase < 0 ? `Count in ${Math.ceil(-4 * phase)}` : "Recording one bar";
      if (last !== label) status(last = label);
    }, 16);
    try {
      navigator.requestMIDIAccess?.().then(midi => {
        if (timer === undefined) return;
        access = midi;
        access.onstatechange = connect;
        connect();
      }).catch(() => status("Use computer keys ASDFJKL for notes"));
    } catch { status("Use computer keys ASDFJKL for notes"); }
  }
  return { arm, hit, cancel };
}
