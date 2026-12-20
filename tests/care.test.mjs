// The app's side of connecting an account: codes, addresses and the phone's name. node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanCode, cleanServer, phoneName } from '../js/care.js';

test('a connect code is read however it is typed', () => {
  for (const typed of ['ABCD-2345', 'abcd2345', ' abcd 2345 ', 'ABCD–2345']) assert.equal(cleanCode(typed), 'ABCD-2345');
  for (const bad of ['', null, undefined, 'ABCD-234', 'ABCD-23456', 'ABCO-2345', 'ABC1-2345', "ABCD-234'"]) assert.equal(cleanCode(bad), null, String(bad));
});

test('the website address must be https, or this phone', () => {
  assert.equal(cleanServer(' https://care.example.com/ '), 'https://care.example.com');
  assert.equal(cleanServer('http://localhost:8000'), 'http://localhost:8000');
  for (const bad of ['http://care.example.com', 'http://localhost.example.com', 'care.example.com', 'javascript:alert(1)', 'https://a b', '']) assert.equal(cleanServer(bad), null, bad);
});

test('the phone is named by its model only', () => {
  assert.equal(phoneName('Mozilla/5.0 (Linux; Android 16; Pixel 9a Build/BP1A.250305; wv) AppleWebKit/537.36 CooldownApp/1.4.0'), 'Pixel 9a');
  assert.equal(phoneName('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36'), 'Android phone');
  assert.equal(phoneName('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36'), 'Web browser');
});
