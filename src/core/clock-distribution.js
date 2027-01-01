import { Signal, isValid, risingEdge, fallingEdge } from './signal.js';

const { LOW, HIGH, Z } = Signal;
export const MAX_CLOCK_BATCH = 1024;
const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0;

function record(value, name) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
        throw new TypeError(name + ' must be a record');
    }
}

function list(value, name) {
    if (!Array.isArray(value)) throw new TypeError(name + ' must be an array');
    return Array.from(value);
}

function positiveInteger(value, name) {
    if (!Number.isSafeInteger(value) || value < 1) {
        throw new TypeError(name + ' must be a positive safe integer');
    }
    return value;
}

function checkSignal(value, name) {
    if (!isValid(value)) throw new TypeError('Invalid ' + name + ' signal');
}

export function validateClockDevice(device) {
    record(device, 'Clock device');
    const seen = new Set();
    function normalizeIDs(values, name) {
        return Object.freeze(list(values, name).map(id => {
            if (typeof id !== 'string' || id.length === 0 || /\s/.test(id)) {
                throw new TypeError('Invalid clock resource ID');
            }
            if (seen.has(id)) throw new TypeError('Duplicate clock resource ID: ' + id);
            seen.add(id);
            return id;
        }).sort(compare));
    }
    return Object.freeze({
        sources: normalizeIDs(device.sources,'sources'),
        sinks: normalizeIDs(device.sinks,'sinks')
    });
}

function normalizeConfig(device, config) {
    record(config, 'Clock configuration');
    const sourceIDs = new Set(device.sources);
    const sinkIDs = new Set(device.sinks);
    const configured = new Set();
    const sources = list(config.sources,'source configurations').map(source => {
        record(source,'Clock source configuration');
        const { id, mode } = source;
        if (!sourceIDs.has(id)) throw new TypeError('Unknown clock source: ' + String(id));
        if (configured.has(id)) throw new TypeError('Duplicate clock source configuration: ' + id);
        configured.add(id);
        if (mode === 'manual') {
            const { initial = LOW } = source;
            checkSignal(initial,'initial clock');
            return Object.freeze({ id, mode, initial });
        }
        if (mode === 'periodic') {
            const lowTicks = positiveInteger(source.lowTicks,'lowTicks');
            const highTicks = positiveInteger(source.highTicks,'highTicks');
            if (!Number.isSafeInteger(lowTicks + highTicks)) throw new TypeError('Clock period is too large');
            return Object.freeze({ id, mode, lowTicks, highTicks });
        }
        throw new TypeError('Invalid clock source mode: ' + String(mode));
    });
    if (configured.size !== sourceIDs.size) throw new TypeError('Every clock source must be configured');
    const assigned = new Set();
    const connections = list(config.connections,'clock connections').map(connection => {
        record(connection,'Clock connection');
        const { sink, source } = connection;
        if (!sinkIDs.has(sink)) throw new TypeError('Unknown clock sink: ' + String(sink));
        if (!sourceIDs.has(source)) throw new TypeError('Unknown clock source: ' + String(source));
        if (assigned.has(sink)) throw new TypeError('Clock sink already connected: ' + sink);
        assigned.add(sink);
        return Object.freeze({ sink, source });
    });
    return Object.freeze({
        sources: Object.freeze(sources.sort((a,b) => compare(a.id,b.id))),
        connections: Object.freeze(connections.sort((a,b) => compare(a.sink,b.sink)))
    });
}

export function validateClockConfig(device, config) {
    return normalizeConfig(validateClockDevice(device),config);
}

function transition(previous, value) {
    return {
        previous, value,
        rising: risingEdge(previous,value),
        falling: fallingEdge(previous,value)
    };
}

export class ClockNetwork {
    #device;
    #config;
    #sourceConfig;
    #connections;
    #tick = 0;
    #current;
    #previous;
    #maxBatch;

    constructor(device, config, { maxBatch = MAX_CLOCK_BATCH } = {}) {
        this.#device = validateClockDevice(device);
        this.#config = normalizeConfig(this.#device,config);
        this.#maxBatch = positiveInteger(maxBatch,'maxBatch');
        if (this.#maxBatch > MAX_CLOCK_BATCH) throw new TypeError('maxBatch cannot exceed ' + MAX_CLOCK_BATCH);
        this.#sourceConfig = new Map(this.#config.sources.map(source => [source.id,source]));
        this.#connections = new Map(this.#config.connections.map(({sink,source}) => [sink,source]));
        this.reset();
    }

    getTopology() {
        return { device: this.#device, config: this.#config };
    }

    getState() {
        const sources = Object.fromEntries(this.#device.sources.map(id =>
            [id,transition(this.#previous.get(id),this.#current.get(id))]));
        const sinks = Object.fromEntries(this.#device.sinks.map(id => {
            const source = this.#connections.get(id);
            return [id,transition(this.#previous.get(source) ?? Z,this.#current.get(source) ?? Z)];
        }));
        return { tick: this.#tick, sources, sinks };
    }

    reset() {
        this.#tick = 0;
        this.#current = new Map(this.#config.sources.map(source =>
            [source.id,source.mode === 'manual' ? source.initial : LOW]));
        this.#previous = new Map(this.#current);
        return this.getState();
    }

    step(manualUpdates = {}) {
        record(manualUpdates,'Manual clock updates');
        const updates = new Map();
        for (const [id,value] of Object.entries(manualUpdates)) {
            if (this.#sourceConfig.get(id)?.mode !== 'manual') {
                throw new TypeError('Unknown or non-manual clock source: ' + id);
            }
            checkSignal(value,'manual clock');
            updates.set(id,value);
        }
        if (this.#tick === Number.MAX_SAFE_INTEGER) throw new RangeError('Clock tick limit exceeded');
        const tick = this.#tick + 1;
        const next = new Map();
        for (const source of this.#config.sources) {
            const value = source.mode === 'periodic'
                ? (tick % (source.lowTicks + source.highTicks) < source.lowTicks ? LOW : HIGH)
                : updates.get(source.id) ?? this.#current.get(source.id);
            next.set(source.id,value);
        }
        // Install all values together after validation and calculation.
        this.#previous = this.#current;
        this.#current = next;
        this.#tick = tick;
        return this.getState();
    }

    run(count) {
        if (!Number.isSafeInteger(count) || count < 0 || count > this.#maxBatch) {
            throw new RangeError('Clock batch must be an integer from 0 to ' + this.#maxBatch);
        }
        if (count > Number.MAX_SAFE_INTEGER - this.#tick) throw new RangeError('Clock tick limit exceeded');
        const snapshots = [];
        for (let i = 0; i < count; i++) snapshots.push(this.step());
        return snapshots;
    }
}
