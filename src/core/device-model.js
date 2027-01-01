import { validateRoutingDevice, validateRoutingConfig } from './global-interconnect.js';
import { validateClockDevice, validateClockConfig } from './clock-distribution.js';
import { validateBlockConfig } from './logic-block.js';
import { validateIOConfig } from './io-block.js';
import { SimulationEngine } from './simulation-engine.js';

export const SCHEMA_VERSION = 1;
export const DEVICE_FORMAT = 'cfa-device';
export const CONFIG_FORMAT = 'cfa-configuration';
const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0;
const byID = (a,b) => compare(a.id,b.id);

function require(condition,message) {
    if (!condition) throw new TypeError(message);
}
function record(value,name) {
    require(value && typeof value === 'object' && !Array.isArray(value) &&
        [Object.prototype,null].includes(Object.getPrototypeOf(value)),name + ' must be a record');
    return value;
}
function list(value,name) {
    require(Array.isArray(value),name + ' must be an array');
    return Array.from(value);
}
function integer(value,min,max,name) {
    require(Number.isSafeInteger(value) && value >= min && value <= max,name + ' is out of range');
    return value;
}
function id(value,name) {
    require(typeof value === 'string' && value.length > 0 && !/\s/.test(value),'Invalid ' + name + ' ID');
    return value;
}
function version(value,name) {
    require(typeof value === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value),
        'Invalid ' + name + ' version');
    return value;
}
function header(value,format) {
    record(value,format);
    require(value.format === format,'Invalid format; expected ' + format);
    require(value.schemaVersion === SCHEMA_VERSION,'Unsupported ' + format + ' schema version');
}
function freeze(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        Object.values(value).forEach(freeze);
        Object.freeze(value);
    }
    return value;
}
function unique(values,name) {
    require(new Set(values).size === values.length,'Duplicate ' + name);
    return values;
}
function vertexKey(x,y) { return x + ':' + y; }
function segmentKey(orientation,x,y,track) { return orientation + ':' + x + ':' + y + ':' + track; }
function endpoints(segment) {
    const {orientation,x,y} = segment;
    return [vertexKey(x,y),orientation === 'horizontal' ? vertexKey(x+1,y) : vertexKey(x,y+1)];
}

// Version 1 describes a uniform rectangular grid with LUT4 blocks, legal
// adjacent channel connections, and same-track switches at grid vertices.
export function validateDevice(device) {
    header(device,DEVICE_FORMAT);
    const deviceID = id(device.id,'device');
    const deviceVersion = version(device.version,'device');
    const a = record(device.architecture,'architecture');
    const columns = integer(a.columns,1,Number.MAX_SAFE_INTEGER,'columns');
    const rows = integer(a.rows,1,Number.MAX_SAFE_INTEGER,'rows');
    const tracksPerChannel = integer(a.tracksPerChannel,1,Number.MAX_SAFE_INTEGER,'tracksPerChannel');
    const logicElementsPerBlock = integer(a.logicElementsPerBlock,1,Number.MAX_SAFE_INTEGER,'logicElementsPerBlock');
    const dataInputsPerBlock = integer(a.dataInputsPerBlock,0,Number.MAX_SAFE_INTEGER,'dataInputsPerBlock');
    require(a.lutInputs === 4,'Schema v1 supports LUT4 only');
    const ioBlocks = integer(a.ioBlocks,0,2*(columns+rows),'ioBlocks');
    const clockSources = integer(a.clockSources,0,Number.MAX_SAFE_INTEGER,'clockSources');
    const blockCount=columns*rows;
    const vertexCount=(columns+1)*(rows+1);
    const segmentCount=((rows+1)*columns+(columns+1)*rows)*tracksPerChannel;
    require([blockCount,vertexCount,segmentCount].every(Number.isSafeInteger),'Device dimensions exceed safe integer capacity');
    const architecture={columns,rows,tracksPerChannel,logicElementsPerBlock,dataInputsPerBlock,lutInputs:4,ioBlocks,clockSources};

    const routing = validateRoutingDevice(device.routing);
    const clocks = validateClockDevice(device.clocks);
    require(routing.segments.length === segmentCount,'Routing segment count does not match device dimensions');
    require(routing.switchBoxes.length === vertexCount,'Switch box count does not match device dimensions');
    require(clocks.sources.length === clockSources,'Clock source count mismatch');
    require(clocks.sinks.length === blockCount,'Clock sink count mismatch');
    const usedIDs=new Set();
    function register(key) {
        require(!usedIDs.has(key),'Duplicate device resource ID: ' + key);
        usedIDs.add(key);
    }
    clocks.sources.forEach(register); clocks.sinks.forEach(register);
    const rawSegments=new Map(device.routing.segments.map(s=>[s.id,s]));
    const segmentPositions=new Set();
    const segments=routing.segments.map(segment=>{
        register(segment.id);
        const raw=rawSegments.get(segment.id);
        const x=integer(raw.x,0,columns-(segment.orientation==='horizontal'?1:0),'segment x');
        const y=integer(raw.y,0,rows-(segment.orientation==='vertical'?1:0),'segment y');
        const track=integer(raw.track,0,tracksPerChannel-1,'segment track');
        const key=segmentKey(segment.orientation,x,y,track);
        require(!segmentPositions.has(key),'Duplicate channel segment position');
        segmentPositions.add(key);
        return {...segment,x,y,track};
    });
    const segmentByID=new Map(segments.map(s=>[s.id,s]));
    const segmentByPosition=new Map(segments.map(s=>[segmentKey(s.orientation,s.x,s.y,s.track),s.id]));
    const rawSwitches=new Map(device.routing.switchBoxes.map(box=>[box.id,box]));
    const vertices=new Set();
    const switchBoxes=routing.switchBoxes.map(box=>{
        register(box.id);
        const raw=rawSwitches.get(box.id);
        const x=integer(raw.x,0,columns,'switch box x');
        const y=integer(raw.y,0,rows,'switch box y');
        const vertex=vertexKey(x,y);
        require(!vertices.has(vertex),'Duplicate switch box position');
        vertices.add(vertex);
        const pairs=new Set();
        const switches=box.switches.map(sw=>{
            register(sw.id);
            const a=segmentByID.get(sw.a),b=segmentByID.get(sw.b);
            require(a.track===b.track && endpoints(a).includes(vertex) && endpoints(b).includes(vertex),
                'Switch ' + sw.id + ' must join incident segments on the same track');
            const key=JSON.stringify([sw.a,sw.b]);
            require(!pairs.has(key),'Duplicate switch endpoints: ' + sw.id);
            pairs.add(key);
            return {...sw};
        });
        return {id:box.id,x,y,switches};
    });

    const blockPositions=new Set(), ioPositions=new Set(), usedClockSinks=new Set();
    const allowedSegments=new Map();
    function bordering(coords) {
        const allowed=new Set();
        // Work on the declared segment list rather than allocating unbounded
        // geometry from an untrusted dimension alone.
        for (const segment of segments) {
            if (coords.some(([orientation,x,y])=>segment.orientation===orientation && segment.x===x && segment.y===y)) {
                allowed.add(segmentByPosition.get(segmentKey(segment.orientation,segment.x,segment.y,segment.track)));
            }
        }
        return allowed;
    }
    const blocks=list(device.blocks,'blocks').map(block=>{
        record(block,'block');
        const key=id(block.id,'block');
        register(key);
        const x=integer(block.x,0,columns-1,'block x');
        const y=integer(block.y,0,rows-1,'block y');
        const pos=vertexKey(x,y);
        require(!blockPositions.has(pos),'Duplicate logic block position');
        blockPositions.add(pos);
        const inputs=list(block.inputs,'block inputs');
        const outputs=list(block.outputs,'block outputs');
        require(inputs.length===dataInputsPerBlock && outputs.length===logicElementsPerBlock,
            'Block port capacity mismatch: ' + key);
        require(clocks.sinks.includes(block.clock) && !usedClockSinks.has(block.clock),'Invalid or duplicate block clock sink: ' + key);
        usedClockSinks.add(block.clock);
        allowedSegments.set(key,bordering([['horizontal',x,y],['horizontal',x,y+1],['vertical',x,y],['vertical',x+1,y]]));
        return {id:key,x,y,inputs,outputs,clock:block.clock};
    }).sort(byID);
    require(blocks.length===blockCount,'Logic block count mismatch');

    const io=list(device.io,'io').map(pin=>{
        record(pin,'I/O block');
        const key=id(pin.id,'I/O block');
        register(key);
        require(['north','south','west','east'].includes(pin.side),'Invalid I/O side: ' + key);
        const horizontal=pin.side==='north'||pin.side==='south';
        const index=integer(pin.index,0,(horizontal?columns:rows)-1,'I/O index');
        const pos=pin.side+':'+index;
        require(!ioPositions.has(pos),'Duplicate I/O position');
        ioPositions.add(pos);
        const coords=horizontal?[['horizontal',index,pin.side==='north'?0:rows]]:
            [['vertical',pin.side==='west'?0:columns,index]];
        allowedSegments.set(key,bordering(coords));
        return {id:key,side:pin.side,index,data:pin.data,enable:pin.enable,read:pin.read};
    }).sort(byID);
    require(io.length===ioBlocks,'I/O block count mismatch');

    const expectedPorts=new Map();
    function expect(port,owner,direction) {
        id(port,'routing port');
        require(!expectedPorts.has(port),'Duplicate assembly port binding: ' + port);
        expectedPorts.set(port,{owner,direction});
    }
    for (const block of blocks) {
        block.inputs.forEach(port=>expect(port,block.id,'input'));
        block.outputs.forEach(port=>expect(port,block.id,'output'));
    }
    for (const pin of io) {
        expect(pin.data,pin.id,'input');
        expect(pin.enable,pin.id,'input');
        expect(pin.read,pin.id,'output');
    }
    const rawBoxes=new Map(device.routing.connectionBoxes.map(box=>[box.id,box]));
    const owners=new Set();
    const connectionBoxes=routing.connectionBoxes.map(box=>{
        register(box.id);
        const owner=rawBoxes.get(box.id).owner;
        require(allowedSegments.has(owner) && !owners.has(owner),'Invalid or duplicate connection box owner');
        owners.add(owner);
        const ports=box.ports.map(port=>{
            register(port.id);
            const expected=expectedPorts.get(port.id);
            require(expected && expected.owner===owner && expected.direction===port.direction,
                'Incorrect owner or direction for routing port: ' + port.id);
            expectedPorts.delete(port.id);
            require(port.segments.every(segment=>allowedSegments.get(owner).has(segment)),
                'Non-adjacent candidate segment for port: ' + port.id);
            return {id:port.id,direction:port.direction,segments:[...port.segments]};
        });
        return {id:box.id,owner,ports};
    });
    require(expectedPorts.size===0 && owners.size===blocks.length+io.length,'Missing assembly ports or connection boxes');

    return freeze({format:DEVICE_FORMAT,schemaVersion:SCHEMA_VERSION,id:deviceID,version:deviceVersion,architecture,
        routing:{segments,switchBoxes,connectionBoxes},clocks,blocks,io});
}

function programEntries(entries,resources,normalize,name) {
    const available=new Map(resources.map(resource=>[resource.id,resource]));
    const result=list(entries,name+' configurations').map(entry=>{
        record(entry,name+' configuration');
        const resource=available.get(entry.id);
        require(resource,'Unknown or duplicate '+name+' configuration: '+String(entry.id));
        available.delete(entry.id);
        return {id:entry.id,config:normalize(entry.config,resource)};
    }).sort(byID);
    require(available.size===0,'Missing '+name+' configuration: '+[...available.keys()].join(', '));
    return result;
}

function validateProgram(device,config) {
    header(config,CONFIG_FORMAT);
    require(config.deviceId===device.id && config.deviceVersion===device.version,'Configuration targets a different device ID or version');
    const routing=validateRoutingConfig(device.routing,config.routing);
    const clocks=validateClockConfig(device.clocks,config.clocks);
    const blocks=programEntries(config.blocks,device.blocks,(raw,resource)=>{
        const block=validateBlockConfig(raw);
        require(block.inputCount===resource.inputs.length && block.elements.length===resource.outputs.length,
            'Programmed block exceeds or does not match device capacity: '+resource.id);
        return block;
    },'logic block');
    const io=programEntries(config.io,device.io,raw=>validateIOConfig(raw),'I/O');
    return freeze({format:CONFIG_FORMAT,schemaVersion:SCHEMA_VERSION,deviceId:device.id,deviceVersion:device.version,
        routing,clocks,blocks,io});
}

export function validateConfiguration(device,config) {
    return validateProgram(validateDevice(device),config);
}
function parse(text,name) {
    require(typeof text==='string',name+' JSON must be a string');
    try { return JSON.parse(text); }
    catch (error) { throw new SyntaxError('Invalid '+name+' JSON: '+error.message); }
}
export function parseDeviceJSON(text) { return validateDevice(parse(text,'device')); }
export function parseConfigurationJSON(device,text) { return validateConfiguration(device,parse(text,'configuration')); }
export function serializeDeviceJSON(device) { return JSON.stringify(validateDevice(device),null,2)+'\n'; }
export function serializeConfigurationJSON(device,config) {
    return JSON.stringify(validateConfiguration(device,config),null,2)+'\n';
}
export function createSimulationEngine(device,config,options) {
    const definition=validateDevice(device);
    const program=validateProgram(definition,config);
    // Only the validated low-level assembly is passed to M07.
    const assembly = ({routing,clocks,blocks,io}) => ({routing,clocks,blocks,io});
    return new SimulationEngine(assembly(definition),assembly(program),options);
}
