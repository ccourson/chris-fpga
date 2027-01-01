import { Signal, isValid } from './signal.js';
import { LogicBlock, NonConvergenceError, validateBlockConfig } from './logic-block.js';
import { GlobalInterconnect } from './global-interconnect.js';
import { IOBlock } from './io-block.js';
import { ClockNetwork, MAX_CLOCK_BATCH } from './clock-distribution.js';

const { Z } = Signal;
export const MAX_GLOBAL_DELTAS = 1024;
const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0;
const same = (a,b) => a.length === b.length && a.every((value,i) => value === b[i]);

function record(value, name) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        ![Object.prototype,null].includes(Object.getPrototypeOf(value))) {
        throw new TypeError(name + ' must be a record');
    }
}
function list(value,name) {
    if (!Array.isArray(value)) throw new TypeError(name + ' must be an array');
    return Array.from(value);
}
function resourceID(value) {
    if (typeof value !== 'string' || !value.length || /\s/.test(value)) {
        throw new TypeError('Invalid assembly resource ID');
    }
    return value;
}
function boundedInteger(value,max,name) {
    if (!Number.isSafeInteger(value) || value < 1 || value > max) {
        throw new TypeError(name + ' must be an integer from 1 to ' + max);
    }
    return value;
}

function configMap(entries,name) {
    const map = new Map();
    for (const entry of list(entries,name)) {
        record(entry,name + ' entry');
        const id = resourceID(entry.id);
        if (map.has(id)) throw new TypeError('Duplicate ' + name + ' configuration: ' + id);
        map.set(id,entry.config);
    }
    return map;
}

// Validate the provisional device/config cross-references before simulation.
function assemble(device,config,maxBatch) {
    record(device,'Device');
    record(config,'Configuration');
    const routing = new GlobalInterconnect(device.routing,config.routing);
    const clocks = new ClockNetwork(device.clocks,config.clocks,{maxBatch});
    const ports = new Map(routing.getTopology().device.connectionBoxes.flatMap(box =>
        box.ports.map(port => [port.id,port.direction])));
    const sinks = new Set(clocks.getTopology().device.sinks);
    const usedPorts = new Set();
    const usedSinks = new Set();
    const usedIDs = new Set();
    function register(id) {
        resourceID(id);
        if (usedIDs.has(id)) throw new TypeError('Duplicate assembly resource: ' + id);
        usedIDs.add(id);
    }
    function bind(port,direction) {
        if (port === null) return null;
        if (ports.get(port) !== direction) throw new TypeError('Invalid ' + direction + ' routing port: ' + String(port));
        if (usedPorts.has(port)) throw new TypeError('Routing port already bound: ' + port);
        usedPorts.add(port);
        return port;
    }
    function bindClock(sink) {
        if (sink === null) return null;
        if (!sinks.has(sink)) throw new TypeError('Unknown clock sink: ' + String(sink));
        if (usedSinks.has(sink)) throw new TypeError('Clock sink already bound: ' + sink);
        usedSinks.add(sink);
        return sink;
    }
    const blockConfig = configMap(config.blocks,'block');
    const ioConfig = configMap(config.io,'I/O');
    const blocks = list(device.blocks,'blocks').map(entry => {
        record(entry,'Block definition');
        const {id} = entry;
        register(id);
        if (!blockConfig.has(id)) throw new TypeError('Missing block configuration: ' + id);
        const normalized = validateBlockConfig(blockConfig.get(id));
        blockConfig.delete(id);
        const inputs = list(entry.inputs,'block inputs').map(port => bind(port,'input'));
        const outputs = list(entry.outputs,'block outputs').map(port => bind(port,'output'));
        if (inputs.length !== normalized.inputCount || outputs.length !== normalized.elements.length) {
            throw new TypeError('Block port count mismatch: ' + id);
        }
        return {id,inputs,outputs,clock:bindClock(entry.clock),block:new LogicBlock(normalized)};
    }).sort((a,b)=>compare(a.id,b.id));
    const io = list(device.io,'I/O definitions').map(entry => {
        record(entry,'I/O definition');
        const {id} = entry;
        register(id);
        if (!ioConfig.has(id)) throw new TypeError('Missing I/O configuration: ' + id);
        const block = new IOBlock(ioConfig.get(id));
        ioConfig.delete(id);
        return {id,data:bind(entry.data,'input'),enable:bind(entry.enable,'input'),
            read:bind(entry.read,'output'),block};
    }).sort((a,b)=>compare(a.id,b.id));
    if (blockConfig.size || ioConfig.size) throw new TypeError('Configuration refers to an unknown assembly resource');
    return {routing,clocks,blocks,io};
}

export class SimulationError extends Error {
    constructor({tick,phase,iterations,resource = null,localIterations = null}) {
        super('Non-converging ' + (resource === null ? 'global fabric' : 'logic block ' + resource) +
            ' at tick ' + tick + ' (' + phase + ')');
        this.name = 'SimulationError';
        this.code = 'NON_CONVERGENCE';
        this.tick = tick;
        this.phase = phase;
        this.iterations = iterations;
        this.resource = resource;
        this.localIterations = localIterations;
    }
}

export class SimulationEngine {
    #routing;
    #clocks;
    #blocks;
    #io;
    #pins = new Map();
    #external = new Map();
    #manualSources;
    #maxDelta;
    #maxBatch;
    #settled = false;
    #phase = 'initialize';
    #iterations = 0;
    #lastError = null;

    constructor(device,config,{maxDelta = 64,maxBatch = MAX_CLOCK_BATCH} = {}) {
        // Versioned documents must pass M08's format, geometry and compatibility
        // checks rather than silently using this low-level assembly constructor.
        if ([device,config].some(value => value && typeof value === 'object' &&
            ['format','schemaVersion','deviceId','deviceVersion'].some(key => Object.hasOwn(value,key)))) {
            throw new TypeError('Use createSimulationEngine for versioned device/configuration documents');
        }
        this.#maxDelta = boundedInteger(maxDelta,MAX_GLOBAL_DELTAS,'maxDelta');
        this.#maxBatch = boundedInteger(maxBatch,MAX_CLOCK_BATCH,'maxBatch');
        const {routing,clocks,blocks,io} = assemble(device,config,this.#maxBatch);
        this.#routing = routing;
        this.#clocks = clocks;
        this.#blocks = blocks;
        this.#io = io;
        this.#manualSources = new Set(clocks.getTopology().config.sources
            .filter(source=>source.mode === 'manual').map(source=>source.id));
        this.reset();
    }

    #drivers() {
        const drivers = new Map();
        for (const {outputs,block} of this.#blocks) {
            block.getOutputs().forEach((value,i) => {
                if (outputs[i] !== null) drivers.set(outputs[i],value);
            });
        }
        for (const {id,read} of this.#io) {
            if (read !== null) drivers.set(read,this.#pins.get(id).fabricInput);
        }
        return Object.fromEntries(drivers);
    }

    #read(routing,port) {
        return port === null ? Z : routing.inputs[port];
    }

    #fail(resource = null,localIterations = null) {
        const error = new SimulationError({
            tick:this.#clocks.getState().tick,phase:this.#phase,
            iterations:this.#iterations,resource,localIterations
        });
        this.#lastError = {code:error.code,tick:error.tick,phase:error.phase,
            iterations:error.iterations,resource:error.resource,localIterations:error.localIterations};
        throw error;
    }

    #settle(phase) {
        this.#phase = phase;
        this.#settled = false;
        this.#lastError = null;
        this.#iterations = 0;
        for (let iteration = 1; iteration <= this.#maxDelta; iteration++) {
            this.#iterations = iteration;
            // One frozen-in-time routing snapshot per global delta. Only dirty
            // component inputs are evaluated; outputs publish for the next delta.
            const routed = this.#routing.resolve(this.#drivers());
            let changed = false;
            for (const {id,inputs,block} of this.#blocks) {
                const next = inputs.map(port=>this.#read(routed,port));
                const before = block.getState();
                if (before.settled && same(before.inputs,next)) continue;
                let after;
                try { after = block.evaluate(next); }
                catch (error) {
                    if (error instanceof NonConvergenceError) this.#fail(id,error.iterations);
                    throw error;
                }
                if (!same(before.outputs,after)) changed = true;
            }
            for (const {id,data,enable,block} of this.#io) {
                const before = this.#pins.get(id);
                const fabricData = this.#read(routed,data);
                const outputEnable = this.#read(routed,enable);
                const externalDrivers = this.#external.get(id);
                if (before.fabricData === fabricData && before.outputEnable === outputEnable &&
                    same(before.externalDrivers,externalDrivers)) continue;
                const after = block.evaluate({fabricData,outputEnable,externalDrivers});
                this.#pins.set(id,after);
                if (before.fabricInput !== after.fabricInput) changed = true;
            }
            if (!changed) {
                this.#settled = true;
                return routed;
            }
        }
        this.#fail();
    }

    #sampleCommit(routed,clocks) {
        // Every block receives the same stable routing snapshot, and all blocks
        // sample before any block commits.
        for (const {clock,inputs,block} of this.#blocks) {
            block.sample(inputs.map(port=>this.#read(routed,port)),
                clock === null ? Z : clocks.sinks[clock].value);
        }
        for (const {block} of this.#blocks) block.commit();
    }

    reset() {
        const clocks = this.#clocks.reset();
        for (const {block} of this.#blocks) block.reset();
        this.#external = new Map(this.#io.map(({id})=>[id,[]]));
        this.#pins = new Map(this.#io.map(({id,block})=>
            [id,block.evaluate({fabricData:Z,outputEnable:Z,externalDrivers:[]})]));
        const routed = this.#settle('initialize');
        // Establish clock history at tick zero. M02 initially stores X, so
        // these strict X-to-value transitions cannot trigger a register edge.
        this.#sampleCommit(routed,clocks);
        this.#settle('initialize');
        return this.getState();
    }

    applyStimuli(stimuli = {}) {
        record(stimuli,'External stimuli');
        const updates = new Map();
        for (const [id,value] of Object.entries(stimuli)) {
            if (!this.#external.has(id)) throw new TypeError('Unknown I/O pin: ' + id);
            const drivers = Array.isArray(value) ? Array.from(value) : [value];
            if (!drivers.every(isValid)) throw new TypeError('Invalid external signal: ' + id);
            updates.set(id,drivers);
        }
        // Publish external changes simultaneously against the preceding pad
        // data/enable snapshot before evaluating downstream fabric. This also
        // permits a new stimulus to quiesce a previously oscillating local block.
        for (const {id,block} of this.#io) {
            if (!updates.has(id)) continue;
            const externalDrivers = updates.get(id);
            const previous = this.#pins.get(id);
            this.#external.set(id,externalDrivers);
            this.#pins.set(id,block.evaluate({
                fabricData:previous.fabricData,outputEnable:previous.outputEnable,externalDrivers
            }));
        }
        this.#settle('stimulus');
        return this.getState();
    }

    #advance(clockUpdates) {
        const routed = this.#settle('pre-clock');
        const clocks = this.#clocks.step(clockUpdates);
        this.#sampleCommit(routed,clocks);
        this.#settle('post-clock');
    }

    step(clockUpdates = {}) {
        record(clockUpdates,'Manual clock updates');
        const updates = new Map();
        for (const [id,value] of Object.entries(clockUpdates)) {
            if (!this.#manualSources.has(id) || !isValid(value)) {
                throw new TypeError('Invalid manual clock update: ' + id);
            }
            updates.set(id,value);
        }
        this.#advance(Object.fromEntries(updates));
        return this.getState();
    }

    run(ticks) {
        if (!Number.isSafeInteger(ticks) || ticks < 0 || ticks > this.#maxBatch) {
            throw new RangeError('Simulation batch must be an integer from 0 to ' + this.#maxBatch);
        }
        if (ticks > Number.MAX_SAFE_INTEGER - this.#clocks.getState().tick) {
            throw new RangeError('Simulation tick limit exceeded');
        }
        for (let i = 0; i < ticks; i++) this.#advance({});
        return this.getState();
    }

    getState() {
        const clocks = this.#clocks.getState();
        return {
            tick:clocks.tick,settled:this.#settled,phase:this.#phase,iterations:this.#iterations,
            error:this.#lastError === null ? null : {...this.#lastError},
            clocks,
            blocks:Object.fromEntries(this.#blocks.map(({id,block})=>[id,block.getState()])),
            io:Object.fromEntries(this.#io.map(({id})=>{
                const pin = this.#pins.get(id);
                return [id,{...pin,externalDrivers:[...pin.externalDrivers]}];
            })),
            routing:this.#routing.resolve(this.#drivers())
        };
    }
}
