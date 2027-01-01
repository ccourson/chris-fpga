import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Signal } from '../../src/core/signal.js';
import { LogicBlock } from '../../src/core/logic-block.js';
import { GlobalInterconnect, validateRoutingDevice, validateRoutingConfig }
    from '../../src/core/global-interconnect.js';

const { LOW, HIGH, X, Z } = Signal;
const device = () => ({
    segments: [
        { id: 'H0', orientation: 'horizontal' },
        { id: 'V0', orientation: 'vertical' },
        { id: 'H1', orientation: 'horizontal' },
        { id: 'V1', orientation: 'vertical' }
    ],
    switchBoxes: [
        { id: 'SB0', switches: [{ id: 'S0', a: 'H0', b: 'V0' }] },
        { id: 'SB1', switches: [{ id: 'S1', a: 'V0', b: 'H1' },
            { id: 'S2', a: 'H1', b: 'V1' }, { id: 'S3', a: 'V1', b: 'H0' }] }
    ],
    connectionBoxes: [
        { id: 'CB0', ports: [
            { id: 'LB0.out0', direction: 'output', segments: ['H0', 'V0'] },
            { id: 'LB0.in0', direction: 'input', segments: ['H0', 'V0'] }
        ] },
        { id: 'CB1', ports: [
            { id: 'LB1.out0', direction: 'output', segments: ['H1'] },
            { id: 'LB1.in0', direction: 'input', segments: ['H1', 'V1'] },
            { id: 'LB1.in1', direction: 'input', segments: ['V1'] }
        ] }
    ]
});
const config = (enabledSwitches = ['S0','S1','S2']) => ({
    enabledSwitches,
    connections: [
        { port: 'LB0.out0', segment: 'H0' },
        { port: 'LB0.in0', segment: 'V0' },
        { port: 'LB1.out0', segment: 'H1' },
        { port: 'LB1.in0', segment: 'H1' },
        { port: 'LB1.in1', segment: 'V1' }
    ]
});
const network = (switches) => new GlobalInterconnect(device(), config(switches));

test('enabled horizontal and vertical channels propagate across multiple segments and fan out', () => {
    const net = network();
    for (const value of [LOW, HIGH, X, Z]) {
        const r = net.resolve({ 'LB0.out0': value });
        assert.deepEqual(r.segments, { H0:value,H1:value,V0:value,V1:value });
        assert.deepEqual(r.inputs, { 'LB0.in0':value,'LB1.in0':value,'LB1.in1':value });
        assert.equal(r.nets.length,1);
    }
});

test('programmable switch connectivity is bidirectional', () => {
    const net = network();
    assert.equal(net.resolve({ 'LB1.out0': HIGH }).inputs['LB0.in0'], HIGH);
    assert.equal(net.resolve({ 'LB0.out0': LOW }).inputs['LB1.in0'], LOW);
});

test('disabled switches preserve isolated electrical nets', () => {
    const r = network([]).resolve({ 'LB0.out0': HIGH, 'LB1.out0': LOW });
    assert.deepEqual(r.segments,{ H0:HIGH,H1:LOW,V0:Z,V1:Z });
    assert.deepEqual(r.inputs,{ 'LB0.in0':Z,'LB1.in0':LOW,'LB1.in1':Z });
    assert.equal(r.nets.length,4);
});

test('partial configurations connect only the selected segments', () => {
    const r = network(['S0']).resolve({ 'LB0.out0': LOW, 'LB1.out0': HIGH });
    assert.deepEqual(r.segments,{ H0:LOW,H1:HIGH,V0:LOW,V1:Z });
    assert.equal(r.nets.length,3);
});

test('all pairs of four-state drivers resolve according to M01 table', () => {
    const expected = ['0220','2121','2222','0123'];
    const net = network();
    for (const a of [LOW,HIGH,X,Z]) {
        for (const b of [LOW,HIGH,X,Z]) {
            const result = net.resolve({ 'LB0.out0': a, 'LB1.out0': b });
            assert.equal(result.nets[0].value,Number(expected[a][b]));
            assert.equal(result.inputs['LB1.in0'],Number(expected[a][b]));
        }
    }
});

test('disconnected and missing output drivers do not drive nets', () => {
    const c = config();
    c.connections = c.connections.filter(connection =>
        !['LB0.out0','LB1.in1'].includes(connection.port));
    const net = new GlobalInterconnect(device(),c);
    const r = net.resolve({ 'LB0.out0': HIGH });
    assert.equal(r.inputs['LB0.in0'],Z);
    assert.equal(r.inputs['LB1.in1'],Z);
    assert.equal(r.nets[0].value,Z);
    assert.deepEqual(r.nets[0].drivers,[{port:'LB1.out0',value:Z}]);
});

test('connection boxes permit selection among candidate segments', () => {
    const c = config([]);
    c.connections[0].segment = 'V0';
    c.connections[3].segment = 'V1';
    const r = new GlobalInterconnect(device(),c).resolve({ 'LB0.out0': HIGH,'LB1.out0':LOW });
    assert.equal(r.inputs['LB0.in0'],HIGH);
    assert.equal(r.inputs['LB1.in0'],Z);
    assert.equal(r.segments.H0,Z);
});

test('closed routing cycles resolve as one electrical net without repeated propagation', () => {
    const net = network(['S0','S1','S2','S3']);
    const r = net.resolve({ 'LB0.out0': LOW,'LB1.out0': HIGH });
    assert.deepEqual(r.nets.map(n => n.segments), [['H0','H1','V0','V1']]);
    assert.equal(r.nets[0].value,X);
});

test('topology and results are identical across device and configuration orderings', () => {
    const a = network(['S0','S1','S2','S3']);
    const d = device();
    d.segments.reverse();
    d.switchBoxes.reverse();
    for (const box of d.switchBoxes) {
        box.switches.reverse();
        for (const sw of box.switches) [sw.a,sw.b] = [sw.b,sw.a];
    }
    d.connectionBoxes.reverse();
    for (const box of d.connectionBoxes) {
        box.ports.reverse();
        for (const port of box.ports) port.segments.reverse();
    }
    const c = config(['S3','S2','S1','S0']);
    c.connections.reverse();
    const b = new GlobalInterconnect(d,c);
    assert.deepEqual(a.getTopology(), b.getTopology());
    assert.deepEqual(a.resolve({'LB0.out0':HIGH,'LB1.out0':LOW}),
        b.resolve({'LB1.out0':LOW,'LB0.out0':HIGH}));
    assert.equal(a.getTopology().nets[0].id,'H0');
});

test('configuration and returned snapshots cannot alter a constructed network', () => {
    const d = device();
    const c = config();
    const net = new GlobalInterconnect(d,c);
    assert.ok(Object.isFrozen(net.getTopology().device.connectionBoxes[0].ports[0].segments));
    assert.ok(Object.isFrozen(net.getTopology().config.connections[0]));
    d.segments[0].id = 'broken';
    c.enabledSwitches.length = 0;
    const topology = net.getTopology();
    topology.nets[0].segments.length = 0;
    const r = net.resolve({'LB0.out0':HIGH});
    r.nets[0].drivers[0].value = LOW;
    r.inputs['LB0.in0'] = LOW;
    assert.equal(net.resolve({'LB0.out0':HIGH}).inputs['LB0.in0'],HIGH);
    assert.equal(net.resolve().inputs['LB0.in0'],Z);
});

test('invalid device records and resource references are rejected', () => {
    for (const bad of [null,[],{}, { ...device(), segments: [] },
        { ...device(), segments: Array(1) },
        { ...device(), segments: [{id:'',orientation:'horizontal'}] },
        { ...device(), segments: [{id:'bad path',orientation:'horizontal'}] },
        { ...device(), segments: [{id:'H0',orientation:'diagonal'}] }]) {
        assert.throws(() => validateRoutingDevice(bad), TypeError);
    }
    for (const alter of [
        d => d.segments.push({...d.segments[0]}),
        d => d.switchBoxes[0].id = 'H0',
        d => d.switchBoxes[0].switches[0].a = 'unknown',
        d => d.switchBoxes[0].switches[0].a = 'V0',
        d => d.connectionBoxes[0].ports[0].direction = 'bidirectional',
        d => d.connectionBoxes[0].ports[0].segments = ['unknown'],
        d => d.connectionBoxes[0].ports[0].segments = ['H0','H0'],
        d => d.connectionBoxes[0].ports[0].segments = [],
        d => d.connectionBoxes[0].ports[0].id = 'S0'
    ]) {
        const d = device();
        alter(d);
        assert.throws(() => validateRoutingDevice(d), TypeError);
    }
});

test('invalid switch selections and port connections are rejected', () => {
    for (const bad of [null,{},{enabledSwitches:[],connections:null},
        {enabledSwitches:['S0','S0'],connections:[]},
        {enabledSwitches:['unknown'],connections:[]},
        {enabledSwitches:Array(1),connections:[]},
        {enabledSwitches:[],connections:Array(1)},
        {enabledSwitches:[],connections:[{port:'unknown',segment:'H0'}]},
        {enabledSwitches:[],connections:[{port:'LB0.out0',segment:'H1'}]},
        {enabledSwitches:[],connections:[
            {port:'LB0.out0',segment:'H0'},{port:'LB0.out0',segment:'V0'}]}]) {
        assert.throws(() => validateRoutingConfig(device(),bad),TypeError);
        assert.throws(() => new GlobalInterconnect(device(),bad),TypeError);
    }
});

test('invalid runtime driver values and port names are rejected', () => {
    const net = network();
    for (const bad of [null,[],new Date(),{'LB0.in0':HIGH},{unknown:HIGH},
        {'LB0.out0':4},{'LB0.out0':-1},{'LB0.out0':'1'},{'LB0.out0':undefined}]) {
        assert.throws(() => net.resolve(bad),TypeError);
    }
});

test('unused resource-only topology supports fully undriven nets', () => {
    const d = {segments:[{id:'H0',orientation:'horizontal'}],switchBoxes:[],connectionBoxes:[]};
    const net = new GlobalInterconnect(d,{enabledSwitches:[],connections:[]});
    assert.deepEqual(net.resolve(),{
        segments:{H0:Z},inputs:{},nets:[{id:'H0',segments:['H0'],drivers:[],inputs:[],value:Z}]
    });
});

test('resource IDs with object prototype names are treated as ordinary IDs', () => {
    const net = new GlobalInterconnect({
        segments:[{id:'__proto__',orientation:'vertical'}],switchBoxes:[],
        connectionBoxes:[{id:'CB',ports:[
            {id:'constructor',direction:'input',segments:['__proto__']},
            {id:'toString',direction:'output',segments:['__proto__']}
        ]}]
    },{enabledSwitches:[],connections:[{port:'constructor',segment:'__proto__'},
        {port:'toString',segment:'__proto__'}]});
    const r = net.resolve({toString:HIGH});
    assert.equal(r.segments['__proto__'],HIGH);
    assert.equal(r.inputs.constructor,HIGH);
    assert.equal(Object.getPrototypeOf(r.segments),Object.prototype);
});

test('large channel chain resolves without recursion or delta-cycle iteration', () => {
    const count = 2048;
    const segments = Array.from({length:count},(_,i) => ({id:'H'+i,orientation:'horizontal'}));
    const switches = Array.from({length:count-1},(_,i) => ({id:'S'+i,a:'H'+i,b:'H'+(i+1)}));
    const net = new GlobalInterconnect({segments,switchBoxes:[{id:'SB',switches}],
        connectionBoxes:[{id:'CB',ports:[
            {id:'source',direction:'output',segments:['H0']},
            {id:'sink',direction:'input',segments:['H'+(count-1)]}
        ]}]},{enabledSwitches:switches.map(sw=>sw.id),connections:[
            {port:'source',segment:'H0'},{port:'sink',segment:'H'+(count-1)}
        ]});
    assert.equal(net.resolve({source:HIGH}).inputs.sink,HIGH);
    assert.equal(net.getTopology().nets.length,1);
});

test('manual routing connects actual M03 logic block outputs to block inputs', () => {
    const source = new LogicBlock({inputCount:1,elements:[{
        logic:{lut:0xaaaa,outputMode:'registered',clockEdge:'rising',resetValue:LOW},
        inputs:['input:0','0','0','0'],reset:'0'
    }]});
    const sink = new LogicBlock({inputCount:1,elements:[{
        logic:{lut:0x5555,outputMode:'combinational',clockEdge:'rising',resetValue:LOW},
        inputs:['input:0','0','0','0'],reset:'0'
    }]});
    const net = network();
    for (const value of [HIGH,LOW,X,Z,HIGH]) {
        source.step([value],LOW);
        source.step([value],HIGH);
        const routed = net.resolve({'LB0.out0':source.getOutputs()[0]});
        const expected = value === HIGH ? LOW : value === LOW ? HIGH : X;
        assert.deepEqual(sink.evaluate([routed.inputs['LB1.in0']]),[expected]);
    }
});
