import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Signal } from '../../src/core/signal.js';
import { IOBlock, validateIOConfig } from '../../src/core/io-block.js';
import { GlobalInterconnect } from '../../src/core/global-interconnect.js';
import { LogicBlock } from '../../src/core/logic-block.js';

const { LOW, HIGH, X, Z } = Signal;
const values = [LOW,HIGH,X,Z];
const modes = ['input','output','bidirectional'];
const enables = ['always','disabled','signal'];
const iob = (mode, enableMode = 'signal') => new IOBlock({mode,enableMode});
const triTable = ['3022','3122','3222','3333'];
const resolveTable = ['0220','2121','2222','0123'];

test('all modes, enable modes, fabric data, enable and single external driver states', () => {
    for (const mode of modes) {
        for (const enableMode of enables) {
            const block = iob(mode,enableMode);
            for (const fabricData of values) {
                for (const outputEnable of values) {
                    for (const external of values) {
                        const effectiveEnable = mode === 'input' || enableMode === 'disabled'
                            ? LOW : enableMode === 'always' ? HIGH : outputEnable;
                        const internalDrive = Number(triTable[fabricData][effectiveEnable]);
                        const pin = Number(resolveTable[external][internalDrive]);
                        const result = block.evaluate({fabricData,outputEnable,externalDrivers:[external]});
                        assert.equal(result.effectiveEnable,effectiveEnable);
                        assert.equal(result.internalDrive,internalDrive);
                        assert.equal(result.externalDrive,external);
                        assert.equal(result.pin,pin);
                        assert.equal(result.fabricInput,mode === 'output' ? Z : pin);
                        assert.equal(result.contention,
                            (internalDrive === LOW && external === HIGH) ||
                            (internalDrive === HIGH && external === LOW));
                    }
                }
            }
        }
    }
});

test('input mode never drives the pad even with always-enabled configuration', () => {
    const block = iob('input','always');
    assert.deepEqual(block.evaluate({fabricData:HIGH,outputEnable:HIGH,externalDrivers:[LOW]}),{
        fabricData:HIGH,outputEnable:HIGH,effectiveEnable:LOW,externalDrivers:[LOW],
        externalDrive:LOW,internalDrive:Z,pin:LOW,fabricInput:LOW,contention:false
    });
});

test('output mode drives pin but physically disables the input receiver', () => {
    const block = iob('output','always');
    const result = block.evaluate({fabricData:HIGH});
    assert.equal(result.internalDrive,HIGH);
    assert.equal(result.pin,HIGH);
    assert.equal(result.fabricInput,Z);
});

test('bidirectional mode reads its own transmission and external stimulus', () => {
    const block = iob('bidirectional');
    assert.equal(block.evaluate({fabricData:HIGH,outputEnable:HIGH}).fabricInput,HIGH);
    assert.equal(block.evaluate({fabricData:HIGH,outputEnable:LOW,externalDrivers:[LOW]}).fabricInput,LOW);
    assert.equal(block.evaluate({fabricData:HIGH,outputEnable:HIGH,externalDrivers:[HIGH]}).fabricInput,HIGH);
});

test('unconnected and disabled outputs remain high impedance', () => {
    for (const mode of modes) {
        const result = iob(mode,'disabled').evaluate({fabricData:HIGH,outputEnable:HIGH});
        assert.equal(result.internalDrive,Z);
        assert.equal(result.externalDrive,Z);
        assert.equal(result.pin,Z);
        assert.equal(result.fabricInput,Z);
    }
});

test('unknown enables use M01 tri-state semantics including Z data', () => {
    const block = iob('bidirectional');
    for (const outputEnable of [X,Z]) {
        assert.equal(block.evaluate({fabricData:LOW,outputEnable}).internalDrive,X);
        assert.equal(block.evaluate({fabricData:HIGH,outputEnable}).internalDrive,X);
        assert.equal(block.evaluate({fabricData:Z,outputEnable}).internalDrive,Z);
        assert.equal(block.evaluate({fabricData:X,outputEnable}).internalDrive,X);
    }
});

test('all triples of external drivers resolve by M01 regardless of ordering', () => {
    const block = iob('input');
    for (const a of values) for (const b of values) for (const c of values) {
        const expected = Number(resolveTable[Number(resolveTable[a][b])][c]);
        for (const externalDrivers of [[a,b,c],[a,c,b],[b,a,c],[b,c,a],[c,a,b],[c,b,a]]) {
            const result = block.evaluate({externalDrivers});
            assert.equal(result.externalDrive,expected);
            assert.equal(result.pin,expected);
            assert.equal(result.fabricInput,expected);
            assert.equal(result.contention,externalDrivers.includes(LOW) && externalDrivers.includes(HIGH));
        }
    }
});

test('external contention is detected even if combined external value is already X', () => {
    const result = iob('input').evaluate({externalDrivers:[X,LOW,HIGH,Z]});
    assert.equal(result.externalDrive,X);
    assert.equal(result.pin,X);
    assert.equal(result.contention,true);
});

test('opposing internal and external drives produce X and definite contention', () => {
    for (const data of [LOW,HIGH]) {
        const result = iob('bidirectional','always').evaluate({
            fabricData:data,externalDrivers:[1-data,Z]
        });
        assert.equal(result.pin,X);
        assert.equal(result.fabricInput,X);
        assert.equal(result.contention,true);
    }
    const unknown = iob('output','always').evaluate({fabricData:X,externalDrivers:[LOW]});
    assert.equal(unknown.pin,X);
    assert.equal(unknown.contention,false);
    const possible = iob('bidirectional','signal').evaluate({
        fabricData:HIGH,outputEnable:X,externalDrivers:[LOW]
    });
    assert.equal(possible.pin,X);
    assert.equal(possible.contention,false);
});

test('defaults are undriven data and external drivers, unknown signal enable', () => {
    const result = iob('bidirectional').evaluate();
    assert.equal(result.fabricData,Z);
    assert.equal(result.outputEnable,X);
    assert.equal(result.effectiveEnable,X);
    assert.deepEqual(result.externalDrivers,[]);
    assert.equal(result.internalDrive,Z);
    assert.equal(result.pin,Z);
});

test('configuration validated, frozen and detached from caller', () => {
    const config = {mode:'input',enableMode:'always'};
    const block = new IOBlock(config);
    config.mode = 'output';
    assert.deepEqual(block.getConfig(),{mode:'input',enableMode:'always'});
    assert.ok(Object.isFrozen(block.getConfig()));
    assert.ok(Object.isFrozen(validateIOConfig(config)));
    for (const bad of [null,[],{},new Date(),{mode:'bad',enableMode:'always'},
        {mode:'input'},{mode:'output',enableMode:'never'},{enableMode:'signal'}]) {
        assert.throws(() => new IOBlock(bad),TypeError);
    }
});

test('invalid stimulus values rejected even for disabled paths', () => {
    const block = iob('input','disabled');
    for (const invalid of [null,[],new Date(),{fabricData:4},{fabricData:'1'},
        {outputEnable:-1},{outputEnable:null},{externalDrivers:null},
        {externalDrivers:LOW},{externalDrivers:[NaN]},{externalDrivers:Array(1)}]) {
        assert.throws(() => block.evaluate(invalid),TypeError);
    }
});

test('evaluation is stateless and external driver snapshots are independent', () => {
    const block = iob('bidirectional','always');
    const external = [LOW];
    const first = block.evaluate({fabricData:HIGH,externalDrivers:external});
    assert.equal(first.pin,X);
    external[0] = HIGH;
    assert.deepEqual(first.externalDrivers,[LOW]);
    first.externalDrivers[0] = Z;
    assert.deepEqual(external,[HIGH]);
    assert.equal(block.evaluate({fabricData:HIGH,externalDrivers:external}).pin,HIGH);
    assert.equal(block.evaluate().pin,Z);
});

test('manual IOB to global routing to logic block to output IOB', () => {
    const fabric = new GlobalInterconnect({
        segments:[
            {id:'H0',orientation:'horizontal'},
            {id:'H1',orientation:'horizontal'},
            {id:'V0',orientation:'vertical'}
        ],
        switchBoxes:[{id:'SB',switches:[{id:'S',a:'H1',b:'V0'}]}],
        connectionBoxes:[{id:'CB',ports:[
            {id:'pinIn.read',direction:'output',segments:['H0']},
            {id:'LB.in',direction:'input',segments:['H0']},
            {id:'LB.out',direction:'output',segments:['H1']},
            {id:'pinOut.data',direction:'input',segments:['V0']}
        ]}]
    },{
        enabledSwitches:['S'],
        connections:[
            {port:'pinIn.read',segment:'H0'},{port:'LB.in',segment:'H0'},
            {port:'LB.out',segment:'H1'},{port:'pinOut.data',segment:'V0'}
        ]
    });
    const input = iob('input','disabled');
    const output = iob('output','always');
    const lb = new LogicBlock({inputCount:1,elements:[{
        logic:{lut:0x5555,outputMode:'combinational',clockEdge:'rising',resetValue:LOW},
        inputs:['input:0','0','0','0'],reset:'0'
    }]});
    for (const value of values) {
        const inbound = input.evaluate({externalDrivers:[value]});
        const first = fabric.resolve({'pinIn.read':inbound.fabricInput});
        const [data] = lb.evaluate([first.inputs['LB.in']]);
        const routed = fabric.resolve({'pinIn.read':inbound.fabricInput,'LB.out':data});
        const result = output.evaluate({fabricData:routed.inputs['pinOut.data']});
        assert.equal(result.pin,value === LOW ? HIGH : value === HIGH ? LOW : X);
    }
});
