import assert from 'node:assert/strict';
import { edgeSpeech } from '../src/lib/edge-speech.mjs';

const mp3 = Buffer.alloc(144 * 2);
for (let i = 0; i < mp3.length; i += 144) mp3.writeUInt32BE(0xfff348c0, i);
const response = (status, bytes = mp3) => new Response(bytes, { status, headers: { 'content-type': 'audio/mpeg' } });
let calls = [];
let out = await edgeSpeech({ text: 'short', voice: 'Sara', call: async (text, voice) => { calls.push([text, voice]); return response(200); } });
assert.equal(calls.length, 1); assert.equal(calls[0][0], 'short'); assert.equal(out.status, 200);
const text = 'First phrase, second phrase, third phrase.'; calls = [];
out = await edgeSpeech({ text, voice: 'Sara', maxChunkChars: 30, maxChunks: 8, call: async (input, voice) => { calls.push([input, voice]); return calls.length === 1 ? response(413) : response(200); } });
assert.equal(calls[0][0], text); assert.ok(calls.slice(1).every(c => c[1] === 'Sara'));
assert.equal(calls.slice(1).map(c => c[0]).join(''), text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'));
assert.equal((await out.arrayBuffer()).byteLength, mp3.length * (calls.length - 1));
for (const bad of [Buffer.alloc(145), Buffer.alloc(144)]) {
  let n = 0;
  await assert.rejects(() => edgeSpeech({ text, voice: 'Sara', maxChunkChars: 30, maxChunks: 8, call: async () => ++n === 1 ? response(413) : response(200, bad) }));
}
await assert.rejects(() => edgeSpeech({ text: 'Unsplittable longword.', voice: 'Sara', maxChunkChars: 8, call: async () => response(413) }));
calls = [];
out = await edgeSpeech({ text: 'text', voice: 'Sara', call: async () => { calls.push(1); return response(502); } });
assert.equal(out.status, 502); assert.equal(calls.length, 1);
const incident = 'People become vegetarians for many reasons, including health, religious convictions, concerns about animal welfare or the use of antibiotics and hormones in livestock, or a desire to eat in a way that avoids excessive use of environmental resources.';
calls = [];
const wrapped = msg => Response.json({error:{message:msg}}, {status:502});
out = await edgeSpeech({text:incident, voice:'Sara', call:async (input,voice,signal) => {
  calls.push([input,voice,signal]);
  return calls.length === 1 ? wrapped('Bing TTS failed: 413') : response(200);
}});
assert.equal(out.status,200);
assert.equal(calls.length,4);
assert.equal(calls.slice(1).map(([input])=>input).join(''),incident);
assert.ok(calls.every(([,voice,signal]) => voice==='Sara' && signal===calls[0][2]));
let n=0;
assert.equal((await edgeSpeech({text:incident,voice:'Sara',call:async()=>{n++;return wrapped('Bing TTS failed: 500')}})).status,502);
assert.equal(n,1);
console.log('PASS Edge TTS short path, 413 split, profile validation, fail-closed and unchanged errors');
