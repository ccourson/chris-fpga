import { Signal, isValid, resolve as resolveDrivers } from './signal.js';

const { Z } = Signal;
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const byId = (a, b) => compare(a.id, b.id);

function record(value, name) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
        throw new TypeError(name + ' must be a record');
    }
    return value;
}

function list(value, name) {
    if (!Array.isArray(value)) throw new TypeError(name + ' must be an array');
    return Array.from(value);
}

function id(value, name) {
    if (typeof value !== 'string' || value.length === 0 || /\s/.test(value)) {
        throw new TypeError(name + ' must be a nonempty ID without whitespace');
    }
    return value;
}

function distinct(values, name) {
    if (new Set(values).size !== values.length) throw new TypeError('Duplicate ' + name);
    return values;
}

function freezeSorted(records) {
    return Object.freeze(records.sort(byId));
}

// Normalize the available (not programmed) device routing resources.
export function validateRoutingDevice(device) {
    record(device, 'Routing device');
    const resourceIds = new Set();
    const registerId = value => {
        const key = id(value, 'Resource ID');
        if (resourceIds.has(key)) throw new TypeError('Duplicate resource ID: ' + key);
        resourceIds.add(key);
        return key;
    };

    const segments = list(device.segments, 'segments').map(segment => {
        record(segment, 'Segment');
        const key = registerId(segment.id);
        if (segment.orientation !== 'horizontal' && segment.orientation !== 'vertical') {
            throw new TypeError('Invalid segment orientation: ' + key);
        }
        return Object.freeze({ id: key, orientation: segment.orientation });
    });
    if (!segments.length) throw new TypeError('A routing device needs at least one segment');
    const segmentIds = new Set(segments.map(segment => segment.id));
    const segmentRef = value => {
        if (!segmentIds.has(value)) throw new TypeError('Unknown segment: ' + String(value));
        return value;
    };

    const switchBoxes = list(device.switchBoxes, 'switchBoxes').map(box => {
        record(box, 'Switch box');
        const key = registerId(box.id);
        const switches = list(box.switches, 'switches').map(sw => {
            record(sw, 'Switch');
            const switchId = registerId(sw.id);
            const a = segmentRef(sw.a);
            const b = segmentRef(sw.b);
            if (a === b) throw new TypeError('Switch endpoints must differ: ' + switchId);
            // A bidirectional switch has no endpoint ordering.
            return Object.freeze({ id: switchId, a: compare(a, b) < 0 ? a : b,
                b: compare(a, b) < 0 ? b : a });
        });
        return Object.freeze({ id: key, switches: freezeSorted(switches) });
    });

    const connectionBoxes = list(device.connectionBoxes, 'connectionBoxes').map(box => {
        record(box, 'Connection box');
        const key = registerId(box.id);
        const ports = list(box.ports, 'ports').map(port => {
            record(port, 'Port');
            const portId = registerId(port.id);
            if (!['input', 'output'].includes(port.direction)) {
                throw new TypeError('Invalid port direction: ' + portId);
            }
            const segments = distinct(list(port.segments, 'port segments').map(segmentRef), 'port segment');
            if (!segments.length) throw new TypeError('Port needs at least one candidate segment: ' + portId);
            return Object.freeze({ id: portId, direction: port.direction,
                segments: Object.freeze(segments.sort(compare)) });
        });
        return Object.freeze({ id: key, ports: freezeSorted(ports) });
    });

    return Object.freeze({ segments: freezeSorted(segments),
        switchBoxes: freezeSorted(switchBoxes), connectionBoxes: freezeSorted(connectionBoxes) });
}

function normalizeConfig(device, config) {
    record(config, 'Routing configuration');
    const switches = new Set(device.switchBoxes.flatMap(box => box.switches.map(sw => sw.id)));
    const ports = new Map(device.connectionBoxes.flatMap(box => box.ports.map(port => [port.id, port])));
    const enabledSwitches = distinct(list(config.enabledSwitches, 'enabledSwitches'), 'enabled switch');
    for (const key of enabledSwitches) {
        if (!switches.has(key)) throw new TypeError('Unknown switch: ' + String(key));
    }
    const connected = new Set();
    const connections = list(config.connections, 'connections').map(connection => {
        record(connection, 'Connection');
        const port = ports.get(connection.port);
        if (!port) throw new TypeError('Unknown port: ' + String(connection.port));
        if (connected.has(port.id)) throw new TypeError('Port already connected: ' + port.id);
        if (!port.segments.includes(connection.segment)) {
            throw new TypeError('Segment is not available to port: ' + port.id);
        }
        connected.add(port.id);
        return Object.freeze({ port: port.id, segment: connection.segment });
    });
    return Object.freeze({
        enabledSwitches: Object.freeze(enabledSwitches.sort(compare)),
        connections: Object.freeze(connections.sort((a, b) => compare(a.port, b.port)))
    });
}

export function validateRoutingConfig(device, config) {
    return normalizeConfig(validateRoutingDevice(device), config);
}

// Build electrical nets once using disjoint sets, regardless of switch order.
function buildNets(device, config) {
    const ids = device.segments.map(segment => segment.id);
    const parent = new Map(ids.map(key => [key, key]));
    const rank = new Map(ids.map(key => [key, 0]));
    function find(key) {
        let root = key;
        while (parent.get(root) !== root) root = parent.get(root);
        while (key !== root) {
            const next = parent.get(key);
            parent.set(key, root);
            key = next;
        }
        return root;
    }
    function union(a, b) {
        let x = find(a);
        let y = find(b);
        if (x === y) return;
        if (rank.get(x) < rank.get(y)) [x, y] = [y, x];
        parent.set(y, x);
        if (rank.get(x) === rank.get(y)) rank.set(x, rank.get(x) + 1);
    }
    const enabled = new Set(config.enabledSwitches);
    for (const box of device.switchBoxes) {
        for (const sw of box.switches) {
            if (enabled.has(sw.id)) union(sw.a, sw.b);
        }
    }

    // Sorted segment IDs give each net a canonical, order-independent ID.
    const byRoot = new Map();
    for (const key of ids) {
        const root = find(key);
        if (!byRoot.has(root)) byRoot.set(root, { id: key, segments: [], outputs: [], inputs: [] });
        byRoot.get(root).segments.push(key);
    }
    const ports = new Map(device.connectionBoxes.flatMap(box => box.ports.map(port => [port.id, port])));
    for (const { port, segment } of config.connections) {
        const net = byRoot.get(find(segment));
        net[ports.get(port).direction === 'output' ? 'outputs' : 'inputs'].push(port);
    }
    return [...byRoot.values()].sort(byId);
}

export class GlobalInterconnect {
    #device;
    #config;
    #ports;
    #nets;

    constructor(device, config) {
        this.#device = validateRoutingDevice(device);
        this.#config = normalizeConfig(this.#device, config);
        this.#ports = new Map(this.#device.connectionBoxes
            .flatMap(box => box.ports.map(port => [port.id, port])).sort((a, b) => compare(a[0], b[0])));
        this.#nets = buildNets(this.#device, this.#config);
    }

    getTopology() {
        return {
            device: this.#device,
            config: this.#config,
            nets: this.#nets.map(net => ({
                id: net.id, segments: [...net.segments],
                outputs: [...net.outputs], inputs: [...net.inputs]
            }))
        };
    }

    // Pure relative to the installed topology: no retained runtime values.
    resolve(drivers = {}) {
        record(drivers, 'Drivers');
        const supplied = new Map();
        for (const [port, value] of Object.entries(drivers)) {
            if (this.#ports.get(port)?.direction !== 'output') {
                throw new TypeError('Unknown or non-output driver port: ' + port);
            }
            if (!isValid(value)) throw new TypeError('Invalid driver signal: ' + port);
            supplied.set(port, value);
        }
        const segments = new Map();
        const inputs = new Map([...this.#ports].filter(([, port]) => port.direction === 'input')
            .map(([key]) => [key, Z]));
        const nets = this.#nets.map(net => {
            const activeDrivers = net.outputs.map(port => ({ port, value: supplied.get(port) ?? Z }));
            const value = resolveDrivers(activeDrivers.map(driver => driver.value));
            for (const key of net.segments) segments.set(key, value);
            for (const port of net.inputs) inputs.set(port, value);
            return {
                id: net.id, segments: [...net.segments], drivers: activeDrivers,
                inputs: [...net.inputs], value
            };
        });
        return {
            segments: Object.fromEntries([...segments].sort((a, b) => compare(a[0], b[0]))),
            inputs: Object.fromEntries(inputs),
            nets
        };
    }
}
