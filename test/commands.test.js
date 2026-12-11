'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { getText } = require('../multiuser/commands');

test('reads plain conversation text', () => {
  assert.equal(getText({ message: { conversation: '.ping' } }), '.ping');
});
test('reads extended text', () => {
  assert.equal(getText({ message: { extendedTextMessage: { text: '.menu' } } }), '.menu');
});
test('reads media captions', () => {
  assert.equal(getText({ message: { imageMessage: { caption: 'hello' } } }), 'hello');
  assert.equal(getText({ message: { videoMessage: { caption: 'world' } } }), 'world');
});
test('handles empty message safely', () => {
  assert.equal(getText({}), '');
  assert.equal(getText({ message: {} }), '');
});
