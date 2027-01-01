import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Signal } from '../../src/core/signal.js';
import { LogicBlock, NonConvergenceError, validateBlockConfig } from '../../src/core/logic-block.js';

const { LOW, HIGH, X, Z } = Signal;
const le = (lut, inputRoutes, options = {}) => ({
    logic: { lut, outputMode: 'combinational', clockEdge: 'rising', resetValue: LOW, ...options.logic },
    inputs: [...inputRoutes, ...Array(4 - inputRoutes.length).fill('0')],
    reset: options.reset ?? '0'
});
const block = (elements, inputCount = 1, opts) => new LogicBlock({ elements, inputCount }, opts);
const reg = (lut, routes, reset = '0', extra = {}) =>
    le(lut, routes, { reset, logic: { outputMode: 'registered', ...extra } });

test('initial CFA-Micro configuration has eight inputs and four outputs', () => {
    const b = new LogicBlock({ elements: [
        le(0xaaaa, ['input:0']), le(0xaaaa, ['input:7']),
        le(0xaaaa, ['le:0']), le(0xaaaa, ['le:1'])
    ] });
    assert.deepEqual(b.evaluate([1,0,0,0,0,0,0,1]), [1,1,1,1]);
    assert.deepEqual(b.evaluate([0,0,0,0,0,0,0,0]), [0,0,0,0]);
});

test('routes block inputs, outputs, constants and unconnected Z', () => {
    const b = block([
        le(0xaaaa, ['input:0']), le(0xaaaa, ['le:0']),
        le(0xaaaa, ['0']), le(0xaaaa, ['1']), le(0xaaaa, ['Z'])
    ]);
    for (const s of [LOW,HIGH,X,Z]) {
        const expected = s === Z ? X : s;
        assert.deepEqual(b.evaluate([s]), [expected, expected, LOW, HIGH, X]);
    }
});

test('forward and backward cascading converge to the same result', () => {
    const cells = [
        le(0xaaaa, ['le:1']), le(0x5555, ['le:2']), le(0xaaaa, ['input:0'])
    ];
    const a = block(cells);
    const b = block([
        le(0xaaaa, ['input:0']), le(0x5555, ['le:0']), le(0xaaaa, ['le:1'])
    ]);
    for (const s of [LOW, HIGH, X, Z, HIGH, LOW]) {
        assert.deepEqual(a.evaluate([s]), b.evaluate([s]).reverse());
        assert.equal(a.getState().settled, true);
    }
});

test('delta cycles use previous-output snapshots, not element order', () => {
    const b = block([
        le(0xaaaa, ['input:0']), le(0xaaaa, ['le:0']), le(0xaaaa, ['le:1'])
    ]);
    assert.deepEqual(b.evaluate([HIGH]), [HIGH,HIGH,HIGH]);
    assert.equal(b.getState().iterations, 4);
    assert.deepEqual(b.evaluate([HIGH]), [HIGH,HIGH,HIGH]);
    assert.equal(b.getState().iterations, 1);
});

test('register samples settled combinational result on active edge', () => {
    const b = block([reg(0xaaaa, ['le:1']), le(0x5555, ['input:0'])]);
    assert.deepEqual(b.step([LOW], LOW), [X,HIGH]);
    assert.deepEqual(b.step([HIGH], HIGH), [LOW,LOW]);
    assert.deepEqual(b.evaluate([LOW]), [LOW,HIGH]);
    assert.deepEqual(b.step([LOW], LOW), [LOW,HIGH]);
    assert.deepEqual(b.step([LOW], HIGH), [HIGH,HIGH]);
});

test('post-clock settling updates downstream combinational outputs', () => {
    const b = block([reg(0xaaaa, ['input:0']), le(0x5555, ['le:0'])]);
    b.step([HIGH], LOW);
    assert.deepEqual(b.step([HIGH], HIGH), [HIGH,LOW]);
    b.step([LOW], LOW);
    assert.deepEqual(b.step([LOW], HIGH), [LOW,HIGH]);
});

test('per-element reset routes and different clock edges', () => {
    const b = block([
        reg(0xffff, [], 'input:0'),
        reg(0, [], 'input:1', { resetValue: HIGH, clockEdge: 'falling' })
    ], 2);
    b.step([HIGH,HIGH], LOW);
    assert.deepEqual(b.step([HIGH,HIGH], HIGH), [LOW,X]);
    assert.deepEqual(b.step([HIGH,HIGH], LOW), [LOW,HIGH]);
    assert.deepEqual(b.step([LOW,LOW], HIGH), [HIGH,HIGH]);
    assert.deepEqual(b.step([LOW,LOW], LOW), [HIGH,LOW]);
});

test('four-bit synchronous counter counts through every state and wraps', () => {
    const routes = ['le:0','le:1','le:2','le:3'];
    const b = block(Array.from({ length: 4 }, (_, bit) => {
        let lut = 0;
        for (let addr = 0; addr < 16; addr++) lut |= (((addr + 1) >>> bit) & 1) << addr;
        return reg(lut, routes, 'input:0');
    }));
    const bits = n => Array.from({ length: 4 }, (_, bit) => (n >>> bit) & 1);
    assert.deepEqual(b.step([HIGH], LOW), [X,X,X,X]);
    assert.deepEqual(b.step([HIGH], HIGH), bits(0));
    for (let cycle = 1; cycle <= 32; cycle++) {
        assert.deepEqual(b.step([LOW], LOW), bits((cycle - 1) % 16));
        assert.deepEqual(b.step([LOW], HIGH), bits(cycle % 16));
        assert.deepEqual(b.step([LOW], HIGH), bits(cycle % 16));
    }
    b.step([LOW], LOW);
    assert.deepEqual(b.step([LOW], HIGH), bits(1));
    assert.deepEqual(b.step([HIGH], HIGH), bits(1));
    b.step([HIGH], LOW);
    assert.deepEqual(b.step([HIGH], HIGH), bits(0));
});

test('evaluated oscillation is bounded and recoverable', () => {
    // Output = enable AND NOT feedback; disabled establishes known zero.
    const b = block([le(0x4444, ['le:0','input:0'])], 1, { maxIterations: 8 });
    assert.deepEqual(b.evaluate([LOW]), [LOW]);
    assert.throws(() => b.evaluate([HIGH]), e =>
        e instanceof NonConvergenceError && e.code === 'NON_CONVERGENCE' &&
        e.phase === 'evaluate' && e.iterations === 8);
    assert.equal(b.getState().settled, false);
    assert.deepEqual(b.evaluate([LOW]), [LOW]);
});

test('pre-clock failure leaves committed clocks and registers unchanged', () => {
    const b = block([
        le(0x4444, ['le:0','input:0']), reg(0xffff, [])
    ], 1, { maxIterations: 8 });
    b.step([LOW], LOW);
    assert.throws(() => b.step([HIGH], HIGH), e => e.phase === 'pre-clock');
    assert.equal(b.getState().elements[1].clock, LOW);
    assert.equal(b.getState().elements[1].register, X);
    assert.deepEqual(b.step([LOW], HIGH), [LOW,HIGH]);
});

test('post-clock failure exposes committed register state and phase', () => {
    const b = block([
        reg(0xaaaa, ['input:0']), le(0x4444, ['le:1','le:0'])
    ], 1, { maxIterations: 8 });
    b.step([LOW], LOW);
    b.step([LOW], HIGH);
    b.step([HIGH], LOW);
    assert.throws(() => b.step([HIGH], HIGH), e => e.phase === 'post-clock');
    assert.equal(b.getState().elements[0].register, HIGH);
    assert.equal(b.getState().elements[0].clock, HIGH);
    assert.equal(b.getState().settled, false);
});

test('unknown feedback fixed point is settled, not mistaken for oscillation', () => {
    const b = block([le(0x5555, ['le:0'])]);
    assert.deepEqual(b.evaluate([LOW]), [X]);
    assert.equal(b.getState().settled, true);
});

test('configuration validation rejects missing and out-of-range routes', () => {
    const valid = { inputCount: 1, elements: [le(0xaaaa, ['input:0'])] };
    for (const route of ['input:1','le:1','input:-1','le:01','input:1.0','input:99999999999999999','X',0,null,undefined]) {
        const broken = { ...valid, elements: [{ ...valid.elements[0], inputs: [route,'0','0','0'] }] };
        assert.throws(() => validateBlockConfig(broken), TypeError);
        assert.throws(() => validateBlockConfig({ ...valid, elements: [{ ...valid.elements[0], reset: route }] }), TypeError);
    }
    for (const value of [null, [], {}, {inputCount:-1,elements:valid.elements},
        {inputCount:1.5,elements:valid.elements}, {elements:[]}, {elements:Array(1)},
        {elements:[{...valid.elements[0],inputs:Array(4)}]},
        {elements:[{...valid.elements[0],logic:{lut:0}}]}]) {
        assert.throws(() => validateBlockConfig(value), TypeError);
    }
    for (const maxIterations of [0,-1,1.5,Infinity]) {
        assert.throws(() => new LogicBlock(valid,{maxIterations}), TypeError);
    }
});

test('configuration and state snapshots are detached; invalid stimuli are atomic', () => {
    const c = { inputCount: 1, elements: [le(0xaaaa, ['input:0'])] };
    const normalized = validateBlockConfig(c);
    assert.ok(Object.isFrozen(normalized.elements[0].inputs));
    const b = new LogicBlock(c);
    c.elements[0].inputs[0] = '0';
    assert.deepEqual(b.evaluate([HIGH]), [HIGH]);
    const before = b.getState();
    for (const bad of [[], [4], ['0'], Array(1), null]) {
        assert.throws(() => b.evaluate(bad), TypeError);
        assert.throws(() => b.step(bad,LOW), TypeError);
        assert.deepEqual(b.getState(), before);
    }
    assert.throws(() => b.step([LOW],4), TypeError);
    assert.deepEqual(b.getState(),before);
    before.outputs[0] = LOW;
    before.elements[0].register = LOW;
    assert.deepEqual(b.getOutputs(), [HIGH]);
    assert.equal(b.getState().elements[0].register,X);
});

test('reset returns inputs and registers to initial state', () => {
    const b = block([reg(0xffff, [])]);
    b.step([LOW], LOW);
    b.step([LOW], HIGH);
    b.reset();
    const state = b.getState();
    assert.deepEqual(state.inputs,[X]);
    assert.deepEqual(state.outputs,[X]);
    assert.equal(state.elements[0].clock,X);
    assert.equal(state.settled,false);
    assert.equal(state.iterations,0);
});

test('constant-only block can have zero external data inputs', () => {
    const b = block([le(0xaaaa,['1'])],0);
    assert.deepEqual(b.evaluate([]),[HIGH]);
});

test('independent blocks can sample before either commits', () => {
    const a = block([reg(0xaaaa, ['input:0'], 'input:1')],2);
    const b = block([reg(0xaaaa, ['input:0'], 'input:1', { resetValue: HIGH })],2);
    for (const cell of [a,b]) {
        cell.step([LOW,HIGH],LOW);
        cell.step([LOW,HIGH],HIGH);
        cell.step([LOW,LOW],LOW);
    }
    a.sample([b.getOutputs()[0],LOW],HIGH);
    b.sample([a.getOutputs()[0],LOW],HIGH);
    assert.deepEqual([a.getOutputs()[0], b.getOutputs()[0]], [LOW,HIGH]);
    assert.equal(a.getState().pending,true);
    assert.throws(() => a.sample([LOW,LOW],HIGH), /pending/);
    assert.throws(() => a.evaluate([LOW,LOW]), /pending/);
    a.commit(); b.commit();
    assert.deepEqual([a.getOutputs()[0], b.getOutputs()[0]], [HIGH,LOW]);
    assert.equal(a.getState().pending,false);
    assert.equal(a.getState().settled,false);
    a.commit();
    assert.deepEqual(a.getOutputs(),[HIGH]);
    a.sample([LOW,LOW],LOW);
    a.reset();
    a.commit();
    assert.deepEqual(a.getOutputs(),[X]);
    assert.equal(a.getState().pending,false);
});
