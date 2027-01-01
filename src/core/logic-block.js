import { Signal, isValid } from './signal.js';
import { LogicElement, validateConfig } from './logic-element.js';

const { LOW, HIGH, X, Z } = Signal;
const CONSTANTS = Object.freeze({ '0': LOW, '1': HIGH, Z });

function validateRoute(route, inputCount, elementCount) {
    if (typeof route === 'string') {
        if (Object.hasOwn(CONSTANTS, route)) return route;
        const match = /^(input|le):(0|[1-9][0-9]*)$/.exec(route);
        if (match) {
            const index = Number(match[2]);
            const count = match[1] === 'input' ? inputCount : elementCount;
            if (Number.isSafeInteger(index) && index < count) return route;
        }
    }
    throw new TypeError('Invalid local route: ' + String(route));
}

// A block's output count is exactly its number of configured logic elements.
export function validateBlockConfig(config) {
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
        throw new TypeError('Logic block configuration must be an object');
    }
    const { inputCount = 8, elements } = config;
    if (!Number.isSafeInteger(inputCount) || inputCount < 0) {
        throw new TypeError('inputCount must be a nonnegative integer');
    }
    if (!Array.isArray(elements) || elements.length === 0) {
        throw new TypeError('A block requires at least one logic element');
    }
    const normalizeRoute = route => validateRoute(route, inputCount, elements.length);
    const normalized = Array.from(elements, element => {
        if (!element || typeof element !== 'object' || Array.isArray(element)) {
            throw new TypeError('Invalid logic element entry');
        }
        if (!Array.isArray(element.inputs) || element.inputs.length !== 4) {
            throw new TypeError('Each logic element requires four input routes');
        }
        return Object.freeze({
            logic: validateConfig(element.logic),
            inputs: Object.freeze(Array.from(element.inputs, normalizeRoute)),
            reset: normalizeRoute(element.reset)
        });
    });
    return Object.freeze({ inputCount, elements: Object.freeze(normalized) });
}

function resolveRoute(route, inputs, outputs) {
    if (Object.hasOwn(CONSTANTS, route)) return CONSTANTS[route];
    const [type, index] = route.split(':');
    return (type === 'input' ? inputs : outputs)[Number(index)];
}

export class NonConvergenceError extends Error {
    constructor(maxIterations, phase, outputs) {
        super('Local interconnect did not settle after ' + maxIterations + ' iterations (' + phase + ')');
        this.name = 'NonConvergenceError';
        this.code = 'NON_CONVERGENCE';
        this.iterations = maxIterations;
        this.phase = phase;
        this.outputs = [...outputs];
    }
}

export class LogicBlock {
    #config;
    #elements;
    #inputs;
    #maxIterations;
    #lastIterations = 0;
    #settled = false;
    #pending = false;

    constructor(config, { maxIterations = 64 } = {}) {
        this.#config = validateBlockConfig(config);
        if (!Number.isSafeInteger(maxIterations) || maxIterations < 1) {
            throw new TypeError('maxIterations must be a positive integer');
        }
        this.#maxIterations = maxIterations;
        this.#elements = this.#config.elements.map(element => new LogicElement(element.logic));
        this.reset();
    }

    #validateInputs(inputs) {
        if (!Array.isArray(inputs) || inputs.length !== this.#config.inputCount) {
            throw new TypeError('Expected exactly ' + this.#config.inputCount + ' block inputs');
        }
        const copy = Array.from(inputs);
        if (!copy.every(isValid)) throw new TypeError('Invalid block input signal');
        return copy;
    }

    #route(outputs) {
        const read = route => resolveRoute(route, this.#inputs, outputs);
        return this.#config.elements.map(element => ({
            inputs: element.inputs.map(read),
            reset: read(element.reset)
        }));
    }

    #settle(phase) {
        this.#settled = false;
        this.#lastIterations = 0;
        for (let iteration = 1; iteration <= this.#maxIterations; iteration++) {
            // Every element sees the same previous delta-cycle output snapshot.
            const before = this.getOutputs();
            const routes = this.#route(before);
            this.#elements.forEach((element, i) => element.evaluate(routes[i].inputs));
            const after = this.getOutputs();
            this.#lastIterations = iteration;
            if (after.every((value, i) => value === before[i])) {
                this.#settled = true;
                return after;
            }
        }
        throw new NonConvergenceError(this.#maxIterations, phase, this.getOutputs());
    }

    evaluate(inputs) {
        if (this.#pending) throw new Error('Commit the pending block sample before evaluating');
        this.#inputs = this.#validateInputs(inputs);
        return this.#settle('evaluate');
    }

    sample(inputs, clock) {
        if (this.#pending) throw new Error('Commit the pending block sample before sampling again');
        // Reject malformed stimuli before changing any state.
        if (!isValid(clock)) throw new TypeError('Invalid block clock signal');
        this.#inputs = this.#validateInputs(inputs);
        const before = this.#settle('pre-clock');
        const routes = this.#route(before);
        // All samples use the same settled snapshot; all commits follow sampling.
        this.#elements.forEach((element, i) => element.sample(routes[i].inputs, clock, routes[i].reset));
        this.#pending = true;
        return before;
    }

    commit() {
        if (this.#pending) {
            this.#elements.forEach(element => element.commit());
            this.#pending = false;
            this.#settled = false;
            this.#lastIterations = 0;
        }
        return this.getOutputs();
    }

    step(inputs, clock) {
        this.sample(inputs, clock);
        this.commit();
        return this.#settle('post-clock');
    }

    getOutputs() {
        return this.#elements.map(element => element.getOutput());
    }

    getState() {
        return {
            inputs: [...this.#inputs],
            outputs: this.getOutputs(),
            elements: this.#elements.map(element => element.getState()),
            settled: this.#settled,
            pending: this.#pending,
            iterations: this.#lastIterations
        };
    }

    reset() {
        this.#pending = false;
        this.#inputs = Array(this.#config.inputCount).fill(X);
        this.#elements.forEach(element => element.reset());
        this.#settled = false;
        this.#lastIterations = 0;
    }
}
