import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandStatusLabel, commandStatusDescription, connectionStatusLabel, deliveryStatus, deliverySummary } from '../src/utils/commandStatus.ts';

test('only a broker receipt maps to Request sent; unknown values never become physical evidence',()=>{
  assert.equal(commandStatusLabel(deliveryStatus('broker_accepted')),'Request sent');
  assert.equal(commandStatusLabel(deliveryStatus('not_sent')),'Not sent');
  for(const value of [undefined,null,true,{},'observed','success','reported','constructor'])assert.equal(commandStatusLabel(deliveryStatus(value)),'Unconfirmed');
  assert.equal(commandStatusLabel('reported'),'Device reported');assert.match(commandStatusDescription('sent'),/device report is still needed/i);
  assert.match(commandStatusDescription('unconfirmed','report'),/No matching device report/);
});
test('connection labels remain independent from delivery totals and uncertain requests are counted explicitly',()=>{
  assert.equal(connectionStatusLabel(true),'Online');assert.equal(connectionStatusLabel(false),'Offline');
  assert.equal(deliverySummary({sent:1,notSent:2,unconfirmed:3}),'1 request sent, 2 not sent, 3 unconfirmed.');
  assert.equal(deliverySummary({sent:0,notSent:0,unconfirmed:1}),'0 requests sent, 0 not sent, 1 unconfirmed.');
});
