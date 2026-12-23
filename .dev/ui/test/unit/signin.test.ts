// The sign-ins to Tailscale that end soon, as `cortex direct` sends them with the hub's health, and how they are said.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Api } from '../../src/api.ts';
import { readSignIn, signInWords } from '../../src/signin.ts';

const said = (header: string | null) => { const s = readSignIn(header); return s && signInWords(s); };

test('nothing is said without the header, or of one that does not read', () => {
  for (const h of [null, '', 'computer=', 'computer=soon', 'phone=2027-06-20T12:00:00Z']) assert.equal(readSignIn(h), null, String(h));
});

test('it says whose sign-in ends, on which day and where to sign in again', () => {
  assert.equal(said('computer=2027-06-20T12:00:00Z'), "Your computer's sign-in to Tailscale ends on 20 June 2027. Sign in again on the computer before then, or this page no longer opens here.");
  assert.equal(said('device=2027-06-21T12:00:00Z'), "This device's sign-in to Tailscale ends on 21 June 2027. Sign in again in its Tailscale app before then, or this page no longer opens here.");
  assert.match(said('computer=2027-06-20T12:00:00Z device=2027-06-20T12:30:00Z')!, /^Tailscale's sign-ins of your computer and of this device end on 20 June 2027\. Sign in again on both /);
  assert.match(said('computer=2027-06-20T12:00:00Z device=2027-06-21T12:00:00Z')!, /end soon: your computer's on 20 June 2027, this device's on 21 June 2027\. /);
});

test('the hub\'s health carries it only where the header came', async () => {
  let head: Record<string, string> = {};
  globalThis.fetch = (async () => new Response('{"ok":true,"version":"1"}', { headers: head })) as typeof fetch;
  const api = new Api('http://hub.test/');
  assert.deepEqual(await api.health(), { ok: true, version: '1' });
  head = { 'X-Cortex-Sign-In': 'device=2027-06-21T12:00:00Z' };
  assert.deepEqual(await api.health(), { ok: true, version: '1', signIn: { device: new Date('2027-06-21T12:00:00Z') } });
});
