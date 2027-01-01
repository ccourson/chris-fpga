import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Signal } from '../../src/core/signal.js';
import { LogicElement, evaluateLUT, validateConfig } from '../../src/core/logic-element.js';

const { LOW, HIGH, X, Z } = Signal;
const config = (overrides = {}) => ({
    lut: '0xAAAA', outputMode: 'registered', clockEdge: 'rising',
    resetValue: LOW, ...overrides
});
const inputs = (a) => [a, LOW, LOW, LOW];
const cycle = (le, a, clock, reset = LOW) => {
    le.sample(inputs(a), clock, reset);
    le.commit();
    return le.getOutput();
};

test('all 65536 LUT truth tables at all 16 binary addresses', () => {
    const patterns = Array.from({ length: 16 }, (_, i) =>
        [i & 1, (i >> 1) & 1, (i >> 2) & 1, (i >> 3) & 1]);
    for (let lut = 0; lut <= 0xffff; lut++) {
        for (let addr = 0; addr < 16; addr++) {
            assert.equal(evaluateLUT(lut, patterns[addr]), (lut >>> addr) & 1);
        }
    }
});

test('four-state LUT outputs agree with independent address enumeration', () => {
    for (const lut of [0, 0xffff, 0xaaaa, 0x5555, 0x8888, 0xeeee, 0x6666,
        0x8000, 0xff00, 0x6996, 0x1234, 0x5ac3]) {
        for (let pattern = 0; pattern < 256; pattern++) {
            const signals = Array.from({ length: 4 }, (_, i) => (pattern >> (2*i)) & 3);
            const possible = new Set();
            for (let addr = 0; addr < 16; addr++) {
                if (signals.every((s, i) => s >= X || s === ((addr >> i) & 1))) {
                    possible.add((lut >>> addr) & 1);
                }
            }
            const expected = possible.size === 1 ? [...possible][0] : X;
            assert.equal(evaluateLUT(lut, signals), expected);
        }
    }
});

test('configuration normalized, frozen, detached from caller', () => {
    const original = config();
    const normalized = validateConfig(original);
    assert.equal(normalized.lut, 0xaaaa);
    assert.ok(Object.isFrozen(normalized));
    const le = new LogicElement(original);
    original.lut = 0;
    cycle(le, HIGH, LOW);
    assert.equal(cycle(le, HIGH, HIGH), HIGH);
});

test('configuration validation rejects invalid required fields', () => {
    for (const invalid of [null, [], 42, {}, undefined,
        config({ lut: -1 }), config({ lut: 65536 }), config({ lut: 1.5 }),
        config({ lut: '65535' }), config({ lut: '0x10000' }),
        config({ lut: '0xGGGG' }), config({ outputMode: 'bad' }),
        config({ clockEdge: 'bad' }), config({ resetValue: X }),
        config({ resetValue: Z }), config({ resetValue: '0' })]) {
        assert.throws(() => new LogicElement(invalid), TypeError);
    }
    for (const key of Object.keys(config())) {
        const incomplete = config();
        delete incomplete[key];
        assert.throws(() => validateConfig(incomplete), TypeError);
    }
});

test('LUT input validation checks all four positions including sparse arrays', () => {
    for (const invalid of [null, undefined, [], [0,0,0], [0,0,0,0,0],
        Array(4), [0,0,0,4], ['0',0,0,0], [0,0,NaN,0]]) {
        assert.throws(() => evaluateLUT(0, invalid), TypeError);
    }
    assert.throws(() => evaluateLUT(-1, inputs(LOW)), TypeError);
});

test('registered output starts unknown and changes only on commit', () => {
    const le = new LogicElement(config());
    assert.equal(le.getOutput(), X);
    assert.equal(le.getState().clock, X);
    assert.equal(cycle(le, HIGH, LOW), X);
    le.sample(inputs(HIGH), HIGH, LOW);
    assert.equal(le.getOutput(), X);
    assert.equal(le.getState().clock, LOW);
    assert.equal(le.getState().pending, true);
    le.commit();
    assert.equal(le.getOutput(), HIGH);
    assert.equal(le.getState().clock, HIGH);
    assert.equal(le.getState().pending, false);
    assert.equal(cycle(le, LOW, HIGH), HIGH);
    assert.equal(cycle(le, LOW, LOW), HIGH);
    assert.equal(cycle(le, LOW, HIGH), LOW);
});

test('all clock transitions obey strict M01 rising and falling edge semantics', () => {
    for (const clockEdge of ['rising', 'falling']) {
        for (const previous of [LOW, HIGH, X, Z]) {
            for (const current of [LOW, HIGH, X, Z]) {
                const le = new LogicElement(config({ clockEdge }));
                cycle(le, LOW, previous);
                const active = clockEdge === 'rising'
                    ? previous === LOW && current === HIGH
                    : previous === HIGH && current === LOW;
                assert.equal(cycle(le, HIGH, current), active ? HIGH : X);
            }
        }
    }
});

test('synchronous reset wins on an active edge, including reset value 1', () => {
    for (const resetValue of [LOW, HIGH]) {
        const le = new LogicElement(config({ resetValue }));
        cycle(le, 1 - resetValue, LOW);
        assert.equal(cycle(le, 1 - resetValue, HIGH), 1 - resetValue);
        assert.equal(cycle(le, resetValue, HIGH, HIGH), 1 - resetValue);
        assert.equal(cycle(le, resetValue, LOW, HIGH), 1 - resetValue);
        assert.equal(cycle(le, 1 - resetValue, HIGH, HIGH), resetValue);
    }
});

test('unknown reset returns common possible value or X, never Z', () => {
    for (const resetValue of [LOW, HIGH]) {
        for (const reset of [X, Z]) {
            for (const data of [LOW, HIGH, X, Z]) {
                const le = new LogicElement(config({ resetValue }));
                cycle(le, data, LOW);
                assert.equal(cycle(le, data, HIGH, reset), data === resetValue ? data : X);
            }
        }
    }
});

test('combinational mode still clocks internal register', () => {
    const le = new LogicElement(config({ outputMode: 'combinational' }));
    assert.equal(le.evaluate(inputs(HIGH)), HIGH);
    assert.equal(le.getState().register, X);
    cycle(le, HIGH, LOW);
    cycle(le, HIGH, HIGH);
    assert.equal(le.evaluate(inputs(LOW)), LOW);
    assert.equal(le.getOutput(), LOW);
    assert.equal(le.getState().register, HIGH);
});

test('two coupled registers swap values using sample-all then commit-all', () => {
    const a = new LogicElement(config({ resetValue: LOW }));
    const b = new LogicElement(config({ resetValue: HIGH }));
    cycle(a, LOW, LOW); cycle(b, LOW, LOW);
    cycle(a, LOW, HIGH, HIGH); cycle(b, LOW, HIGH, HIGH);
    cycle(a, LOW, LOW); cycle(b, LOW, LOW);
    a.sample(inputs(b.getOutput()), HIGH, LOW);
    b.sample(inputs(a.getOutput()), HIGH, LOW);
    assert.deepEqual([a.getOutput(), b.getOutput()], [LOW, HIGH]);
    a.commit(); b.commit();
    assert.deepEqual([a.getOutput(), b.getOutput()], [HIGH, LOW]);
});

test('sample captures data before later combinational evaluation', () => {
    const le = new LogicElement(config());
    cycle(le, LOW, LOW);
    le.sample(inputs(HIGH), HIGH, LOW);
    le.evaluate(inputs(LOW));
    assert.throws(() => le.sample(inputs(LOW), LOW, LOW), /pending sample/);
    le.commit();
    assert.equal(le.getState().lutOutput, LOW);
    assert.equal(le.getOutput(), HIGH);
    le.commit();
    assert.equal(le.getOutput(), HIGH);
});

test('invalid sampling leaves state intact; state snapshots are independent', () => {
    const le = new LogicElement(config());
    const before = le.getState();
    assert.throws(() => le.sample(inputs(LOW), 4, LOW), TypeError);
    assert.throws(() => le.sample(inputs(LOW), LOW, -1), TypeError);
    assert.throws(() => le.sample([], LOW, LOW), TypeError);
    assert.deepEqual(le.getState(), before);
    before.register = HIGH;
    assert.equal(le.getState().register, X);
});

test('simulator reset discards pending state and initializes constant LUTs', () => {
    const le = new LogicElement(config({ lut: '0xFFFF', outputMode: 'combinational' }));
    assert.equal(le.getOutput(), HIGH);
    cycle(le, LOW, LOW);
    le.sample(inputs(LOW), HIGH, LOW);
    le.reset();
    le.commit();
    assert.deepEqual(le.getState(), {
        lutOutput: HIGH, register: X, clock: X, output: HIGH, pending: false
    });
});
