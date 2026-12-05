import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as gasPost from './notify-gas-post';
import * as testAlert from './notify-test';

/**
 * The server sends a request to whatever address a phone saved, so only the push services browsers really use
 * are allowed. The same rule lives in both senders (api files cannot share code) and in the database.
 */
const REAL = [
  'https://fcm.googleapis.com/fcm/send/dQw4:APA91bHPn-_x',
  'https://android.googleapis.com/gcm/send/abc',
  'https://jmt17.google.com/fcm/send/abc:APA91b',
  'https://web.push.apple.com/QGg4aRkq0v_x-1',
  'https://api.push.apple.com/3/device/abc',
  'https://updates.push.services.mozilla.com/wpush/v2/gAAAAAB',
  'https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB%2f9%3d%3d',
];

const NOT_PUSH_SERVICES = [
  'https://attacker.example/collect',
  'https://fcm.googleapis.com.attacker.example/x',
  'https://attacker.example/https://fcm.googleapis.com/x',
  'https://fcm.googleapis.com@attacker.example/x',
  'https://attacker.example\\@fcm.googleapis.com/x',
  'https://fcm.googleapis.com\\@attacker.example/x',
  'https://attacker.example#@fcm.googleapis.com/x',
  'https://fcm.googleapis.com:8443/x',
  'https://fcm.googleapis.com',
  'https://google.com/x',
  'https://mail.google.com/x',
  'https://storage.googleapis.com/x',
  'https://web.push.apple.com.attacker.example/x',
  'https://notify.windows.com/x',
  'https://evilpush.apple.com.example/x',
  'https://localhost/x',
  'https://169.254.169.254/latest/meta-data',
  'http://fcm.googleapis.com/fcm/send/abc',
  'https://fcm.googleapis.com/fcm/send/abc\nhttps://attacker.example/x',
  'https://fcm.googleapis.com/fcm/send/a b',
  ' https://fcm.googleapis.com/fcm/send/abc',
  `https://fcm.googleapis.com/${'a'.repeat(2000)}`,
];

const SENDERS = [
  ['notify-gas-post', gasPost],
  ['notify-test', testAlert],
] as const;

describe('which addresses the server will send a notification to', () => {
  it.each(SENDERS)('%s accepts the push services browsers use', (_name, sender) => {
    for (const address of REAL) expect(sender.isPushServiceAddress(address), address).toBe(true);
  });

  it.each(SENDERS)('%s refuses anything else', (_name, sender) => {
    for (const address of NOT_PUSH_SERVICES) expect(sender.isPushServiceAddress(address), address).toBe(false);
  });

  it('is the same rule in both senders and in the database', () => {
    expect(testAlert.PUSH_ADDRESS_PATTERN).toBe(gasPost.PUSH_ADDRESS_PATTERN);
    const sql = readFileSync(join(__dirname, '../supabase/push-subscriptions.sql'), 'utf8');
    expect(sql).toContain(`p_endpoint !~ '${gasPost.PUSH_ADDRESS_PATTERN}'`);
  });
});
