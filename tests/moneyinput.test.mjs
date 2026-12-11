import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMoney, formatMoneyInput } from '../src/ui/moneyinput.js';

test('dollar boxes accept formatted or plain amounts', () => {
  assert.equal(parseMoney('$1,234.50'), 1234.5);
  assert.equal(parseMoney('1234.5'), 1234.5);
  assert.equal(parseMoney('(500)'), -500);
  assert.equal(parseMoney('-2,000'), -2000);
  assert.equal(parseMoney('1.5k'), 1500);
  assert.equal(parseMoney(''), null);
  assert.equal(parseMoney('abc'), undefined);
});

test('dollar boxes show commas and a $, with cents only when there are some', () => {
  assert.equal(formatMoneyInput(25000000), '$25,000,000');
  assert.equal(formatMoneyInput(336.36), '$336.36');
  assert.equal(formatMoneyInput(1.5), '$1.50');
  assert.equal(formatMoneyInput(-1234.5), '-$1,234.50');
  assert.equal(formatMoneyInput(null), '');
});
