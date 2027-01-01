import { Signal, isValid, mux, risingEdge, fallingEdge } from './signal.js';

const { LOW, HIGH, X } = Signal;
const UNKNOWN_INPUTS = Object.freeze([X, X, X, X]);

function parseLUT(lut) {
    const value = typeof lut === 'string' && /^0x[0-9a-f]{1,4}$/i.test(lut)
        ? Number(lut) : lut;
    if (!Number.isInteger(value) || value < 0 || value > 0xffff) {
        throw new TypeError('LUT must be a 16-bit integer or hexadecimal string');
    }
    return value;
}

// Returns a normalized, immutable copy; does not modify the supplied config.
export function validateConfig(config) {
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
        throw new TypeError('Logic element configuration must be an object');
    }
    const { lut, outputMode, clockEdge, resetValue } = config;
    if (outputMode !== 'combinational' && outputMode !== 'registered') {
        throw new TypeError('Invalid outputMode');
    }
    if (clockEdge !== 'rising' && clockEdge !== 'falling') {
        throw new TypeError('Invalid clockEdge');
    }
    if (resetValue !== LOW && resetValue !== HIGH) {
        throw new TypeError('resetValue must be 0 or 1');
    }
    return Object.freeze({ lut: parseLUT(lut), outputMode, clockEdge, resetValue });
}

function checkSignal(value, name) {
    if (!isValid(value)) throw new TypeError('Invalid ' + name + ' signal');
}

function evaluateTable(lut, inputs) {
    if (!Array.isArray(inputs) || inputs.length !== 4) {
        throw new TypeError('LUT requires four input signals');
    }
    let known = 0;
    let address = 0;
    for (let i = 0; i < 4; i++) {
        const input = inputs[i];
        checkSignal(input, 'LUT input');
        if (input === LOW || input === HIGH) {
            known |= 1 << i;
            address |= input << i;
        }
    }
    if (known === 15) return (lut >>> address) & 1;

    // Enumerate only addresses compatible with the known input bits.
    const unknown = 15 ^ known;
    const first = (lut >>> address) & 1;
    for (let subset = unknown; subset !== 0; subset = (subset - 1) & unknown) {
        if (((lut >>> (address | subset)) & 1) !== first) return X;
    }
    return first;
}

export function evaluateLUT(lut, inputs) {
    return evaluateTable(parseLUT(lut), inputs);
}

export class LogicElement {
    #config;
    #lutOutput;
    #register;
    #clock;
    #pending = null;

    constructor(config) {
        this.#config = validateConfig(config);
        this.reset();
    }

    evaluate(inputs) {
        this.#lutOutput = evaluateTable(this.#config.lut, inputs);
        return this.getOutput();
    }

    sample(inputs, clock, reset) {
        if (this.#pending !== null) {
            throw new Error('Commit the pending sample before sampling again');
        }
        checkSignal(clock, 'clock');
        checkSignal(reset, 'reset');
        const lutOutput = evaluateTable(this.#config.lut, inputs);
        const edge = this.#config.clockEdge === 'rising'
            ? risingEdge(this.#clock, clock)
            : fallingEdge(this.#clock, clock);
        const register = edge
            ? mux(reset, lutOutput, this.#config.resetValue)
            : this.#register;
        this.#lutOutput = lutOutput;
        this.#pending = { register, clock };
    }

    commit() {
        if (this.#pending === null) return;
        this.#register = this.#pending.register;
        this.#clock = this.#pending.clock;
        this.#pending = null;
    }

    getOutput() {
        return this.#config.outputMode === 'combinational'
            ? this.#lutOutput : this.#register;
    }

    getState() {
        return {
            lutOutput: this.#lutOutput,
            register: this.#register,
            clock: this.#clock,
            output: this.getOutput(),
            pending: this.#pending !== null
        };
    }

    reset() {
        this.#lutOutput = evaluateTable(this.#config.lut, UNKNOWN_INPUTS);
        this.#register = X;
        this.#clock = X;
        this.#pending = null;
    }
}
