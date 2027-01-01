export const Signal = Object.freeze({ LOW: 0, HIGH: 1, X: 2, Z: 3 });
export const isValid = v => Number.isInteger(v) && v >= 0 && v <= 3;
function check(v) { if (!isValid(v)) throw new TypeError(`Invalid signal: ${String(v)}`); return v; }
const norm = v => Math.min(check(v), 2);
export function fromString(v) { if (typeof v !== 'string' || !['0','1','X','Z'].includes(v)) throw new TypeError('Invalid signal string'); return ['0','1','X','Z'].indexOf(v); }
export const toString = v => ['0','1','X','Z'][check(v)];
export function resolve(drivers) { let r = 3; for (const d of drivers) { check(d); if (d !== 3) r = r === 3 || r === d ? d : 2; } return r; }
export function not(a) { a = norm(a); return a === 2 ? 2 : 1-a; }
export function and(a,b) { a=norm(a); b=norm(b); return a===0 || b===0 ? 0 : a===2 || b===2 ? 2 : 1; }
export function or(a,b) { a=norm(a); b=norm(b); return a===1 || b===1 ? 1 : a===2 || b===2 ? 2 : 0; }
export function xor(a,b) { a=norm(a); b=norm(b); return a===2 || b===2 ? 2 : a^b; }
export const nand = (a,b) => not(and(a,b));
export const nor = (a,b) => not(or(a,b));
export const xnor = (a,b) => not(xor(a,b));
export function mux(s,a,b) { s=norm(s); a=norm(a); b=norm(b); return s===0 ? a : s===1 ? b : a===b ? a : 2; }
export function triState(data,enable) { check(data); enable=norm(enable); return enable===0 ? 3 : enable===1 ? data : data===3 ? 3 : 2; }
export function risingEdge(a,b) { check(a); check(b); return a===0 && b===1; }
export function fallingEdge(a,b) { check(a); check(b); return a===1 && b===0; }
