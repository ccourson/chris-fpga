import { Signal, isValid, resolve, triState } from './signal.js';

const { LOW, HIGH, X, Z } = Signal;

function record(value, name) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
        throw new TypeError(name + ' must be a record');
    }
}

function checkSignal(value, name) {
    if (!isValid(value)) throw new TypeError('Invalid ' + name + ' signal');
}

export function validateIOConfig(config) {
    record(config, 'I/O block configuration');
    const { mode, enableMode } = config;
    if (!['input', 'output', 'bidirectional'].includes(mode)) {
        throw new TypeError('Invalid I/O block mode');
    }
    if (!['always', 'disabled', 'signal'].includes(enableMode)) {
        throw new TypeError('Invalid output-enable mode');
    }
    return Object.freeze({ mode, enableMode });
}

// One virtual perimeter pin. Its electrical behavior has no retained state.
export class IOBlock {
    #config;

    constructor(config) {
        this.#config = validateIOConfig(config);
    }

    getConfig() {
        return this.#config;
    }

    evaluate(stimulus = {}) {
        record(stimulus, 'I/O stimulus');
        const { fabricData = Z, outputEnable = X, externalDrivers = [] } = stimulus;
        checkSignal(fabricData, 'fabric data');
        checkSignal(outputEnable, 'output enable');
        if (!Array.isArray(externalDrivers)) {
            throw new TypeError('externalDrivers must be an array of M01 signals');
        }
        const external = Array.from(externalDrivers);
        external.forEach(value => checkSignal(value, 'external driver'));

        const { mode, enableMode } = this.#config;
        const effectiveEnable = mode === 'input' || enableMode === 'disabled'
            ? LOW : enableMode === 'always' ? HIGH : outputEnable;

        const internalDrive = triState(fabricData, effectiveEnable);
        const externalDrive = resolve(external);
        const drivers = [internalDrive, ...external];
        const pin = resolve(drivers);
        const fabricInput = mode === 'output' ? Z : pin;

        // A resolved X is not always contention: a driver may itself be X.
        // Report contention only when definite opposing binary drivers exist.
        const contention = drivers.includes(LOW) && drivers.includes(HIGH);

        return {
            fabricData, outputEnable, effectiveEnable,
            externalDrivers: external, externalDrive, internalDrive,
            pin, fabricInput, contention
        };
    }
}
