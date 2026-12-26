// TouchOSC-FLX4-script.js
// ****************************************************************************
// * Mixxx 2.6 mapping script for a TouchOSC (Mk1) layout that follows the
// * Pioneer DDJ-FLX4 MIDI message list.
// *
// * A touch screen can only send fixed messages. The real FLX4 changes what it
// * sends depending on SHIFT and on the selected pad mode, so this script keeps
// * that state and does the translation:
// *
// *   - SHIFT is a held button (note 0x3F). Every button below has a shifted
// *     function that is chosen here, using the same functions as the FLX4.
// *   - The performance pads always send "pad 1..8" (notes 0x00..0x07 on
// *     channel 8 for deck 1, channel 10 for deck 2). The active pad mode
// *     decides what a pad does (hot cue, pad FX 1, beat jump, beat loop,
// *     sampler, keyboard, key shift), as on the FLX4.
// *   - Jog wheel: rotating the wheel bends the pitch. While SHIFT is held it
// *     scratches instead.
// *   - BEAT SYNC: a tap turns sync on/off, a one second hold makes the deck
// *     the master, SHIFT + tap changes the tempo range (as in the manual).
// *   - The layout's faders and knobs copy Mixxx's current positions.
// *
// * Functions follow the DDJ-FLX4 instruction manual (rekordbox mode), not the
// * stock Mixxx FLX4 mapping.
// ****************************************************************************

var TouchOSCFLX4 = {};

TouchOSCFLX4.config = {
    debug: false, // print every received message to the Mixxx log

    // Ignore an identical note message that arrives again within this many ms.
    // Protects toggle buttons from a layout/bridge that sends messages twice.
    // Set to 0 to disable.
    dedupeMs: 30,

    // Jog wheel. The layout's wheel sends 0x40 +/- 4 per movement event.
    bendScale: 0.8,           // pitch bend sensitivity (unshifted)
    scratchScale: 1,          // scratch sensitivity (shift held)
    scratchIdleMs: 150,       // scratching ends this long after the last tick if no touch message arrives
    scratchIntervals: 720,    // same values as the stock FLX4 mapping
    scratchRpm: 33 + 1 / 3,
    scratchAlpha: 1.0 / 8,
    scratchBeta: 1.0 / 8 / 32,
    loopAdjustMultiply: 50,   // jog wheel loop in/out adjustment

    syncHoldMs: 1000,         // hold BEAT SYNC this long to make the deck the master (manual: "at least a second")
    tempoRanges: [0.06, 0.10, 0.16, 1.0], // +/-6%, +/-10%, +/-16%, WIDE (+/-100%)
    samplerCount: 16,
    keyShiftStep: 1,          // SHIFT + pad 7 / 8 in Key Shift and Keyboard mode: semitones per press
    callMarginSeconds: 0.5,   // CUE/LOOP CALL skips cue points closer than this to the playhead
    firstMemoryCue: 9,        // hot cue slots 9+ are used as the saved cue points of CUE/LOOP CALL

    // The MIC LEVEL knob always sets the mic volume. On the FLX4 the mic is live as soon as
    // the knob is up; in Mixxx the mic is only heard while its "talkover" button is on, so
    // the script switches talkover on whenever the knob is above 0.
    micTalkover: true,

    // The layout is sent the current mixer positions at start and whenever Mixxx changes them.
    // The tablet may connect after Mixxx starts, so the state is sent again after these delays.
    resyncMs: [2000, 5000],
    feedbackPollMs: 200,      // how often Mixxx's mixer positions are compared with what the layout shows
    touchHoldMs: 500,         // a control just moved on the layout is left alone for this long

    // Channel level lights. The FLX4 gets the level as one CC per deck (0xB0 / 0xB1, controller 2).
    // Layout LED k lights when that value reaches levelThresholds[k]. Green, green, green, yellow, red.
    // The layout's LEDs use the same numbers: range (threshold - 1) .. threshold.
    levelThresholds: [10, 38, 64, 96, 121],

    instantDoublesMs: 500,    // press LOAD twice within this time to copy the other deck's track (Instant Doubles)

    fxUnits: 4,               // effect units whose dry/wet knobs the FX mix dial controls
    fxSyncedLightNote: 0x7F,  // note (channel 5) that lights "all FX mix knobs are equal" on the layout

    // The layout has one SHIFT button, so it shifts every deck (whichever MIDI channel it arrives on)
    sharedShift: true,
};

// MIDI note numbers (deck 1 = status 0x90, deck 2 = status 0x91), from the FLX4 list
// Library buttons (FLX4: channel 7, status 0x96)
TouchOSCFLX4.LIBRARY = {
    browsePress: 0x41,  // rotary selector pressed
    loadDeck1: 0x46,
    loadDeck2: 0x47,
};

TouchOSCFLX4.NOTE = {
    play: 0x0B,
    cue: 0x0C,
    loopIn: 0x10,
    loopOut: 0x11,
    shift: 0x3F,
    jogTouch: 0x36,
    reloop: 0x4D,       // 4 BEAT / EXIT
    callBack: 0x51,     // CUE/LOOP CALL <
    callFwd: 0x53,      // CUE/LOOP CALL >
    pfl: 0x54,          // CH CUE
    sync: 0x58,
    modeHotcue: 0x1B,
    modeFx: 0x1E,
    modeJump: 0x20,
    modeSampler: 0x22,
};

// Pad mode buttons: [mode without shift, mode with shift]
TouchOSCFLX4.PAD_MODES = {
    0x1B: ["hotcue", "keyboard"],
    0x1E: ["padfx1", "padfx2"],
    0x20: ["beatjump", "beatloop"],
    0x22: ["sampler", "keyshift"],
};

TouchOSCFLX4.BEATLOOP_SIZES = [0.25, 0.5, 1, 2, 4, 8, 16, 32];
TouchOSCFLX4.PAD_FX_ROLLS = [0.125, 0.25, 0.5, 1]; // PAD FX 1, pads 5-8: beat roll lengths
TouchOSCFLX4.BEATJUMP_STEPS = [-1, 1, -2, 2, -4, 4, -8, 8]; // multiplied by the current base size
// Key Shift and Keyboard mode (manual): +4 +5 +6 +7 / 0 +1 +2 +3 semitones
TouchOSCFLX4.PITCH_PADS = [4, 5, 6, 7, 0, 1, 2, 3];

TouchOSCFLX4.decks = [];
TouchOSCFLX4.lastNote = {};
TouchOSCFLX4.lastSent = {};   // last value the layout is known to show, per mixer control
TouchOSCFLX4.lastInTime = {}; // when the layout last moved each mixer control
TouchOSCFLX4.micOn = false;

// Mixer controls sent back to the layout so its faders and knobs copy Mixxx.
// [group, key, MIDI status, controller number]
TouchOSCFLX4.mixerFeedback = function(d) {
    const g = "[Channel" + (d + 1) + "]";
    const eq = "[EqualizerRack1_[Channel" + (d + 1) + "]_Effect1]";
    const st = 0xB0 + d;
    return [
        [g, "rate", st, 0x00],
        [g, "pregain", st, 0x04],
        [eq, "parameter3", st, 0x07],
        [eq, "parameter2", st, 0x0B],
        [eq, "parameter1", st, 0x0F],
        [g, "volume", st, 0x13],
    ];
};
TouchOSCFLX4.sharedFeedback = [
    ["[Master]", "crossfader", 0xB6, 0x1F],
    ["[Master]", "headMix", 0xB6, 0x0C],
    ["[Master]", "headGain", 0xB6, 0x0D],
    ["[Microphone]", "volume", 0xB6, 0x05],
    ["[Master]", "gain", 0xB6, 0x08],                      // MASTER LEVEL
    ["[QuickEffectRack1_[Channel1]]", "super1", 0xB6, 0x17], // SMART CFX, deck 1
    ["[QuickEffectRack1_[Channel2]]", "super1", 0xB6, 0x18], // SMART CFX, deck 2
    [null, null, 0xB4, 0x02, () => TouchOSCFLX4.fxMixLowest()], // FX LEVEL/DEPTH: lowest dry/wet of all units
];

//
// Output helpers (the layout lights its controls from the same notes it sends)
//

TouchOSCFLX4.led = function(status, note, on) {
    midi.sendShortMsg(status, note, on ? 0x7F : 0x00);
};

TouchOSCFLX4.deckLed = function(deckIndex, note, on) {
    TouchOSCFLX4.led(0x90 + deckIndex, note, on);
};

TouchOSCFLX4.padStatus = function(deckIndex) {
    return 0x97 + deckIndex * 2; // deck 1: 0x97, deck 2: 0x99
};

//
// Init / shutdown
//

TouchOSCFLX4.init = function() {
    const N = TouchOSCFLX4.NOTE;
    const cfg = TouchOSCFLX4.config;

    // Started first, so mixer feedback does not depend on anything else in init
    TouchOSCFLX4.pollTimer = engine.beginTimer(cfg.feedbackPollMs, () => TouchOSCFLX4.pollMixer());

    if (engine.getValue("[App]", "num_samplers") < cfg.samplerCount) {
        engine.setValue("[App]", "num_samplers", cfg.samplerCount);
    }

    for (let d = 0; d < 2; d++) {
        const group = "[Channel" + (d + 1) + "]";
        const deck = {
            index: d,
            group: group,
            shift: false,
            mode: "hotcue",
            beatjumpBase: 1,
            pitchOffset: 0,       // Key Shift / Keyboard mode pitch window
            keyboardCue: null,    // hot cue selected in Keyboard mode
            calledCue: null,      // saved cue point last called with CUE/LOOP CALL
            adjustIn: false,
            adjustOut: false,
            touching: false,
            scratching: false,
            recentTick: false,
            scratchTimer: 0,
            syncTimer: 0,
            syncMode: null,
            held: {},     // button note -> function that releases what was pressed
            padHeld: {},  // pad index -> function that releases what was pressed
            connections: [],
        };
        TouchOSCFLX4.decks[d] = deck;

        const connect = function(grp, key, callback) {
            const connection = engine.makeConnection(grp, key, callback);
            if (connection) { deck.connections.push(connection); }
        };

        // Button lights
        connect(group, "play_indicator", (v) => TouchOSCFLX4.deckLed(d, N.play, v));
        connect(group, "cue_indicator", (v) => TouchOSCFLX4.deckLed(d, N.cue, v));
        connect(group, "sync_enabled", (v) => TouchOSCFLX4.deckLed(d, N.sync, v));
        connect(group, "pfl", (v) => TouchOSCFLX4.deckLed(d, N.pfl, v));
        connect(group, "loop_enabled", (v) => TouchOSCFLX4.loopEnabledChanged(d, v));

        // Pad lights depend on the pad mode, so every source refreshes the whole pad bank
        const refresh = () => TouchOSCFLX4.refreshPads(d);
        for (let i = 1; i <= 8; i++) {
            connect(group, "hotcue_" + i + "_status", refresh);
        }
        TouchOSCFLX4.BEATLOOP_SIZES.forEach((size) => connect(group, "beatloop_" + size + "_enabled", refresh));
        TouchOSCFLX4.PAD_FX_ROLLS.forEach((size) => connect(group, "beatlooproll_" + size + "_activate", refresh));
        for (let u = 1; u <= 4; u++) {
            connect("[EffectRack1_EffectUnit" + u + "]", "group_" + group + "_enable", refresh);
        }
        for (let s = 1; s <= cfg.samplerCount; s++) {
            connect("[Sampler" + s + "]", "track_loaded", refresh);
            connect("[Sampler" + s + "]", "play", refresh);
        }
        connect(group, "vu_meter", (value) => TouchOSCFLX4.levelUpdate(d, value, false));
        connect(group, "pitch_adjust", refresh);
        connect(group, "track_loaded", () => {
            engine.setValue(group, "pitch_adjust", 0);
            deck.keyboardCue = null;
            refresh();
        });

        TouchOSCFLX4.setMode(d, "hotcue");
    }

    TouchOSCFLX4.micOn = engine.getValue("[Microphone]", "talkover") > 0;

    // Send the full state now, and again later in case the tablet connects after Mixxx
    TouchOSCFLX4.syncAll();
    cfg.resyncMs.forEach((ms) => engine.beginTimer(ms, () => TouchOSCFLX4.syncAll(), true));
    print("TouchOSC-FLX4: initialised");
};

// Sends every light and mixer position to the layout
TouchOSCFLX4.syncAll = function() {
    const N = TouchOSCFLX4.NOTE;

    TouchOSCFLX4.decks.forEach(function(deck) {
        const d = deck.index;
        const group = deck.group;

        TouchOSCFLX4.deckLed(d, N.play, engine.getValue(group, "play_indicator"));
        TouchOSCFLX4.deckLed(d, N.cue, engine.getValue(group, "cue_indicator"));
        TouchOSCFLX4.deckLed(d, N.sync, engine.getValue(group, "sync_enabled"));
        TouchOSCFLX4.deckLed(d, N.pfl, engine.getValue(group, "pfl"));
        TouchOSCFLX4.loopEnabledChanged(d, engine.getValue(group, "loop_enabled"));
        TouchOSCFLX4.setMode(d, deck.mode);
        TouchOSCFLX4.levelUpdate(d, engine.getValue(group, "vu_meter"), true);
        TouchOSCFLX4.mixerFeedback(d).forEach((item) => TouchOSCFLX4.sendParameter(item, true));
    });
    TouchOSCFLX4.sharedFeedback.forEach((item) => TouchOSCFLX4.sendParameter(item, true));
    TouchOSCFLX4.updateFxSyncedLight(true);
};

TouchOSCFLX4.allMixerItems = function() {
    return TouchOSCFLX4.mixerFeedback(0).concat(TouchOSCFLX4.mixerFeedback(1), TouchOSCFLX4.sharedFeedback);
};

// Copies one Mixxx control to the layout (7 bit).
// force: send it even if the layout already shows it.
TouchOSCFLX4.sendParameter = function(item, force) {
    const cfg = TouchOSCFLX4.config;
    const id = item[2] + ":" + item[3];
    const parameter = item[4] ? item[4]() : engine.getParameter(item[0], item[1]);
    const out = Math.max(0, Math.min(127, Math.round(parameter * 127)));

    if (!force) {
        // a finger is on this control right now
        if (Date.now() - (TouchOSCFLX4.lastInTime[id] || 0) < cfg.touchHoldMs) { return; }
        // the layout already shows this (one step of rounding is ignored)
        const last = TouchOSCFLX4.lastSent[id];
        if (last !== undefined && Math.abs(out - last) < 2) { return; }
    }
    TouchOSCFLX4.lastSent[id] = out;
    midi.sendShortMsg(item[2], item[3], out);
};

// Runs every feedbackPollMs: sends whichever mixer positions have changed in Mixxx
TouchOSCFLX4.pollMixer = function() {
    try {
        TouchOSCFLX4.allMixerItems().forEach((item) => TouchOSCFLX4.sendParameter(item, false));
        TouchOSCFLX4.updateFxSyncedLight(false);
    } catch (error) {
        print("TouchOSC-FLX4: mixer feedback error: " + error);
    }
};

//
// Browse / load (manual)
//   Turn:          moves the cursor up / down in the library
//   SHIFT + turn:  enlarges (right) or shrinks (left) the waveform
//   Press:         moves the cursor between the crates and the track list
//   SHIFT + press: moves it back
//   LOAD:          loads the selected track into the deck
//   LOAD twice:    Instant Doubles: the other deck's track is loaded into this deck, and if that deck
//                  is playing it plays from the same position
//   SHIFT + LOAD:  sorts the library on the FLX4 (not available here)
//

TouchOSCFLX4.anyShift = function() {
    return TouchOSCFLX4.decks.some((deck) => deck.shift);
};

// The layout's encoder sends 0x3F (left) / 0x41 (right) like the jog wheel. The FLX4's own
// encoding is 0x01 (right) / 0x7F (left), which is accepted as well.
TouchOSCFLX4.encoderSteps = function(value) {
    if (value >= 32 && value <= 96) { return value - 64; }
    return value < 64 ? value : value - 128;
};

TouchOSCFLX4.browseTurn = function(value) {
    const steps = TouchOSCFLX4.encoderSteps(value);

    if (steps === 0) { return; }
    if (TouchOSCFLX4.anyShift()) {
        TouchOSCFLX4.decks.forEach(function(deck) {
            script.triggerControl(deck.group, steps > 0 ? "waveform_zoom_down" : "waveform_zoom_up", 100);
        });
        return;
    }
    engine.setValue("[Library]", "MoveVertical", steps);
};

TouchOSCFLX4.libraryButton = function(control, value) {
    const L = TouchOSCFLX4.LIBRARY;
    const pressed = value > 0;
    let group;
    let key;

    if (control === L.browsePress) {
        group = "[Library]";
        key = TouchOSCFLX4.anyShift() ? "MoveFocusBackward" : "MoveFocusForward";
    } else if (control === L.loadDeck1 || control === L.loadDeck2) {
        if (pressed && TouchOSCFLX4.anyShift()) { return; } // SHIFT + LOAD sorts the library on the FLX4
        group = control === L.loadDeck1 ? "[Channel1]" : "[Channel2]";
        key = "LoadSelectedTrack";
    } else {
        print("TouchOSC-FLX4: unhandled library button 0x" + control.toString(16));
        return;
    }

    // the release goes to the control the press went to
    TouchOSCFLX4.libraryHeld = TouchOSCFLX4.libraryHeld || {};
    if (pressed) {
        if (TouchOSCFLX4.libraryHeld[control]) { return; } // still held: a repeated message, not a new press

        if (control === L.loadDeck1 || control === L.loadDeck2) {
            const deckIndex = control === L.loadDeck1 ? 0 : 1;
            const otherGroup = deckIndex === 0 ? "[Channel2]" : "[Channel1]";
            const now = Date.now();
            TouchOSCFLX4.lastLoadPress = TouchOSCFLX4.lastLoadPress || [0, 0];

            // Instant Doubles: second press within the window copies the other deck (track and position)
            if (TouchOSCFLX4.lastLoadPress[deckIndex] &&
                now - TouchOSCFLX4.lastLoadPress[deckIndex] <= TouchOSCFLX4.config.instantDoublesMs &&
                engine.getValue(otherGroup, "track_loaded") > 0) {
                TouchOSCFLX4.lastLoadPress[deckIndex] = 0;
                engine.setValue(group, "CloneFromDeck", deckIndex === 0 ? 2 : 1);
                return;
            }
            TouchOSCFLX4.lastLoadPress[deckIndex] = now;
        }

        TouchOSCFLX4.libraryHeld[control] = [group, key];
        engine.setValue(group, key, 1);
    } else if (TouchOSCFLX4.libraryHeld[control]) {
        const held = TouchOSCFLX4.libraryHeld[control];
        engine.setValue(held[0], held[1], 0);
        delete TouchOSCFLX4.libraryHeld[control];
    }
};

//
// Channel level lights
// The level is quantised to the number of lit LEDs, and only sent when that number changes.
//

TouchOSCFLX4.levelUpdate = function(d, level, force) {
    const deck = TouchOSCFLX4.decks[d];
    const thresholds = TouchOSCFLX4.config.levelThresholds;
    const scaled = level * 127;
    let lit = 0;

    if (!deck) { return; }
    for (let i = 0; i < thresholds.length; i++) {
        if (scaled >= thresholds[i]) { lit = i + 1; }
    }
    if (!force && lit === deck.levelLit) { return; }
    deck.levelLit = lit;
    midi.sendShortMsg(0xB0 + d, 0x02, lit > 0 ? thresholds[lit - 1] : 0);
};

//
// FX MIX (dry/wet)
// Mixxx has one dry/wet knob per effect unit. The dial shows the lowest of them; turning the dial
// sets all of them. The "synced" light is on while all knobs are at the same level.
//

TouchOSCFLX4.fxMixes = function() {
    const mixes = [];
    for (let u = 1; u <= TouchOSCFLX4.config.fxUnits; u++) {
        mixes.push(engine.getParameter("[EffectRack1_EffectUnit" + u + "]", "mix"));
    }
    return mixes;
};

TouchOSCFLX4.fxMixLowest = function() {
    return Math.min.apply(null, TouchOSCFLX4.fxMixes());
};

TouchOSCFLX4.fxMixSynced = function() {
    const mixes = TouchOSCFLX4.fxMixes();
    return Math.max.apply(null, mixes) - Math.min.apply(null, mixes) < 0.5 / 127; // same at the layout's resolution
};

TouchOSCFLX4.fxDepthInput = function(value) {
    const id = "180:2"; // 0xB4, 0x02
    TouchOSCFLX4.lastSent[id] = value;
    TouchOSCFLX4.lastInTime[id] = Date.now();
    for (let u = 1; u <= TouchOSCFLX4.config.fxUnits; u++) {
        engine.setParameter("[EffectRack1_EffectUnit" + u + "]", "mix", value / 127);
    }
    TouchOSCFLX4.updateFxSyncedLight(false);
};

TouchOSCFLX4.updateFxSyncedLight = function(force) {
    const synced = TouchOSCFLX4.fxMixSynced();

    if (!force && synced === TouchOSCFLX4.fxSyncedSent) { return; }
    TouchOSCFLX4.fxSyncedSent = synced;
    TouchOSCFLX4.led(0x94, TouchOSCFLX4.config.fxSyncedLightNote, synced);
};

TouchOSCFLX4.shutdown = function() {
    const N = TouchOSCFLX4.NOTE;

    if (TouchOSCFLX4.pollTimer) { engine.stopTimer(TouchOSCFLX4.pollTimer); }

    TouchOSCFLX4.decks.forEach(function(deck) {
        if (deck.scratching) { engine.scratchDisable(deck.index + 1); }
        if (deck.scratchTimer) { engine.stopTimer(deck.scratchTimer); }
        if (deck.syncTimer) { engine.stopTimer(deck.syncTimer); }

        midi.sendShortMsg(0xB0 + deck.index, 0x02, 0); // level lights off
        [N.play, N.cue, N.sync, N.pfl, N.loopIn, N.loopOut, N.reloop].forEach(function(note) {
            TouchOSCFLX4.deckLed(deck.index, note, false);
        });
        Object.keys(TouchOSCFLX4.PAD_MODES).forEach(function(note) {
            TouchOSCFLX4.deckLed(deck.index, Number(note), false);
        });
        for (let i = 0; i < 8; i++) {
            TouchOSCFLX4.led(TouchOSCFLX4.padStatus(deck.index), i, false);
        }
    });
};

//
// Message entry point. Every message in the XML file is routed here.
//

TouchOSCFLX4.input = function(channel, control, value, status, group) {
    // A note-off (0x80) is treated as a note-on with velocity 0
    if ((status & 0xF0) === 0x80) {
        status += 0x10;
        value = 0;
    }

    if (TouchOSCFLX4.config.debug) {
        print("TouchOSC-FLX4: status=0x" + status.toString(16) + " control=0x" + control.toString(16) + " value=" + value);
    }

    const type = status & 0xF0;
    const ch = status & 0x0F;

    if (type === 0x90) {
        if (TouchOSCFLX4.isDuplicate(status, control, value)) { return; }
        if (ch <= 1) { return TouchOSCFLX4.deckButton(ch, control, value); }
        if (ch === 7 || ch === 9) { return TouchOSCFLX4.padInput((ch - 7) / 2, control, value); }
        if (ch === 6) { return TouchOSCFLX4.libraryButton(control, value); }
    } else if (type === 0xB0) {
        if (ch <= 1) { return TouchOSCFLX4.deckControl(ch, control, value); }
        if (ch === 6) { return TouchOSCFLX4.sharedControl(control, value); }
        if (ch === 4 && control === 0x02) { return TouchOSCFLX4.fxDepthInput(value); } // FX LEVEL/DEPTH
    }

    print("TouchOSC-FLX4: unhandled message status=0x" + status.toString(16) + " control=0x" + control.toString(16));
};

TouchOSCFLX4.isDuplicate = function(status, control, value) {
    const windowMs = TouchOSCFLX4.config.dedupeMs;
    if (!windowMs) { return false; }

    const id = status + ":" + control;
    const now = Date.now();
    const last = TouchOSCFLX4.lastNote[id];
    TouchOSCFLX4.lastNote[id] = {value: value, time: now};

    return last !== undefined && last.value === value && (now - last.time) <= windowMs;
};

//
// Small action builders. Each returns a function(pressed) so the release of a
// button always undoes what its press did, even if SHIFT changed in between.
//

TouchOSCFLX4.momentary = function(group, key) {
    return (pressed) => engine.setValue(group, key, pressed ? 1 : 0);
};

TouchOSCFLX4.toggle = function(group, key) {
    return (pressed) => { if (pressed) { script.toggleControl(group, key); } };
};

TouchOSCFLX4.once = function(fn) {
    return (pressed) => { if (pressed) { fn(); } };
};

TouchOSCFLX4.buttonActions = function(deck) {
    const N = TouchOSCFLX4.NOTE;
    const g = deck.group;
    const m = TouchOSCFLX4.momentary;
    const t = TouchOSCFLX4.toggle;
    const o = TouchOSCFLX4.once;
    const none = () => {};
    const actions = {};

    // [without SHIFT, with SHIFT], as listed in the FLX4 manual
    actions[N.play] = [t(g, "play"), none];
    // CUE: set the cue point when paused, back cue while playing, hold to preview (CDJ style)
    actions[N.cue] = [m(g, "cue_cdj"), m(g, "start")]; // SHIFT: back to the start of the track
    actions[N.loopIn] = [TouchOSCFLX4.loopButton(deck, "in"), none];
    actions[N.loopOut] = [TouchOSCFLX4.loopButton(deck, "out"), none];
    actions[N.reloop] = [TouchOSCFLX4.fourBeatExit(deck), none]; // SHIFT (active loop) is not available in Mixxx
    actions[N.callBack] = [o(() => TouchOSCFLX4.cueCall(deck, -1)), o(() => TouchOSCFLX4.deleteCalledCue(deck))];
    actions[N.callFwd] = [o(() => TouchOSCFLX4.cueCall(deck, 1)), o(() => TouchOSCFLX4.saveCue(deck))];
    actions[N.pfl] = [t(g, "pfl"), m(g, "bpm_tap")]; // SHIFT + CH CUE: tap tempo

    return actions;
};

//
// Deck buttons
//

TouchOSCFLX4.deckButton = function(d, control, value) {
    const N = TouchOSCFLX4.NOTE;
    const deck = TouchOSCFLX4.decks[d];
    const pressed = value > 0;

    if (!deck) { return; }

    if (control === N.shift) {
        // One SHIFT button on the layout: it applies to every deck, whichever channel it was sent on
        const targets = TouchOSCFLX4.config.sharedShift ? TouchOSCFLX4.decks : [deck];
        targets.forEach(function(target) {
            target.shift = pressed;
            if (!pressed) { target.recentTick = false; }
            TouchOSCFLX4.scratchUpdate(target.index);
        });
        return;
    }

    if (control === N.jogTouch) {
        deck.touching = pressed;
        TouchOSCFLX4.scratchUpdate(d);
        return;
    }

    if (control === N.sync) {
        TouchOSCFLX4.syncButton(d, pressed);
        return;
    }

    if (TouchOSCFLX4.PAD_MODES[control] !== undefined) {
        if (pressed) {
            TouchOSCFLX4.setMode(d, TouchOSCFLX4.PAD_MODES[control][deck.shift ? 1 : 0]);
            if (deck.mode === "keyboard") { deck.keyboardCue = null; TouchOSCFLX4.refreshPads(d); }
        }
        return;
    }

    const actions = TouchOSCFLX4.buttonActions(deck);
    if (actions[control] === undefined) {
        print("TouchOSC-FLX4: unhandled deck button 0x" + control.toString(16));
        return;
    }

    if (pressed) {
        const action = actions[control][deck.shift ? 1 : 0];
        deck.held[control] = action;
        action(true);
    } else if (deck.held[control] !== undefined) {
        deck.held[control](false);
        delete deck.held[control];
    }
};

//
// BEAT SYNC (manual)
//   Press:        synchronizes tempo and beatgrid with the master deck (press again to cancel)
//   Hold >= 1 s:  makes this deck the master
//   SHIFT+press:  steps the TEMPO slider range +/-6% > +/-10% > +/-16% > WIDE
// A tap acts on release, so that a hold can be told apart.
//

TouchOSCFLX4.syncButton = function(d, pressed) {
    const deck = TouchOSCFLX4.decks[d];
    const g = deck.group;

    if (pressed) {
        if (deck.shift) {
            deck.syncMode = "shift";
            TouchOSCFLX4.cycleTempoRange(g);
            return;
        }
        deck.syncMode = "normal";
        deck.syncTimer = engine.beginTimer(TouchOSCFLX4.config.syncHoldMs, () => {
            deck.syncTimer = 0;
            engine.setValue(g, "sync_leader", 1); // hold: this deck becomes the master
        }, true);
        return;
    }

    if (deck.syncMode === "normal" && deck.syncTimer) {
        engine.stopTimer(deck.syncTimer);
        deck.syncTimer = 0;
        // tap: activate sync, or cancel it if it is already on
        engine.setValue(g, "sync_enabled", engine.getValue(g, "sync_enabled") ? 0 : 1);
    }
    deck.syncMode = null;
};

TouchOSCFLX4.cycleTempoRange = function(group) {
    const ranges = TouchOSCFLX4.config.tempoRanges;
    const current = engine.getValue(group, "rateRange");
    let next = 0;

    for (let i = 0; i < ranges.length; i++) {
        if (Math.abs(current - ranges[i]) < 1e-6) {
            next = (i + 1) % ranges.length;
            break;
        }
    }
    engine.setValue(group, "rateRange", ranges[next]);
};

//
// Loops (manual)
//   IN:           sets the loop in point. During a loop: hold IN and turn the jog wheel to move it.
//   OUT:          sets the loop out point and starts the loop. During a loop: hold OUT and turn the jog wheel.
//   4 BEAT/EXIT:  starts a 4 beat loop, or exits the loop that is playing.
//

TouchOSCFLX4.loopButton = function(deck, which) {
    const g = deck.group;
    const key = which === "in" ? "loop_in" : "loop_out";
    let adjusting = false;
    let pressedKey = false;

    return function(pressed) {
        if (pressed) {
            if (engine.getValue(g, "loop_enabled") > 0) {
                adjusting = true;
                deck.adjustIn = which === "in";
                deck.adjustOut = which === "out";
                TouchOSCFLX4.updateLoopLights(deck.index);
            } else {
                pressedKey = true;
                engine.setValue(g, key, 1);
            }
            return;
        }
        if (adjusting) {
            deck.adjustIn = false;
            deck.adjustOut = false;
            TouchOSCFLX4.updateLoopLights(deck.index);
        }
        if (pressedKey) { engine.setValue(g, key, 0); }
    };
};

TouchOSCFLX4.fourBeatExit = function(deck) {
    const g = deck.group;
    let key = null;

    return function(pressed) {
        if (pressed) {
            key = engine.getValue(g, "loop_enabled") > 0 ? "reloop_toggle" : "beatloop_4_activate";
            engine.setValue(g, key, 1);
        } else if (key !== null) {
            engine.setValue(g, key, 0);
            key = null;
        }
    };
};

TouchOSCFLX4.loopEnabledChanged = function(d, enabled) {
    const N = TouchOSCFLX4.NOTE;
    const deck = TouchOSCFLX4.decks[d];

    TouchOSCFLX4.deckLed(d, N.reloop, enabled);
    if (!enabled) {
        deck.adjustIn = false;
        deck.adjustOut = false;
    }
    TouchOSCFLX4.updateLoopLights(d);
};

// IN / OUT are lit while a loop is active; the one being adjusted with the jog wheel is dimmed
TouchOSCFLX4.updateLoopLights = function(d) {
    const N = TouchOSCFLX4.NOTE;
    const deck = TouchOSCFLX4.decks[d];
    const enabled = engine.getValue(deck.group, "loop_enabled") > 0;

    TouchOSCFLX4.deckLed(d, N.loopIn, enabled && !deck.adjustIn);
    TouchOSCFLX4.deckLed(d, N.loopOut, enabled && !deck.adjustOut);
};

//
// CUE/LOOP CALL (manual)
//   < / >:         during a loop, halves / doubles it. Otherwise calls up the previous / next saved cue point.
//   SHIFT + <:     deletes the cue point that was called up
//   SHIFT + >:     saves the cue point (while paused at it)
// Saved cue points are kept in hot cue slots 9 and up, so they never touch the 8 pad hot cues.
//

TouchOSCFLX4.memoryCues = function(deck) {
    const g = deck.group;
    const list = [];

    for (let slot = TouchOSCFLX4.config.firstMemoryCue; slot <= 36; slot++) {
        if (engine.getValue(g, "hotcue_" + slot + "_status") > 0) {
            const pos = engine.getValue(g, "hotcue_" + slot + "_position");
            if (pos >= 0) { list.push({slot: slot, pos: pos}); }
        }
    }
    return list.sort((a, b) => a.pos - b.pos);
};

TouchOSCFLX4.cueCall = function(deck, direction) {
    const g = deck.group;

    if (engine.getValue(g, "loop_enabled") > 0) {
        engine.setValue(g, "loop_scale", direction < 0 ? 0.5 : 2.0);
        return;
    }

    const total = engine.getValue(g, "track_samples");
    if (!(total > 0)) { return; }

    const current = engine.getValue(g, "playposition") * total;
    const margin = TouchOSCFLX4.config.callMarginSeconds * engine.getValue(g, "track_samplerate") * 2;
    const cues = TouchOSCFLX4.memoryCues(deck);
    let target = null;

    if (direction < 0) {
        for (let i = cues.length - 1; i >= 0; i--) {
            if (cues[i].pos < current - margin) { target = cues[i]; break; }
        }
    } else {
        for (let i = 0; i < cues.length; i++) {
            if (cues[i].pos > current + margin) { target = cues[i]; break; }
        }
    }
    if (target === null) { return; }

    deck.calledCue = target.slot;
    engine.setValue(g, "playposition", target.pos / total);
};

TouchOSCFLX4.deleteCalledCue = function(deck) {
    if (deck.calledCue === null) { return; }
    engine.setValue(deck.group, "hotcue_" + deck.calledCue + "_clear", 1);
    deck.calledCue = null;
};

TouchOSCFLX4.saveCue = function(deck) {
    const g = deck.group;

    if (engine.getValue(g, "loop_enabled") > 0) { return; } // saving loops is not available in Mixxx
    for (let slot = TouchOSCFLX4.config.firstMemoryCue; slot <= 36; slot++) {
        if (engine.getValue(g, "hotcue_" + slot + "_status") <= 0) {
            engine.setValue(g, "hotcue_" + slot + "_set", 1);
            deck.calledCue = slot;
            return;
        }
    }
};

//
// Jog wheel and deck CCs
//

// Applies a 7 bit value from the layout to a Mixxx control and remembers that the layout shows it
TouchOSCFLX4.receiveParameter = function(status, control, value, group, key) {
    const id = status + ":" + control;
    TouchOSCFLX4.lastSent[id] = value; // the layout already shows this value
    TouchOSCFLX4.lastInTime[id] = Date.now();
    engine.setParameter(group, key, value / 127);
};

TouchOSCFLX4.deckControl = function(d, control, value) {
    const deck = TouchOSCFLX4.decks[d];
    if (!deck) { return; }

    const g = deck.group;
    const st = 0xB0 + d;
    const eq = "[EqualizerRack1_[Channel" + (d + 1) + "]_Effect1]";
    const rp = TouchOSCFLX4.receiveParameter;

    switch (control) {
    case 0x00: // TEMPO slider
        rp(st, control, value, g, "rate");
        break;
    case 0x04: // TRIM
        rp(st, control, value, g, "pregain");
        break;
    case 0x07: // EQ HI
        rp(st, control, value, eq, "parameter3");
        break;
    case 0x0B: // EQ MID
        rp(st, control, value, eq, "parameter2");
        break;
    case 0x0F: // EQ LOW
        rp(st, control, value, eq, "parameter1");
        break;
    case 0x13: // CHANNEL FADER
        rp(st, control, value, g, "volume");
        break;
    case 0x22: // JOG DIAL (platter)
        TouchOSCFLX4.jogTurn(d, value);
        break;
    default:
        print("TouchOSC-FLX4: unhandled deck CC 0x" + control.toString(16));
    }
};

TouchOSCFLX4.sharedControl = function(control, value) {
    const rp = TouchOSCFLX4.receiveParameter;

    switch (control) {
    case 0x1F: // CROSSFADER
        rp(0xB6, control, value, "[Master]", "crossfader");
        break;
    case 0x0C: // HEADPHONES MIXING
        rp(0xB6, control, value, "[Master]", "headMix");
        break;
    case 0x0D: // HEADPHONES LEVEL
        rp(0xB6, control, value, "[Master]", "headGain");
        break;
    case 0x40: // ROTARY SELECTOR (turn)
        TouchOSCFLX4.browseTurn(value);
        break;
    case 0x17: // SMART CFX, deck 1 (quick effect knob)
        rp(0xB6, control, value, "[QuickEffectRack1_[Channel1]]", "super1");
        break;
    case 0x18: // SMART CFX, deck 2
        rp(0xB6, control, value, "[QuickEffectRack1_[Channel2]]", "super1");
        break;
    case 0x08: // MASTER LEVEL
        rp(0xB6, control, value, "[Master]", "gain");
        break;
    case 0x05: // MIC LEVEL
        rp(0xB6, control, value, "[Microphone]", "volume");
        TouchOSCFLX4.micTalkover(value > 0);
        break;
    default:
        print("TouchOSC-FLX4: unhandled shared CC 0x" + control.toString(16));
    }
};

// The FLX4 mic is live whenever the knob is up. In Mixxx the mic is only heard while talkover is on.
TouchOSCFLX4.micTalkover = function(on) {
    if (!TouchOSCFLX4.config.micTalkover || on === TouchOSCFLX4.micOn) { return; }
    TouchOSCFLX4.micOn = on;
    engine.setValue("[Microphone]", "talkover", on ? 1 : 0);
};

TouchOSCFLX4.jogTurn = function(d, value) {
    const cfg = TouchOSCFLX4.config;
    const deck = TouchOSCFLX4.decks[d];
    const g = deck.group;
    const deckNum = d + 1;
    const diff = value - 64; // 0x40 = no movement, below = backwards, above = forwards

    // SHIFT held: scratch
    if (deck.shift) {
        deck.recentTick = true;
        TouchOSCFLX4.scratchUpdate(d);
        if (deck.scratching) {
            engine.scratchTick(deckNum, diff * cfg.scratchScale);
        }
        if (deck.scratchTimer) { engine.stopTimer(deck.scratchTimer); }
        deck.scratchTimer = engine.beginTimer(cfg.scratchIdleMs, () => {
            deck.scratchTimer = 0;
            deck.recentTick = false;
            TouchOSCFLX4.scratchUpdate(d);
        }, true);
        return;
    }

    // Loop IN / OUT adjust (SHIFT + LOOP IN/OUT, then turn the wheel)
    if (engine.getValue(g, "loop_enabled") > 0) {
        if (deck.adjustIn) {
            engine.setValue(g, "loop_start_position", engine.getValue(g, "loop_start_position") + diff * cfg.loopAdjustMultiply);
            return;
        }
        if (deck.adjustOut) {
            engine.setValue(g, "loop_end_position", engine.getValue(g, "loop_end_position") + diff * cfg.loopAdjustMultiply);
            return;
        }
    }

    // Default: pitch bend
    engine.setValue(g, "jog", diff * cfg.bendScale);
};

// Scratching is active while SHIFT is held and the wheel is being touched or turned
TouchOSCFLX4.scratchUpdate = function(d) {
    const cfg = TouchOSCFLX4.config;
    const deck = TouchOSCFLX4.decks[d];
    const deckNum = d + 1;
    const want = deck.shift && (deck.touching || deck.recentTick);

    if (want && !deck.scratching) {
        engine.scratchEnable(deckNum, cfg.scratchIntervals, cfg.scratchRpm, cfg.scratchAlpha, cfg.scratchBeta);
        deck.scratching = true;
    } else if (!want && deck.scratching) {
        engine.scratchDisable(deckNum);
        deck.scratching = false;
    }
};

//
// Pad modes
//

TouchOSCFLX4.setMode = function(d, mode) {
    const deck = TouchOSCFLX4.decks[d];

    if (mode !== deck.mode) {
        deck.keyboardCue = null;
        deck.pitchOffset = 0;
    }
    deck.mode = mode;

    // light the mode button that selects this mode (normal or shifted function)
    Object.keys(TouchOSCFLX4.PAD_MODES).forEach(function(note) {
        TouchOSCFLX4.deckLed(d, Number(note), TouchOSCFLX4.PAD_MODES[note].indexOf(mode) !== -1);
    });
    TouchOSCFLX4.refreshPads(d);
};

TouchOSCFLX4.padInput = function(d, control, value) {
    const deck = TouchOSCFLX4.decks[d];
    const pressed = value > 0;

    if (!deck || control < 0 || control > 7) { return; }

    if (pressed) {
        const action = TouchOSCFLX4.padAction(deck, control);
        deck.padHeld[control] = action;
        if (action) { action(true); }
    } else if (deck.padHeld[control] !== undefined) {
        if (deck.padHeld[control]) { deck.padHeld[control](false); }
        delete deck.padHeld[control];
    }
    if (deck.mode === "padfx1") { TouchOSCFLX4.refreshPads(d); } // PAD FX pads light while held
};

TouchOSCFLX4.padAction = function(deck, pad) {
    const g = deck.group;
    const shift = deck.shift;
    const m = TouchOSCFLX4.momentary;
    const o = TouchOSCFLX4.once;
    const n = pad + 1;

    switch (deck.mode) {
    case "hotcue": // press: set / call up the hot cue. SHIFT + press: clear it.
        return m(g, "hotcue_" + n + (shift ? "_clear" : "_activate"));

    case "padfx1":
        // pads 1-4: effect unit 1-4 is applied to this deck while the pad is held
        if (pad < 4) {
            const unit = "[EffectRack1_EffectUnit" + n + "]";
            return function(pressed) {
                if (pressed) { engine.setValue(unit, "enabled", 1); }
                engine.setValue(unit, "group_" + g + "_enable", pressed ? 1 : 0);
            };
        }
        // pads 5-8: beat roll of 1/8, 1/4, 1/2, 1 beat while held
        return m(g, "beatlooproll_" + TouchOSCFLX4.PAD_FX_ROLLS[pad - 4] + "_activate");

    case "beatloop": // press: loop of that many beats, press again to cancel
        return m(g, "beatloop_" + TouchOSCFLX4.BEATLOOP_SIZES[pad] + "_toggle");

    case "beatjump":
        if (shift) {
            // SHIFT + pad 7 / pad 8: fewer / more beats
            if (pad === 6) { return o(() => TouchOSCFLX4.changeBeatjumpBase(deck, 1 / 16)); }
            if (pad === 7) { return o(() => TouchOSCFLX4.changeBeatjumpBase(deck, 16)); }
            return null;
        }
        return o(() => {
            const jump = TouchOSCFLX4.BEATJUMP_STEPS[pad] * deck.beatjumpBase;
            engine.setValue(g, "beatjump_size", Math.abs(jump));
            engine.setValue(g, "beatjump", jump);
        });

    case "sampler": {
        // deck 1 pads = slots 1-8, deck 2 pads = slots 9-16
        const sg = "[Sampler" + (deck.index * 8 + n) + "]";
        if (shift) {
            // SHIFT + pad: stop the slot if it is playing, otherwise load the selected track into it
            return o(() => {
                if (engine.getValue(sg, "play")) {
                    engine.setValue(sg, "cue_gotoandstop", 1);
                } else {
                    engine.setValue(sg, "LoadSelectedTrack", 1);
                }
            });
        }
        // press: play the slot from the beginning (again, if it is already playing)
        return o(() => {
            if (engine.getValue(sg, "track_loaded")) { engine.setValue(sg, "cue_gotoandplay", 1); }
        });
    }

    case "keyboard":
        return TouchOSCFLX4.keyboardAction(deck, pad);

    case "keyshift":
        if (shift) {
            // SHIFT + pad 7 / pad 8: the pitch set moves up / down
            if (pad === 6) { return o(() => TouchOSCFLX4.changePitchOffset(deck, TouchOSCFLX4.config.keyShiftStep)); }
            if (pad === 7) { return o(() => TouchOSCFLX4.changePitchOffset(deck, -TouchOSCFLX4.config.keyShiftStep)); }
            return null;
        }
        return o(() => engine.setValue(g, "pitch_adjust", TouchOSCFLX4.PITCH_PADS[pad] + deck.pitchOffset));

    default:
        return null; // PAD FX 2 is not implemented
    }
};

// Keyboard mode: first press a pad to choose the hot cue (it is set at the playhead if empty),
// then the pads play that hot cue at different pitches. SHIFT + pad 1-6 deletes the hot cue.
// Press SHIFT + the HOT CUE mode button again to choose another hot cue.
TouchOSCFLX4.keyboardAction = function(deck, pad) {
    const g = deck.group;
    const o = TouchOSCFLX4.once;
    const cue = deck.keyboardCue;

    if (cue === null) {
        if (deck.shift) { return null; }
        return o(() => {
            if (engine.getValue(g, "hotcue_" + (pad + 1) + "_status") <= 0) {
                engine.setValue(g, "hotcue_" + (pad + 1) + "_set", 1);
            }
            deck.keyboardCue = pad + 1;
            TouchOSCFLX4.refreshPads(deck.index);
        });
    }

    if (deck.shift) {
        if (pad < 6) {
            return o(() => {
                engine.setValue(g, "hotcue_" + cue + "_clear", 1);
                deck.keyboardCue = null;
                TouchOSCFLX4.refreshPads(deck.index);
            });
        }
        const step = TouchOSCFLX4.config.keyShiftStep;
        return o(() => TouchOSCFLX4.changePitchOffset(deck, pad === 6 ? step : -step));
    }

    return function(pressed) {
        if (pressed) {
            engine.setValue(g, "pitch_adjust", TouchOSCFLX4.PITCH_PADS[pad] + deck.pitchOffset);
            engine.setValue(g, "hotcue_" + cue + "_activate", 1);
        } else {
            engine.setValue(g, "hotcue_" + cue + "_activate", 0);
            engine.setValue(g, "pitch_adjust", 0);
        }
    };
};

TouchOSCFLX4.changePitchOffset = function(deck, semitones) {
    deck.pitchOffset += semitones;
    TouchOSCFLX4.refreshPads(deck.index);
};

TouchOSCFLX4.changeBeatjumpBase = function(deck, factor) {
    const next = deck.beatjumpBase * factor;

    // sizes stay between 1/16 and 128 beats
    if (next < 1 / 16 - 1e-9 || next > 16 + 1e-9) { return; }
    deck.beatjumpBase = next;
    engine.setValue(deck.group, "beatjump_size", next);
};

//
// Pad lights
//

TouchOSCFLX4.padLit = function(deck, pad) {
    const g = deck.group;

    switch (deck.mode) {
    case "hotcue":
        return engine.getValue(g, "hotcue_" + (pad + 1) + "_status") > 0;
    case "padfx1":
        if (deck.padHeld[pad]) { return true; } // lit while pressed
        if (pad < 4) {
            return engine.getValue("[EffectRack1_EffectUnit" + (pad + 1) + "]", "group_" + g + "_enable") > 0;
        }
        return engine.getValue(g, "beatlooproll_" + TouchOSCFLX4.PAD_FX_ROLLS[pad - 4] + "_activate") > 0;
    case "beatloop":
        return engine.getValue(g, "beatloop_" + TouchOSCFLX4.BEATLOOP_SIZES[pad] + "_enabled") > 0;
    case "beatjump":
        return true;
    case "sampler":
        return engine.getValue("[Sampler" + (deck.index * 8 + pad + 1) + "]", "track_loaded") > 0;
    case "keyboard":
        if (deck.keyboardCue === null) { return engine.getValue(g, "hotcue_" + (pad + 1) + "_status") > 0; }
        return true;
    case "keyshift":
        return Math.round(engine.getValue(g, "pitch_adjust")) === TouchOSCFLX4.PITCH_PADS[pad] + deck.pitchOffset;
    default:
        return false;
    }
};

TouchOSCFLX4.refreshPads = function(d) {
    const deck = TouchOSCFLX4.decks[d];

    if (!deck) { return; }
    for (let pad = 0; pad < 8; pad++) {
        TouchOSCFLX4.led(TouchOSCFLX4.padStatus(d), pad, TouchOSCFLX4.padLit(deck, pad));
    }
};
